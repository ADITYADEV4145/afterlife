import { mkdtempSync, rmSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import { describe, expect, it, vi } from 'vitest';
import { sample } from '../../apps/web/src/sample.js';
import { deliveryWindowOpen, DispatchOutbox } from '../../apps/api/src/dispatch-outbox.js';
import { dispatchProvider } from '../../apps/api/src/dispatch-provider.js';
import { dispatchDue, runConfiguredDispatch } from '../../apps/api/src/dispatch-scheduler.js';
import { DashboardData } from '../../apps/api/src/projections.js';
import { createDashboardApi } from '../../apps/api/src/server.js';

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
  it('dispatches a failed repair recovery without a final result', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'dispatch-recovery-failure-'));
    const path = join(directory, 'afterlife.sqlite');
    const projectId = 'recovery-project';
    const runId = 'failed-recovery-run';
    const createdAt = '2026-11-01T04:00:00.000Z';
    const store = new AfterlifeStore(path);
    try {
      const basis = {
        schemaVersion: 1 as const,
        correlationId: runId,
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
        evidenceReferences: [],
        createdAt,
      };
      store.saveProject({
        ...basis,
        id: projectId,
        name: 'Recovery alert test project',
      });
      store.saveRun({
        ...basis,
        id: runId,
        projectId,
        executionMode: 'live',
        status: 'failed',
        sequenceNumber: 0,
        attemptNumber: 1,
        metadata: {},
      });
      store.createRepairWorkflow({
        runId,
        taskId: 'failed-repair-task',
        failureFingerprint: 'c'.repeat(64),
        status: 'failed',
        createdAt,
        updatedAt: createdAt,
        payload: {},
      });
      store.createRecoveryReceipt({
        id: 'failed-recovery-receipt',
        runId,
        workflowKind: 'repair',
        previousOwnerId: null,
        previousFencingToken: null,
        previousLeaseExpiresAt: null,
        newOwnerId: 'replacement-worker',
        newFencingToken: 1,
        resumedFromCheckpointId: null,
        completedStepsSkipped: [],
        stepsExecutedAfterResume: [],
        resumedAt: '2026-11-01T04:10:00.000Z',
        completedAt: '2026-11-01T04:11:00.000Z',
        outcome: 'failed',
      });

      const data = new DashboardData(
        store,
        new RunArtifactStore(store, join(directory, 'artifacts'))
      );
      const run = store.getRun(runId);
      expect(run).not.toBeNull();
      const report = data.report(run!);
      expect(report).not.toBeNull();
      expect(report).toMatchObject({
        runId,
        headline: 'Repair review evidence',
        handover: {
          runId,
          campaignId: null,
          measurements: { failedRecoveries: { value: 1 } },
        },
      });

      const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response('ok'));
      const provider = providerWith(transport);
      const outbox = new DispatchOutbox(':memory:');
      try {
        const states = await dispatchDue(
          outbox,
          [report!],
          {
            id: 'recovery-room',
            provider,
            projectId,
            since: Date.parse(createdAt),
            window: { timezone: 'UTC' },
            morning: '08:00',
            privacy: 'PRIVATE',
            purposes: ['recovery_failure'],
          },
          () => now
        );

        expect(states).toEqual(['ACCEPTED']);
        expect(transport).toHaveBeenCalledTimes(1);
      } finally {
        outbox.close();
      }
    } finally {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('dispatches a stored live repair linked to a fixture without dispatching fixture evidence', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'dispatch-live-repair-'));
    const path = join(directory, 'outbox.sqlite');
    const projectId = 'fixture-project';
    const basis = {
      schemaVersion: 1 as const,
      correlationId: 'scheduler-test',
      sourceRevision: 'fixture-revision',
      configurationHash: 'a'.repeat(64),
      evidenceReferences: [],
      createdAt: '2026-11-01T04:00:00Z',
    };
    const store = new AfterlifeStore(path);
    try {
      store.saveProject({ ...basis, id: projectId, name: 'Local test project' });
      for (const [id, executionMode] of [
        ['live-repair', 'live'],
        ['fixture-source', 'fixture_test'],
      ] as const) {
        store.saveRun({
          ...basis,
          id,
          projectId,
          executionMode,
          status: 'completed',
          sequenceNumber: 0,
          attemptNumber: 1,
          metadata: executionMode === 'live' ? { sourceExperimentRunId: 'fixture-source' } : {},
        });
        store.createRepairWorkflow({
          runId: id,
          taskId: id + '-review',
          failureFingerprint: 'a'.repeat(64),
          status: 'ready_for_review',
          createdAt: basis.createdAt,
          updatedAt: '2026-11-01T04:30:00Z',
          payload: {
            finalResult: {
              candidates: [
                {
                  candidateId: id + '-candidate',
                  verdict: { fullyVerified: true, candidateStatus: 'ready_for_review' },
                },
              ],
            },
          },
        });
      }
    } finally {
      store.close();
    }
    try {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('ok'));
      const env = {
        AFTERLIFE_DISPATCH_SLACK_WEBHOOK: 'https://hooks.slack.com/services/not/a/credential',
        AFTERLIFE_DISPATCH_DESTINATIONS: JSON.stringify([
          {
            id: 'room',
            channel: 'slack',
            projectId,
            privacy: 'PRIVATE',
            timezone: 'UTC',
            since: basis.createdAt,
            triggers: ['completion', 'repair_review'],
          },
        ]),
      };
      const run = () =>
        runConfiguredDispatch(path, directory, env, { fetchImpl, clock: () => now });
      expect(await run()).toEqual({ processed: 2, states: ['ACCEPTED', 'ACCEPTED'] });
      expect(await run()).toEqual({ processed: 0, states: [] });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      for (const [, request] of fetchImpl.mock.calls) {
        expect(String(request?.body)).toContain('live-repair');
        expect(String(request?.body)).not.toContain('fixture-source');
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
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

  it('schedules a morning digest once across both clock folds and excludes fixture reports', async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(new Response('ok'));
    const provider = providerWith(transport);
    const outbox = new DispatchOutbox(':memory:');
    try {
      const completion = '2026-11-01T04:00:00Z';
      const handover = {
        ...simulatedReport,
        completion,
        generatedAt: completion,
        campaignId: 'fixture-campaign',
      };
      const reports = [
        { ...sample.report, handover },
        {
          ...sample.report,
          handover: { ...handover, id: 'sample-only', source: 'SAMPLE' as const },
        },
      ];
      const destination = {
        id: scope.destinationId,
        provider,
        projectId: 'test-project',
        since: Date.parse('2026-10-31T00:00:00Z'),
        morning: '01:25',
        window: { ...window, quietHours: { start: '23:00', end: '01:15' } },
        privacy: 'PUBLIC',
        purposes: ['morning'],
      } as const;
      expect(await dispatchDue(outbox, reports, destination, () => now - 600_000)).toEqual([]);
      expect(await dispatchDue(outbox, reports, destination, () => now)).toEqual(['ACCEPTED']);
      expect(await dispatchDue(outbox, reports, destination, () => now + 3_600_000)).toEqual([]);
      expect(transport).toHaveBeenCalledTimes(1);
    } finally {
      outbox.close();
    }
  });

  it('holds newly queued work for the same destination during a provider rate limit', async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'retry-after': '5' } }))
      .mockResolvedValueOnce(new Response('ok'));
    const provider = providerWith(transport);
    const outbox = new DispatchOutbox(':memory:');
    try {
      const first = outbox.enqueue(simulatedReport, scope, provider, 'PUBLIC', now);
      await outbox.process(first, scope.destinationId, provider, window, true, now);
      const second = outbox.enqueue(
        { ...simulatedReport, id: 'second' },
        scope,
        provider,
        'PUBLIC',
        now + 1
      );
      expect(
        await outbox.process(second, scope.destinationId, provider, window, true, now + 100)
      ).toMatchObject({ state: 'QUEUED', attempts: 0 });
      expect(
        await outbox.process(second, scope.destinationId, provider, window, true, now + 5000)
      ).toMatchObject({ state: 'ACCEPTED', attempts: 1 });
    } finally {
      outbox.close();
    }
  });
});

