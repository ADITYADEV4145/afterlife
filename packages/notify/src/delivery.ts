import { spawn as spawnChild, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { trustedChildPath } from '@afterlife/domain';
import type { AfterlifeStore } from '@afterlife/storage';
import nodemailer from 'nodemailer';
import {
  getNotifyChannelRecipients,
  listNotifyChannelStatuses,
  maskRecipient,
  type NotifyChannel,
} from './config.js';
import { buildRunReportDigest, type ReportDigest } from './digest.js';
import {
  formatDiscordPayload,
  formatEmailPayload,
  formatIMessagePayload,
  formatSlackPayload,
  formatWhatsAppPayload,
} from './formatters.js';
import { smtpTransportOptions } from './smtp.js';
import { trimTrailingSlashes } from './strings.js';

export type DeliveryStatus =
  | 'sent'
  | 'skipped_duplicate'
  | 'ambiguous'
  | 'failed'
  | 'suppressed'
  | 'unconfigured'
  | 'unavailable'
  | 'disabled'
  | 'dry_run';

export interface DeliveryResult {
  readonly channelId: string;
  readonly type: NotifyChannel['type'];
  readonly recipients: readonly string[];
  readonly readiness: 'ready' | 'unconfigured' | 'unavailable' | 'disabled';
  readonly status: DeliveryStatus;
  readonly errorCode?: string;
  readonly renderedMessage?: string;
}

export interface EmailTransport {
  sendMail(message: {
    readonly from: string;
    readonly to: string;
    readonly subject: string;
    readonly text: string;
    readonly html: string;
  }): Promise<unknown>;
}

export type EmailTransportFactory = (smtpUrl: string) => EmailTransport;

export interface SpawnOptions {
  readonly shell: false;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
}

export type SpawnAdapter = (
  executable: string,
  args: readonly string[],
  options: SpawnOptions
) => Promise<void>;

export interface DeliverRunReportInput {
  readonly store: AfterlifeStore;
  readonly runId: string;
  readonly channels: readonly NotifyChannel[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly dryRun?: boolean;
  readonly platform?: NodeJS.Platform;
  readonly fetchImpl?: typeof fetch;
  readonly emailTransportFactory?: EmailTransportFactory;
  readonly spawnAdapter?: SpawnAdapter;
  readonly now?: () => string;
}

interface RenderedChannelMessage {
  readonly digest: ReportDigest;
  readonly text: string;
}

function secretValue(
  env: Readonly<Record<string, string | undefined>>,
  name: string
): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

function renderChannelMessage(
  channel: NotifyChannel,
  digest: ReportDigest
): RenderedChannelMessage {
  switch (channel.type) {
    case 'slack':
      return { digest, text: formatSlackPayload(digest).text };
    case 'discord':
      return { digest, text: formatDiscordPayload(digest).content };
    case 'whatsapp':
      return {
        digest,
        text: formatWhatsAppPayload(digest, channel.from, channel.to[0] ?? '').Body,
      };
    case 'imessage':
      return { digest, text: formatIMessagePayload(digest) };
    case 'email':
      return { digest, text: formatEmailPayload(digest).text };
  }
}

function payloadDigest(type: NotifyChannel['type'], message: string): string {
  return createHash('sha256').update(JSON.stringify({ type, message })).digest('hex');
}

function channelReadiness(
  channel: NotifyChannel,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform
): ReturnType<typeof listNotifyChannelStatuses>[number] {
  return listNotifyChannelStatuses([channel], env, platform)[0]!;
}

async function defaultSpawnAdapter(
  executable: string,
  args: readonly string[],
  options: SpawnOptions
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child: ChildProcess = spawnChild(executable, [...args], {
      shell: false,
      env: options.env,
      timeout: options.timeoutMs,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderrBytes = 0;
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBytes += chunk.byteLength;
      if (stderrBytes > 4096) child.kill('SIGTERM');
    });
    child.once('error', () => reject(new Error('osascript_spawn_failed')));
    child.once('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error('osascript_failed'));
    });
  });
}

async function postWebhook(fetchImpl: typeof fetch, url: string, body: string): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:') throw new Error('webhook_url_invalid');
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`status_${response.status}`);
}

