import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { AfterlifeStore } from '@afterlife/storage';
import { describe, expect, it } from 'vitest';
import { createDashboardApi } from '../../apps/api/src/server.js';

describe('dashboard API with persisted worker evidence', () => {
  it('serves an observed replacement lease and receipt from store records', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-dashboard-receipts-'));
    const dbPath = join(directory, 'afterlife.sqlite');
    const store = new AfterlifeStore(dbPath);
    const runId = 'recovered-fixture';
    const projectId = 'receipt-project';
    const evidence = {
      schemaVersion: 1 as const,
      createdAt: '2026-03-30T12:00:00.000Z',
      correlationId: runId,
      sourceRevision: 'fixture-revision',
      configurationHash: 'a'.repeat(64),
      evidenceReferences: [],
    };
    try {
      store.saveProject({ ...evidence, id: projectId, name: 'Receipt project' });
      store.saveRun({
        ...evidence,
        id: runId,
        projectId,
        status: 'created',
        sequenceNumber: 0,
        executionMode: 'fixture_test',
        attemptNumber: 1,
        metadata: {},
      });
      store.acquireWorkerLease({
        runId,
        ownerId: 'first-worker',
        leaseDurationMs: 1000,
        now: evidence.createdAt,
      });
      const resumedAt = '2026-03-30T12:00:02.000Z';
      const replacement = store.acquireWorkerLease({
        runId,
        ownerId: 'replacement-worker',
        leaseDurationMs: 1000,
        now: resumedAt,
      });
      if (!replacement) throw new Error('Expected an expired lease to be replaced');
      const receipt = store.createRecoveryReceipt({
        id: 'persisted-receipt',
        runId,
        workflowKind: 'agent_review',
        previousOwnerId: replacement.previousOwnerId,
        previousFencingToken: replacement.previousFencingToken,
        previousLeaseExpiresAt: replacement.previousLeaseExpiresAt,
        newOwnerId: replacement.ownerId,
        newFencingToken: replacement.fencingToken,
        resumedFromCheckpointId: 'checkpoint-before-interruption',
        completedStepsSkipped: ['atlas'],
        stepsExecutedAfterResume: [],
        resumedAt,
        completedAt: null,
        outcome: null,
      });
      const completedAt = '2026-03-30T12:00:02.500Z';
      store.completeRecoveryReceipt(receipt.id, {
        completedAt,
        outcome: 'completed',
        stepsExecutedAfterResume: ['chaos'],
      });
      for (const [sequenceNumber, eventType, payload] of [
        [
          0,
          'worker.lease_acquired',
          {
            fencingToken: replacement.fencingToken,
            previousFencingToken: replacement.previousFencingToken,
            previousLeaseExpired: replacement.previousLeaseExpired,
          },
        ],
        [1, 'worker.resume_started', { receiptId: receipt.id }],
        [2, 'worker.recovery_receipt', { receiptId: receipt.id, outcome: 'completed' }],
      ] as const) {
        store.saveRunEvent({
          ...evidence,
          id: eventType,
          createdAt: sequenceNumber === 2 ? completedAt : resumedAt,
          runId,
          sequenceNumber,
          eventType,
          payload,
          executionMode: 'fixture_test',
          attemptNumber: 2,
        });
      }
      const api = createDashboardApi(dbPath, join(directory, 'artifacts'));
      try {
        api.server.listen(0, '127.0.0.1');
        await once(api.server, 'listening');
        const address = api.server.address();
        if (!address || typeof address === 'string') throw new Error('Missing API address');
        const read = async (endpoint: string) => {
          const response = await fetch(
            `http://127.0.0.1:${address.port}/api/v1/runs/${runId}/${endpoint}`
          );
          expect(response.status).toBe(200);
          return response.json();
        };
        expect(await read('receipts')).toMatchObject({
          items: [
            {
              id: receipt.id,
              workflowKind: receipt.workflowKind,
              previousWorkerId: receipt.previousOwnerId,
              previousFencingToken: 1,
              previousOwnerExpiresAt: receipt.previousLeaseExpiresAt,
              newWorkerId: receipt.newOwnerId,
              fencingToken: 2,
              checkpoint: receipt.resumedFromCheckpointId,
              skippedSteps: ['atlas'],
              reexecutedSteps: ['chaos'],
              resumedAt,
              completedAt,
              outcome: 'completed',
              durationMs: 500,
              duplicateEffects: null,
            },
          ],
        });
        expect(await read('supervisor')).toMatchObject({
          enabled: false,
          workerId: receipt.newOwnerId,
          lease: { fencingToken: 2, previousFencingToken: 1, previousLeaseExpired: true },
        });
        expect(await read('events')).toMatchObject({
          items: [
            { kind: 'worker.lease_acquired' },
            { kind: 'worker.resume_started', recoveryReceiptId: receipt.id },
            { kind: 'worker.recovery_receipt', recoveryReceiptId: receipt.id },
          ],
        });
      } finally {
        await api.close();
      }
    } finally {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('serves a CLI checkout campaign and fixture repair, including replay and scoped artifacts', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-dashboard-'));
    const dbPath = join(directory, 'afterlife.sqlite');
    const artifacts = join(directory, 'artifacts');
    try {
      const cli = (...args: string[]) =>
        JSON.parse(
          execFileSync(
            process.execPath,
            ['--import', 'tsx', 'apps/cli/src/bin.ts', ...args, '--workspace', '.', '--json'],
            {
              encoding: 'utf8',
              env: {
                ...process.env,
                AFTERLIFE_DB_PATH: dbPath,
                AFTERLIFE_ARTIFACTS_DIR: artifacts,
              },
            }
          )
        ) as { runId: string; result: { status: string } };
      const campaign = cli('experiment', 'checkout', '--variant', 'seeded_teaching');
      expect(campaign.result.status).toBe('completed');
      const repair = cli('repair', 'start', campaign.runId, '--mode', 'fixture_test');
      expect(['blocked', 'completed']).toContain(repair.result.status);

      const api = createDashboardApi(dbPath, artifacts);
      api.server.listen(0, '127.0.0.1');
      await once(api.server, 'listening');
      try {
        const address = api.server.address();
        if (!address || typeof address === 'string') throw new Error('Missing API address');
        const base = `http://127.0.0.1:${address.port}/api/v1`;
        const campaignPath = `/runs/${campaign.runId}`;
        const repairPath = `/runs/${repair.runId}`;
        async function read(path: string) {
          const response = await fetch(base + path);
          expect(response.status, path).toBe(200);
          return response.json();
        }

        expect(await read('/health')).toMatchObject({
          localDemoEnabled: false,
          runCreationEnabled: false,
        });
        expect((await read('/projects')).items).not.toHaveLength(0);
        const runs = (await read('/runs')).items;
        expect(runs).toHaveLength(3);
        expect(runs.map((run: { id: string }) => run.id)).toEqual(
          expect.arrayContaining([campaign.runId, repair.runId])
        );
        const summary = await read(campaignPath + '/summary');
        expect(summary).toMatchObject({
          mode: 'fixture_test',
          status: 'completed',
          checkpoint: expect.any(String),
          agents: expect.arrayContaining([expect.objectContaining({ id: 'ATLAS' })]),
          metrics: {
            experimentsWithViolations: expect.any(Number),
            invariantViolations: expect.any(Number),
            repairsReadyForReview: expect.any(Number),
          },
        });
        const { items: events } = await read(campaignPath + '/events');
        expect(events.length).toBeGreaterThan(2);
        const stream = await fetch(base + campaignPath + '/events/stream?after=' + events[0].id, {
          headers: { 'Last-Event-ID': events[1].id },
        });
        const reader = stream.body?.getReader();
        try {
          expect(stream.headers.get('content-type')).toContain('text/event-stream');
          const decoder = new TextDecoder();
          let frames = '';
          while (reader && !frames.includes('\nid: ')) {
            const chunk = await reader.read();
            if (chunk.done) break;
            frames += decoder.decode(chunk.value, { stream: true });
          }
          expect(frames).toMatch(/^: connected\n\nid: \S+/);
          expect(frames.split('\n')[2]).toBe('id: ' + events[2].id);
        } finally {
          await reader?.cancel();
        }

        const { items: experiments } = await read(campaignPath + '/experiments');
        expect(summary.metrics.experimentsWithViolations).toBe(
          experiments.filter((entry: { evaluations: { outcome: string }[] }) =>
            entry.evaluations.some((evaluation) => evaluation.outcome === 'violated')
          ).length
        );
        expect(await read(campaignPath + '/experiments/' + experiments[0].id)).toEqual(
          experiments[0]
        );
        expect(
          experiments.some((entry: { evaluations: { outcome: string }[] }) =>
            entry.evaluations.some((row) => row.outcome === 'violated')
          )
        ).toBe(true);
        expect(
          experiments.flatMap((entry: { evaluations: unknown[] }) => entry.evaluations)
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              invariant: 'I1',
              invariantName: 'Payment uniqueness',
              invariantDescription: expect.any(String),
            }),
          ])
        );
        const { items: incidents } = await read(campaignPath + '/incidents');
        const incident = incidents[0];
        expect(incident).toMatchObject({
          experimentId: expect.any(String),
          violationCount: expect.any(Number),
        });
        const incidentPath = campaignPath + '/incidents/' + incident.id;
        expect(await read(incidentPath)).toEqual(incident);
        const replay = await read(incidentPath + '/replay');
        expect(replay.candidate).toBeNull();
        expect(replay.original.frames).toEqual(
          expect.arrayContaining([expect.objectContaining({ state: expect.any(Object) })])
        );

        const { items: candidates } = await read(repairPath + '/candidates');
        expect(candidates).toHaveLength(2);
        expect(candidates).toEqual(
          expect.arrayContaining([expect.objectContaining({ verdict: 'rejected' })])
        );
        const candidate = candidates[0];
        const candidatePath = repairPath + '/candidates/' + candidate.id;
        expect(await read(candidatePath)).toMatchObject({ incidentRunId: campaign.runId });
        expect(await read(candidatePath + '/quality')).toMatchObject({
          candidateId: candidate.id,
          sonar: candidate.sonar,
        });
        const artifactPath = '/artifacts/' + candidate.diff;
        const artifact = await fetch(base + repairPath + artifactPath + '?format=diff');
        expect(artifact.status).toBe(200);
        expect(artifact.headers.get('content-disposition')).toMatch(/^attachment;/);
        expect(await artifact.text()).toContain('diff --git');
        expect((await fetch(base + campaignPath + artifactPath)).status).toBe(404);
        expect(await read(campaignPath + '/supervisor')).toMatchObject({
          enabled: false,
          status: 'unavailable',
        });
        expect(await read(campaignPath + '/receipts')).toEqual({ items: [], nextCursor: null });
        expect(await read(campaignPath + '/morning-report')).toMatchObject({
          runId: campaign.runId,
          headline: 'Checkout campaign evidence',
        });
        expect(await read(repairPath + '/morning-report')).toMatchObject({
          stats: { candidates: 2 },
        });
        expect(
          (
            await fetch(base + campaignPath + '/blackout/interrupt', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Origin: new URL(base).origin },
              body: JSON.stringify({ workerId: 'unknown', idempotencyKey: 'test-interrupt' }),
            })
          ).status
        ).toBe(503);
        expect((await fetch(new URL('/api/notify/status', base))).status).toBe(404);
      } finally {
        await api.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 180_000);
});