describe('Dispatch provider contracts', () => {
  it('authenticates WhatsApp callbacks over raw bytes and only promotes confirmed delivery', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'dispatch-callback-'));
    const path = join(directory, 'outbox.sqlite');
    const env = { AFTERLIFE_DISPATCH_WHATSAPP_APP_SECRET: 'fixture-app-secret' };
    const api = createDashboardApi(path, directory, env);
    const outbox = new DispatchOutbox(path);
    api.server.listen(0, '127.0.0.1');
    await once(api.server, 'listening');
    try {
      const address = api.server.address();
      if (!address || typeof address === 'string') throw new Error('Missing callback endpoint');
      const url = `http://127.0.0.1:${address.port}/api/v1/dispatch/whatsapp-webhook`;
      const receipt = 'wamid.fixture-callback';
      const scope = {
        destinationId: 'fixture-callback',
        channel: 'whatsapp',
        purpose: 'completion',
      } as const;
      async function postStatus(status: string, correlation?: string, tamper = false) {
        const body = JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              changes: [
                {
                  field: 'messages',
                  value: {
                    statuses: [{ id: receipt, status, biz_opaque_callback_data: correlation }],
                  },
                },
              ],
            },
          ],
        });
        const signature =
          'sha256=' +
          createHmac('sha256', env.AFTERLIFE_DISPATCH_WHATSAPP_APP_SECRET)
            .update(body)
            .digest('hex');
        return fetch(url, {
          method: 'POST',
          headers: { 'X-Hub-Signature-256': signature },
          body: tamper ? body + ' ' : body,
        });
      }
      const provider = {
        ...dispatchProvider({ channel: 'whatsapp' }),
        capabilities: { sends: true, reconciles: false, fallback: 'copy' } as const,
        async deliver(_text: string, correlation?: string) {
          expect((await postStatus('delivered', correlation, true)).status).toBe(403);
          expect(outbox.status(id)?.state).toBe('SENDING');
          expect((await postStatus('sent', correlation)).status).toBe(200);
          return { state: 'ACCEPTED', receipt } as const;
        },
      };
      expect((await fetch(url, { method: 'POST', body: '{}' })).status).toBe(403);
      const id = outbox.enqueue(simulatedReport, scope, provider, 'PUBLIC', now);
      expect(
        await outbox.process(id, scope.destinationId, provider, window, true, now)
      ).toMatchObject({ state: 'ACCEPTED', receipt });
      expect((await postStatus('delivered')).status).toBe(200);
      expect((await postStatus('sent')).status).toBe(200);
      expect(outbox.status(id)?.state).toBe('DELIVERED');
    } finally {
      outbox.close();
      await api.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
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
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{"messages":[{"id":"wamid.fixture"}]}'));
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
    expect(await provider.deliver(body)).toEqual({ state: 'ACCEPTED', receipt: 'wamid.fixture' });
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
