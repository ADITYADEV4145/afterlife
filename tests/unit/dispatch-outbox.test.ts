import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { sample } from '../../apps/web/src/sample.js';
import { deliveryWindowOpen, DispatchOutbox } from '../../apps/api/src/dispatch-outbox.js';
import { dispatchProvider } from '../../apps/api/src/dispatch-provider.js';

const sampleHandover = sample.report.handover!;
const simulatedReport = { ...sampleHandover, source: 'LIVE' as const };
const scope = { destinationId: 'test-room', channel: 'slack', purpose: 'morning' } as const;
const window = { timezone: 'America/New_York' };
const now = Date.parse('2026-11-01T05:30:00Z');
const providerWith = (fetchMock: typeof fetch) =>
  dispatchProvider(
    {
      channel: 'slack',
      webhook: 'https://hooks.slack.com/services/not/a/credential',
    },
    fetchMock
  );

describe('durable Dispatch delivery', () => {
  it('does not send twice across a restart or the two DST folds', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'dispatch-outbox-'));
    try {
      const path = join(directory, 'outbox.sqlite');
      const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response('ok'));
      const provider = providerWith(transport);
      const first = new DispatchOutbox(path);
      expect(() => first.enqueue(sampleHandover, scope, provider, 'PUBLIC', now)).toThrow(
        'Only live-source'
      );
      const id = first.enqueue(simulatedReport, scope, provider, 'PUBLIC', now);
      expect(
        (await first.process(id, scope.destinationId, provider, window, false, now))?.state
      ).toBe('QUEUED');
      expect(
        (await first.process(id, scope.destinationId, provider, window, true, now))?.state
      ).toBe('ACCEPTED');
      first.close();
      const second = new DispatchOutbox(path);
      const later = now + 3_600_000;
      expect(second.enqueue(simulatedReport, scope, provider, 'PUBLIC', later)).toBe(id);
      expect(
        (await second.process(id, scope.destinationId, provider, window, true, later))?.state
      ).toBe('ACCEPTED');
      second.close();
      expect(transport).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(transport.mock.calls[0]?.[1]?.body))).toMatchObject({
        text: expect.not.stringContaining(simulatedReport.runId),
        blocks: [{ type: 'section', text: { type: 'plain_text' } }],
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('honors a rate limit and never retries an ambiguous transport failure', async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '5' } }))
      .mockRejectedValueOnce(new Error('ambiguous timeout'));
    const provider = providerWith(transport);
    const outbox = new DispatchOutbox(':memory:');
    try {
      const id = outbox.enqueue(simulatedReport, scope, provider, 'TEAM', now);
      const process = (at: number) =>
        outbox.process(id, scope.destinationId, provider, window, true, at);
      expect(await process(now)).toMatchObject({
        state: 'QUEUED',
        attempts: 1,
        availableAt: now + 5000,
      });
      expect(await process(now + 4999)).toMatchObject({ state: 'QUEUED', attempts: 1 });
      expect(await process(now + 5000)).toMatchObject({ state: 'UNKNOWN', attempts: 2 });
      expect(await process(now + 10000)).toMatchObject({ state: 'UNKNOWN', attempts: 2 });
      expect(transport).toHaveBeenCalledTimes(2);
    } finally {
      outbox.close();
    }
  });

  it('interprets overnight quiet hours in the configured timezone across both folds', () => {
    const quietHours = { start: '22:00', end: '07:00' };
    expect(deliveryWindowOpen(now, { ...window, quietHours })).toBe(false);
    expect(deliveryWindowOpen(now + 3_600_000, { ...window, quietHours })).toBe(false);
    expect(deliveryWindowOpen(Date.parse('2026-11-01T12:00:00Z'), { ...window, quietHours })).toBe(
      true
    );
  });
});

describe('Dispatch provider contracts', () => {
  it('renders a Discord embed without notification mentions', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    const provider = dispatchProvider(
      {
        channel: 'discord',
        webhook: 'https://discord.com/api/webhooks/123/example',
      },
      transport
    );
    const body = provider.preview(sampleHandover, 'PUBLIC');
    expect(await provider.deliver(body)).toEqual({ state: 'ACCEPTED' });
    expect(JSON.parse(String(transport.mock.calls[0]?.[1]?.body))).toMatchObject({
      allowed_mentions: { parse: [] },
      embeds: [{ description: body }],
    });
  });

  it('uses the configured WhatsApp template rather than claiming a free-form send', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}'));
    const provider = dispatchProvider(
      {
        channel: 'whatsapp',
        phoneId: '123',
        recipient: '+15555550100',
        token: 'fixture',
        template: 'morning_handover',
      },
      transport
    );
    const body = provider.preview(sampleHandover, 'PUBLIC');
    expect(await provider.deliver(body)).toEqual({ state: 'ACCEPTED' });
    expect(String(transport.mock.calls[0]?.[0])).toBe(
      'https://graph.facebook.com/v23.0/123/messages'
    );
    expect(JSON.parse(String(transport.mock.calls[0]?.[1]?.body))).toMatchObject({
      messaging_product: 'whatsapp',
      type: 'template',
      template: {
        name: 'morning_handover',
        components: [{ parameters: [{ type: 'text', text: body }] }],
      },
    });
  });
});
