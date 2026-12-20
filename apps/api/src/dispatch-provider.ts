import {
  channelMessage,
  chatMessagePayload,
  handoverText,
  type DispatchChannel,
  type Handover,
  type ReportPrivacy,
  type VoiceDuration,
} from '@afterlife/dashboard-contract';

export type ChannelState =
  | 'UNCONFIGURED'
  | 'CONFIGURED_UNVERIFIED'
  | 'READY'
  | 'PREVIEW_ONLY'
  | 'QUEUED'
  | 'SENDING'
  | 'ACCEPTED'
  | 'DELIVERED'
  | 'FAILED'
  | 'UNKNOWN'
  | 'MANUAL_SHARE_REQUIRED';
export type Attempt =
  | { state: 'ACCEPTED' | 'DELIVERED'; receipt?: string }
  | { state: 'FAILED'; code: string; retryAfterMs?: number }
  | { state: 'UNKNOWN'; code: string };

export interface DispatchProvider {
  channel: DispatchChannel;
  readiness: ChannelState;
  capabilities: { sends: boolean; reconciles: boolean; fallback: 'copy' | 'download' };
  preview(report: Handover, privacy: ReportPrivacy): string;
  deliver(text: string, correlation?: string): Promise<Attempt>;
  reconcile(): Promise<Attempt | null>;
  synthesize?(
    report: Handover,
    privacy: ReportPrivacy,
    duration: VoiceDuration
  ): Promise<{
    transcript: string;
    audio: Uint8Array;
    cached: boolean;
  }>;
}

type Configuration =
  | { channel: 'slack' | 'discord'; webhook?: string | undefined }
  | {
      channel: 'whatsapp';
      token?: string | undefined;
      phoneId?: string | undefined;
      recipient?: string | undefined;
      template?: string | undefined;
    }
  | {
      channel: 'email';
      transport?: (message: { subject: string; text: string }) => Promise<Attempt>;
    }
  | { channel: 'messages' | 'browser' | 'voice' | 'image' };

function webhook(raw: string | undefined, channel: 'slack' | 'discord') {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    return (
      channel === 'slack'
        ? url.hostname === 'hooks.slack.com' && /^\/services\/[\w/-]+$/.test(url.pathname)
        : url.hostname === 'discord.com' && /^\/api\/webhooks\/\d+\/[\w-]+$/.test(url.pathname)
    )
      ? url
      : null;
  } catch {
    return null;
  }
}

async function post(
  fetchImpl: typeof fetch,
  url: URL,
  payload: object,
  token?: string,
  expectsReceipt = false
): Promise<Attempt> {
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    if (response.ok) {
      if (!expectsReceipt) return { state: 'ACCEPTED' };
      const result = (await response.json()) as { messages?: { id?: unknown }[] };
      const receipt = result.messages?.[0]?.id;
      return typeof receipt === 'string' && receipt.length <= 512
        ? { state: 'ACCEPTED', receipt }
        : { state: 'UNKNOWN', code: 'PROVIDER_RECEIPT_MISSING' };
    }
    if (response.status === 429) {
      const retry = response.headers.get('retry-after');
      const delay =
        retry === null
          ? 60_000
          : Number.isFinite(Number(retry))
            ? Number(retry) * 1000
            : Date.parse(retry) - Date.now();
      return {
        state: 'FAILED',
        code: 'RATE_LIMITED',
        retryAfterMs: Number.isFinite(delay) ? Math.max(delay, 1000) : 60_000,
      };
    }
    if (response.status >= 500 || response.status === 408)
      return { state: 'UNKNOWN', code: 'PROVIDER_OUTCOME_UNKNOWN' };
    return { state: 'FAILED', code: `PROVIDER_HTTP_${response.status}` };
  } catch {
    return { state: 'UNKNOWN', code: 'TRANSPORT_OUTCOME_UNKNOWN' };
  }
}

export function dispatchProvider(config: Configuration, fetchImpl = fetch): DispatchProvider {
  const { channel } = config;
  let send: DispatchProvider['deliver'] | undefined;
  if (config.channel === 'slack' || config.channel === 'discord') {
    const kind = config.channel;
    const url = webhook(config.webhook, kind);
    if (url) {
      send = (text) => post(fetchImpl, url, chatMessagePayload(kind, text));
    }
  } else if (config.channel === 'whatsapp') {
    const { phoneId, recipient, token, template } = config;
    if (
      phoneId &&
      /^\d+$/.test(phoneId) &&
      recipient &&
      /^\+?[1-9]\d{6,14}$/.test(recipient) &&
      token &&
      template &&
      /^[a-z0-9_]+$/.test(template)
    ) {
      const url = new URL(`https://graph.facebook.com/v23.0/${phoneId}/messages`);
      send = (text, correlation) =>
        post(
          fetchImpl,
          url,
          {
            messaging_product: 'whatsapp',
            to: recipient.replace(/^\+/, ''),
            type: 'template',
            ...(correlation && { biz_opaque_callback_data: correlation }),
            template: {
              name: template,
              language: { code: 'en_US' },
              components: [
                {
                  type: 'body',
                  parameters: [{ type: 'text', text: channelMessage('whatsapp', text) }],
                },
              ],
            },
          },
          token,
          true
        );
    }
  } else if (config.channel === 'email' && config.transport) {
    const transport = config.transport;
    send = (text) => transport({ subject: 'AFTERLIFE engineering handover', text });
  }
  const manual = channel === 'messages';
  const local = channel === 'image' || channel === 'voice' || channel === 'browser';
  return {
    channel,
    readiness: manual
      ? 'MANUAL_SHARE_REQUIRED'
      : local
        ? 'PREVIEW_ONLY'
        : send
          ? 'CONFIGURED_UNVERIFIED'
          : 'UNCONFIGURED',
    capabilities: {
      sends: Boolean(send),
      reconciles: false,
      fallback: channel === 'image' ? 'download' : 'copy',
    },
    preview: (report, privacy) => channelMessage(channel, handoverText(report, privacy)),
    deliver:
      send ?? (async () => ({ state: 'FAILED', code: 'CHANNEL_NOT_CONFIGURED_FOR_DELIVERY' })),
    reconcile: async () => null,
  };
}