function twilioMessageUrl(apiBaseUrl: string, accountSid: string): string {
  const base = new URL(apiBaseUrl);
  if (base.protocol !== 'https:') throw new Error('twilio_url_invalid');
  return `${trimTrailingSlashes(base.toString())}/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`;
}

async function sendMessage(
  channel: NotifyChannel,
  digest: ReportDigest,
  input: DeliverRunReportInput,
  message: string
): Promise<void> {
  const env = input.env ?? process.env;
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  switch (channel.type) {
    case 'slack': {
      const url = secretValue(env, channel.webhookUrlEnv);
      if (url === undefined) throw new Error('missing_webhook_url');
      await postWebhook(fetchImpl, url, JSON.stringify(formatSlackPayload(digest)));
      return;
    }
    case 'discord': {
      const webhook = secretValue(env, channel.webhookUrlEnv);
      if (webhook === undefined) throw new Error('missing_webhook_url');
      const url = new URL(webhook);
      if (url.protocol !== 'https:') throw new Error('webhook_url_invalid');
      url.searchParams.set('wait', 'true');
      await postWebhook(fetchImpl, url.toString(), JSON.stringify(formatDiscordPayload(digest)));
      return;
    }
    case 'whatsapp': {
      const accountSid = secretValue(env, channel.accountSidEnv);
      const authToken = secretValue(env, channel.authTokenEnv);
      if (accountSid === undefined || authToken === undefined) {
        throw new Error('missing_twilio_credentials');
      }
      for (const recipient of channel.to) {
        const payload = formatWhatsAppPayload(digest, channel.from, recipient);
        const body = new URLSearchParams({
          From: payload.From,
          To: payload.To,
          Body: payload.Body,
        });
        const response = await fetchImpl(twilioMessageUrl(channel.apiBaseUrl, accountSid), {
          method: 'POST',
          headers: {
            authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: body.toString(),
          signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) throw new Error(`status_${response.status}`);
      }
      return;
    }
    case 'imessage': {
      const spawnAdapter = input.spawnAdapter ?? defaultSpawnAdapter;
      const args = [
        '-e',
        'on run argv',
        '-e',
        'set recipient to item 1 of argv',
        '-e',
        'set messageText to item 2 of argv',
        '-e',
        'tell application "Messages" to send messageText to buddy recipient of service "E:iMessage"',
        '-e',
        'end run',
        '--',
      ];
      for (const recipient of channel.to) {
        await spawnAdapter('osascript', [...args, recipient, message], {
          shell: false,
          timeoutMs: 30_000,
          env: {
            PATH: trustedChildPath(),
            ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
          },
        });
      }
      return;
    }
    case 'email': {
      const smtpUrl = secretValue(env, channel.smtpUrlEnv);
      if (smtpUrl === undefined) throw new Error('missing_smtp_url');
      const transport = (input.emailTransportFactory ?? defaultEmailTransportFactory)(smtpUrl);
      const payload = formatEmailPayload(digest);
      await transport.sendMail({
        from: channel.from,
        to: channel.to.join(', '),
        subject: payload.subject,
        text: payload.text,
        html: payload.html,
      });
      return;
    }
  }
}

function defaultEmailTransportFactory(smtpUrl: string): EmailTransport {
  const options = smtpTransportOptions(smtpUrl);
  return nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: true,
    ...(options.auth === undefined ? {} : { auth: options.auth }),
  });
}

export function createSmtpTextSender(smtpUrl: string, from: string, to: string) {
  const { host, port, auth } = smtpTransportOptions(smtpUrl);
  const mailbox = /^[^\s<>,@]+@[^\s<>,@]+\.[^\s<>,@]+$/;
  if (!mailbox.test(from) || !mailbox.test(to)) throw new Error('Invalid Dispatch mailbox');
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: true,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    ...(auth && { auth }),
  });
  return async ({ subject, text }: { subject: string; text: string }) => {
    const result = await transport.sendMail({ from, to, subject, text });
    return result.accepted.length > 0;
  };
}

