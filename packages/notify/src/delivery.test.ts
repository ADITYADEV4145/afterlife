import { randomUUID } from 'node:crypto';
import { AfterlifeStore } from '@afterlife/storage';
import { describe, expect, it, vi } from 'vitest';
import { notifyChannelSchema, type NotifyChannel } from './config.js';
import { deliverRunReport, type SpawnOptions } from './delivery.js';
import { buildRunReportDigest } from './digest.js';

const timestamp = '2026-12-19T12:00:00.000Z';
const sha256 = 'a'.repeat(64);

function seedRun(): { readonly store: AfterlifeStore; readonly runId: string } {
  const store = new AfterlifeStore(':memory:');
  const projectId = randomUUID();
  const runId = randomUUID();
  store.saveProject({
    id: projectId,
    schemaVersion: 1,
    createdAt: timestamp,
    correlationId: runId,
    name: 'Notification fixture',
    sourceRevision: 'revision',
    configurationHash: sha256,
    evidenceReferences: [],
  });
  store.saveRun({
    id: runId,
    schemaVersion: 1,
    createdAt: timestamp,
    updatedAt: timestamp,
    correlationId: runId,
    projectId,
    status: 'completed',
    executionMode: 'fixture_test',
    sequenceNumber: 0,
    sourceRevision: 'revision',
    configurationHash: sha256,
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: {},
  });
  return { store, runId };
}

function channel(value: unknown): NotifyChannel {
  return notifyChannelSchema.parse(value);
}

const slack = (id = 'slack-main') =>
  channel({
    type: 'slack',
    id,
    webhookUrlEnv: 'SLACK_WEBHOOK_URL',
  });