function safeErrorCode(error: unknown): string {
  if (!(error instanceof Error)) return 'transport_error';
  if (/^status_[1-5]\d{2}$/.test(error.message)) return error.message;
  if (
    [
      'missing_webhook_url',
      'webhook_url_invalid',
      'missing_twilio_credentials',
      'twilio_url_invalid',
      'osascript_spawn_failed',
      'osascript_failed',
      'missing_smtp_url',
      'smtp_url_invalid',
    ].includes(error.message)
  ) {
    return error.message;
  }
  return 'transport_error';
}

function baseResult(
  channel: NotifyChannel,
  readiness: DeliveryResult['readiness'],
  status: DeliveryStatus,
  extras: Pick<DeliveryResult, 'errorCode' | 'renderedMessage'> = {}
): DeliveryResult {
  return {
    channelId: channel.id,
    type: channel.type,
    recipients: getNotifyChannelRecipients(channel).map(maskRecipient),
    readiness,
    status,
    ...extras,
  };
}

export async function deliverRunReport(input: DeliverRunReportInput): Promise<DeliveryResult[]> {
  const env = input.env ?? process.env;
  const results: DeliveryResult[] = [];
  for (const channel of input.channels) {
    const readiness = channelReadiness(channel, env, input.platform ?? process.platform);
    const digest = buildRunReportDigest(input.store, input.runId, channel.report);
    const rendered = renderChannelMessage(channel, digest);
    if (!channel.enabled) {
      results.push(baseResult(channel, readiness.readiness, 'disabled'));
      continue;
    }
    if (!digest.shouldSend) {
      results.push(
        baseResult(channel, readiness.readiness, 'suppressed', { renderedMessage: rendered.text })
      );
      continue;
    }
    if (input.dryRun) {
      results.push(
        baseResult(channel, readiness.readiness, 'dry_run', { renderedMessage: rendered.text })
      );
      continue;
    }
    if (readiness.readiness === 'unavailable') {
      results.push(baseResult(channel, readiness.readiness, 'unavailable'));
      continue;
    }
    if (readiness.readiness === 'unconfigured') {
      results.push(
        baseResult(channel, readiness.readiness, 'unconfigured', {
          errorCode: `missing_${readiness.missingRequirements.join('_').toLowerCase()}`,
        })
      );
      continue;
    }

    const payloadSha256 = payloadDigest(channel.type, rendered.text);
    const begun = input.store.beginNotificationDelivery({
      runId: input.runId,
      channelId: channel.id,
      reportDigest: digest.reportDigest,
      recipientMasked: getNotifyChannelRecipients(channel).map(maskRecipient).join(', '),
      payloadSha256,
      ...(input.now === undefined ? {} : { now: input.now() }),
    });
    if (begun.disposition !== 'started') {
      const status: DeliveryStatus =
        begun.disposition === 'sent'
          ? 'skipped_duplicate'
          : begun.disposition === 'ambiguous'
            ? 'ambiguous'
            : 'failed';
      results.push(
        baseResult(channel, readiness.readiness, status, {
          ...(begun.disposition === 'ambiguous'
            ? { errorCode: 'delivery_ambiguous_human_review_required' }
            : begun.disposition === 'failed'
              ? { errorCode: 'previous_delivery_failed_human_review_required' }
              : {}),
        })
      );
      continue;
    }
    try {
      await sendMessage(channel, digest, input, rendered.text);
      input.store.completeNotificationDelivery({
        runId: input.runId,
        channelId: channel.id,
        reportDigest: digest.reportDigest,
        status: 'sent',
        ...(input.now === undefined ? {} : { updatedAt: input.now() }),
      });
      results.push(baseResult(channel, readiness.readiness, 'sent'));
    } catch (error) {
      input.store.completeNotificationDelivery({
        runId: input.runId,
        channelId: channel.id,
        reportDigest: digest.reportDigest,
        status: 'failed',
        errorCode: safeErrorCode(error),
        ...(input.now === undefined ? {} : { updatedAt: input.now() }),
      });
      results.push(
        baseResult(channel, readiness.readiness, 'failed', {
          errorCode: safeErrorCode(error),
        })
      );
    }
  }
  return results;
}

export function formatNotifyResult(result: DeliveryResult): string {
  const recipients = result.recipients.map(maskRecipient).join(', ') || 'none';
  return `${result.channelId} (${result.type}) → ${recipients}: ${result.status}${result.errorCode ? ` (${result.errorCode})` : ''}`;
}