describe('notification delivery adapters', () => {
  it('renders every channel in dry-run without invoking network, SMTP, or spawn adapters', async () => {
    const { store, runId } = seedRun();
    const channels: NotifyChannel[] = [
      slack(),
      channel({
        type: 'discord',
        id: 'discord-main',
        webhookUrlEnv: 'DISCORD_WEBHOOK_URL',
      }),
      channel({
        type: 'whatsapp',
        id: 'whatsapp-main',
        provider: 'twilio',
        accountSidEnv: 'TWILIO_ACCOUNT_SID',
        authTokenEnv: 'TWILIO_AUTH_TOKEN',
        from: 'whatsapp:+14155550100',
        to: ['whatsapp:+14155550123'],
      }),
      channel({
        type: 'imessage',
        id: 'imessage-main',
        to: ['+14155550123'],
      }),
      channel({
        type: 'email',
        id: 'email-main',
        smtpUrlEnv: 'SMTP_URL',
        from: 'alerts@example.test',
        to: ['person@example.test'],
      }),
    ];
    const fetchImpl = vi.fn<typeof fetch>();
    const emailTransportFactory = vi.fn();
    const spawnAdapter = vi.fn();
    try {
      const results = await deliverRunReport({
        store,
        runId,
        channels,
        dryRun: true,
        platform: 'linux',
        env: {},
        fetchImpl,
        emailTransportFactory,
        spawnAdapter,
      });
      expect(results.map((result) => result.status)).toEqual([
        'dry_run',
        'dry_run',
        'dry_run',
        'dry_run',
        'dry_run',
      ]);
      expect(results.map((result) => result.readiness)).toEqual([
        'unconfigured',
        'unconfigured',
        'unconfigured',
        'unavailable',
        'unconfigured',
      ]);
      expect(
        results.every((result) => result.renderedMessage?.includes('EXECUTION MODE: FIXTURE_TEST'))
      ).toBe(true);
      expect(JSON.stringify(results)).not.toContain('person@example.test');
      expect(JSON.stringify(results)).not.toContain('+14155550123');
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(emailTransportFactory).not.toHaveBeenCalled();
      expect(spawnAdapter).not.toHaveBeenCalled();
      expect(store.listNotificationDeliveries(runId)).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it('sends Slack once, persists sent state, and suppresses duplicate sends by run/channel/digest', async () => {
    const { store, runId } = seedRun();
    const requests: { readonly url: string; readonly init: RequestInit | undefined }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      requests.push({ url: String(input), init });
      return new Response(null, { status: 200 });
    };
    try {
      const input = {
        store,
        runId,
        channels: [slack()],
        env: { SLACK_WEBHOOK_URL: 'https://hooks.slack.example/services/test' },
        fetchImpl,
        now: () => timestamp,
      };
      expect(await deliverRunReport(input)).toMatchObject([
        { status: 'sent', recipients: ['webhook'] },
      ]);
      expect(await deliverRunReport(input)).toMatchObject([{ status: 'skipped_duplicate' }]);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe('https://hooks.slack.example/services/test');
      expect(String(requests[0]?.init?.body)).toContain('EXECUTION MODE: FIXTURE_TEST');
      expect(store.listNotificationDeliveries(runId)).toMatchObject([{ status: 'sent' }]);
    } finally {
      store.close();
    }
  });

  it('does not retry a stale sending row after a simulated crash before the sent transition', async () => {
    const { store, runId } = seedRun();
    const configuredSlack = slack();
    const digest = buildRunReportDigest(store, runId, configuredSlack.report);
    store.beginNotificationDelivery({
      runId,
      channelId: configuredSlack.id,
      reportDigest: digest.reportDigest,
      recipientMasked: 'webhook',
      payloadSha256: sha256,
      now: timestamp,
    });
    const fetchImpl = vi.fn<typeof fetch>();
    try {
      const results = await deliverRunReport({
        store,
        runId,
        channels: [configuredSlack],
        env: { SLACK_WEBHOOK_URL: 'https://hooks.slack.example/services/test' },
        fetchImpl,
        now: () => timestamp,
      });
      expect(results).toMatchObject([
        { status: 'ambiguous', errorCode: 'delivery_ambiguous_human_review_required' },
      ]);
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally {
      store.close();
    }
  });

  it('marks a failed transport and does not automatically retry it', async () => {
    const { store, runId } = seedRun();
    let requests = 0;
    const fetchImpl: typeof fetch = async () => {
      requests += 1;
      return new Response(null, { status: 503 });
    };
    try {
      const input = {
        store,
        runId,
        channels: [slack()],
        env: { SLACK_WEBHOOK_URL: 'https://hooks.slack.example/services/test' },
        fetchImpl,
        now: () => timestamp,
      };
      expect(await deliverRunReport(input)).toMatchObject([
        { status: 'failed', errorCode: 'status_503' },
      ]);
      expect(await deliverRunReport(input)).toMatchObject([{ status: 'failed' }]);
      expect(requests).toBe(1);

      const tokenLikeError = 'credentialvalue123';
      const rejected = await deliverRunReport({
        ...input,
        channels: [slack('slack-safe-error')],
        fetchImpl: async () => {
          throw new Error(tokenLikeError);
        },
      });
      expect(rejected).toMatchObject([{ status: 'failed', errorCode: 'transport_error' }]);
      expect(JSON.stringify([rejected, store.listNotificationDeliveries(runId)])).not.toContain(
        tokenLikeError
      );
    } finally {
      store.close();
    }
  });

  it('sends WhatsApp through Twilio REST using an injected fetch and no recipient output leakage', async () => {
    const { store, runId } = seedRun();
    const requests: { readonly url: string; readonly init: RequestInit | undefined }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      requests.push({ url: String(input), init });
      return new Response(null, { status: 201 });
    };
    const whatsapp = channel({
      type: 'whatsapp',
      id: 'whatsapp-main',
      provider: 'twilio',
      accountSidEnv: 'TWILIO_ACCOUNT_SID',
      authTokenEnv: 'TWILIO_AUTH_TOKEN',
      from: 'whatsapp:+14155550100',
      to: ['whatsapp:+14155550123'],
      apiBaseUrl: 'https://api.twilio.example',
    });
    try {
      const results = await deliverRunReport({
        store,
        runId,
        channels: [whatsapp],
        env: {
          TWILIO_ACCOUNT_SID: 'AC123',
          TWILIO_AUTH_TOKEN: 'token-value',
        },
        fetchImpl,
        now: () => timestamp,
      });
      expect(results).toMatchObject([{ status: 'sent', recipients: ['whatsapp:+14•••0123'] }]);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe(
        'https://api.twilio.example/2010-04-01/Accounts/AC123/Messages.json'
      );
      expect(requests[0]?.init?.method).toBe('POST');
      expect(String(requests[0]?.init?.body)).toContain('whatsapp%3A%2B14155550123');
      expect(JSON.stringify(results)).not.toContain('+14155550123');
    } finally {
      store.close();
    }
  });

  it('uses an injected SMTP transport and masks email recipients in returned results', async () => {
    const { store, runId } = seedRun();
    const messages: unknown[] = [];
    const email = channel({
      type: 'email',
      id: 'email-main',
      smtpUrlEnv: 'SMTP_URL',
      from: 'alerts@example.test',
      to: ['person@example.test'],
    });
    try {
      const results = await deliverRunReport({
        store,
        runId,
        channels: [email],
        env: { SMTP_URL: 'smtps://user:password@smtp.example.test:465' },
        emailTransportFactory: () => ({
          sendMail: async (message) => {
            messages.push(message);
          },
        }),
        now: () => timestamp,
      });
      expect(results).toMatchObject([{ status: 'sent', recipients: ['p•••@example.test'] }]);
      expect(JSON.stringify(results)).not.toContain('person@example.test');
      expect(JSON.stringify(messages)).toContain('person@example.test');
      expect(JSON.stringify(messages)).toContain('EXECUTION MODE: FIXTURE_TEST');
    } finally {
      store.close();
    }
  });

  it('rejects non-TLS SMTP protocols with a safe error code', async () => {
    const { store, runId } = seedRun();
    const email = channel({
      type: 'email',
      id: 'email-invalid-smtp',
      smtpUrlEnv: 'SMTP_URL',
      from: 'alerts@example.test',
      to: ['person@example.test'],
    });
    try {
      const results = await deliverRunReport({
        store,
        runId,
        channels: [email],
        env: { SMTP_URL: 'smtp://username:password@smtp.example.test' },
        now: () => timestamp,
      });

      expect(results).toMatchObject([{ status: 'failed', errorCode: 'smtp_url_invalid' }]);
      expect(JSON.stringify([results, store.listNotificationDeliveries(runId)])).not.toContain(
        'username'
      );
      expect(JSON.stringify([results, store.listNotificationDeliveries(runId)])).not.toContain(
        'password'
      );
    } finally {
      store.close();
    }
  });

  it('invokes iMessage with spawn argument arrays and shell disabled, and refuses non-macOS sends', async () => {
    const { store, runId } = seedRun();
    const imessage = channel({
      type: 'imessage',
      id: 'imessage-main',
      to: ['+14155550123'],
    });
    const invocations: {
      readonly executable: string;
      readonly args: readonly string[];
      readonly options: SpawnOptions;
    }[] = [];
    try {
      const unavailable = await deliverRunReport({
        store,
        runId,
        channels: [imessage],
        platform: 'linux',
        spawnAdapter: async () => {
          throw new Error('unexpected spawn');
        },
      });
      expect(unavailable).toMatchObject([{ status: 'unavailable', readiness: 'unavailable' }]);

      const sent = await deliverRunReport({
        store,
        runId,
        channels: [imessage],
        platform: 'darwin',
        now: () => timestamp,
        spawnAdapter: async (executable, args, options) => {
          invocations.push({ executable, args, options });
        },
      });
      expect(sent).toMatchObject([{ status: 'sent', recipients: ['+14•••0123'] }]);
      expect(invocations).toHaveLength(1);
      expect(invocations[0]?.executable).toBe('osascript');
      expect(Array.isArray(invocations[0]?.args)).toBe(true);
      expect(invocations[0]?.args).toContain('--');
      expect(invocations[0]?.options.shell).toBe(false);
      expect(invocations[0]?.options.env.PATH).toContain('/usr/bin');
      expect(invocations[0]?.args).toContain('+14155550123');
      expect(JSON.stringify(sent)).not.toContain('+14155550123');
    } finally {
      store.close();
    }
  });

  it('applies sendWhen before creating a delivery row', async () => {
    const { store, runId } = seedRun();
    const suppressedChannel = channel({
      type: 'slack',
      id: 'slack-violations',
      webhookUrlEnv: 'SLACK_WEBHOOK_URL',
      report: { sendWhen: 'violations' },
    });
    const fetchImpl = vi.fn<typeof fetch>();
    try {
      const results = await deliverRunReport({
        store,
        runId,
        channels: [suppressedChannel],
        env: { SLACK_WEBHOOK_URL: 'https://hooks.slack.example/services/test' },
        fetchImpl,
      });
      expect(results).toMatchObject([{ status: 'suppressed' }]);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(store.listNotificationDeliveries(runId)).toHaveLength(0);
    } finally {
      store.close();
    }
  });
});
