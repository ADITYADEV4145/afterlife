import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import { seedRepairTestFixture } from '@afterlife/repair/test-fixtures';
import { readProcessStartTicks } from '@afterlife/supervisor';
import { afterEach, describe, expect, it } from 'vitest';
import { createDashboardApi } from './server.js';

describe('local-demo campaign API', () => {
  let directory = '';
  let api: ReturnType<typeof createDashboardApi> | null = null;
  let baseUrl = '';
  let campaignId = '';
  let workerId = '';
  let originalLocalDemo: string | undefined;

  async function start(localDemoEnabled: boolean, withReceiptResumedAtRecovery = false) {
    originalLocalDemo = process.env.AFTERLIFE_LOCAL_DEMO;
    process.env.AFTERLIFE_LOCAL_DEMO = localDemoEnabled ? 'true' : 'false';
    directory = mkdtempSync(join(tmpdir(), 'afterlife-campaign-api-'));
    const dbPath = join(directory, 'api.sqlite');
    const artifactsRoot = join(directory, 'artifacts');
    const store = new AfterlifeStore(dbPath);
    const now = new Date().toISOString();
    const digest = createHash('sha256').update('campaign-api-test').digest('hex');
    const projectId = randomUUID();
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: 'campaign-api-test',
      name: 'Campaign API test',
      sourceRevision: 'fixture',
      configurationHash: digest,
      evidenceReferences: [],
    });
    const runId = randomUUID();
    store.saveRun({
      id: runId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: 'campaign-api-run',
      projectId,
      status: 'running',
      executionMode: 'fixture_test',
      sequenceNumber: 0,
      sourceRevision: 'fixture',
      configurationHash: digest,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {},
    });
    const config = {
      durationMs: 60_000,
      cycleIntervalMs: 1000,
      roles: ['experiment_campaign'],
      mode: 'fixture_test',
      seed: 7,
      maxInterruptions: 2,
      minInterruptionIntervalMs: 0,
      interruptProbability: 0,
      interruptDelayRangeMs: [0, 0],
      maxRecoveryAttempts: 2,
      recoveryTimeoutMs: 5000,
      maxModelRequests: 10,
      maxConcurrentWorkers: 1,
    };
    campaignId = randomUUID();
    store.createSupervisedCampaign({
      id: campaignId,
      createdAt: now,
      updatedAt: now,
      status: 'running',
      executionMode: 'fixture_test',
      configJson: config,
      configDigest: createHash('sha256').update(JSON.stringify(config)).digest('hex'),
      supervisorOwnerId: 'api-supervisor',
      supervisorFencingToken: 1,
      startedAt: now,
      endedAt: null,
      endReason: null,
    });
    const processStartTicks = readProcessStartTicks(process.pid);
    if (processStartTicks === null) throw new Error('Current process start ticks are unavailable');
    workerId = randomUUID();
    store.registerCampaignWorker({
      campaignId,
      ownerId: 'api-supervisor',
      fencingToken: 1,
      worker: {
        id: workerId,
        campaignId,
        runId,
        role: 'experiment_campaign',
        expectedRunMode: 'fixture_test',
        scheduleEvidence: { interrupt: false },
        phase: 'start',
        pid: process.pid,
        processStartTicks,
        startedAt: now,
        endedAt: null,
        exitCode: null,
        exitSignal: null,
        terminatedBySupervisor: false,
      },
    });
    if (withReceiptResumedAtRecovery) {
      const terminatedAt = new Date(Date.parse(now) + 1000).toISOString();
      const resumedAt = new Date(Date.parse(terminatedAt) + 1000).toISOString();
      const receiptId = randomUUID();
      const interruptionId = randomUUID();
      store.updateRunStatus(runId, 'completed');
      store.finishCampaignWorker({
        campaignId,
        ownerId: 'api-supervisor',
        fencingToken: 1,
        workerId,
        endedAt: terminatedAt,
        exitCode: null,
        exitSignal: 'SIGKILL',
        terminatedBySupervisor: true,
      });
      store.createRecoveryReceipt({
        id: receiptId,
        runId,
        workflowKind: 'experiment_campaign',
        previousOwnerId: 'api-supervisor',
        previousFencingToken: 1,
        previousLeaseExpiresAt: terminatedAt,
        newOwnerId: 'receipt-resumed-at-test',
        newFencingToken: 2,
        resumedFromCheckpointId: null,
        completedStepsSkipped: [],
        stepsExecutedAfterResume: [],
        resumedAt,
        completedAt: resumedAt,
        outcome: 'completed',
      });
      store.createCampaignInterruption({
        campaignId,
        ownerId: 'api-supervisor',
        fencingToken: 1,
        interruption: {
          id: interruptionId,
          campaignId,
          workerId,
          runId,
          interruptedOperation: 'scheduled_interruption',
          lastConfirmedCheckpointSeq: null,
          completedBefore: [],
          terminatedAt,
          restartAt: null,
          recoveryConfirmedAt: null,
          recoveryMs: null,
          repeatedCompleted: null,
          resumedUnfinished: null,
          lostWork: null,
          outcome: 'pending',
          recoveryReceiptId: null,
          evidence: {
            reason: 'scheduled_interruption',
            priorOwnerId: 'api-supervisor',
            priorFencingToken: 1,
          },
        },
      });
      store.completeCampaignInterruption({
        campaignId,
        ownerId: 'api-supervisor',
        fencingToken: 1,
        interruptionId,
        restartAt: resumedAt,
        recoveryConfirmedAt: resumedAt,
        recoveryMs: Date.parse(resumedAt) - Date.parse(terminatedAt),
        repeatedCompleted: [],
        resumedUnfinished: [],
        lostWork: [],
        outcome: 'recovered',
        recoveryReceiptId: receiptId,
        evidence: {
          reason: 'scheduled_interruption',
          priorOwnerId: 'api-supervisor',
          priorFencingToken: 1,
          previousFencingToken: 1,
          newFencingToken: 2,
          recoveryOutcome: 'completed',
          restartAtSource: 'receipt_resumed_at',
        },
      });
    }
    store.close();

    api = createDashboardApi(dbPath, artifactsRoot);
    await new Promise<void>((resolve, reject) => {
      api!.server.once('error', reject);
      api!.server.listen(0, '127.0.0.1', resolve);
    });
    const address = api.server.address();
    if (address === null || typeof address === 'string') throw new Error('API did not bind TCP');
    baseUrl = `http://127.0.0.1:${address.port}`;
  }

  afterEach(async () => {
    await api?.close();
    api = null;
    if (directory) rmSync(directory, { recursive: true, force: true });
    if (originalLocalDemo === undefined) delete process.env.AFTERLIFE_LOCAL_DEMO;
    else process.env.AFTERLIFE_LOCAL_DEMO = originalLocalDemo;
  });

  it('returns 503 for campaign routes when local demo is disabled and reports health accurately', async () => {
    await start(false);
    const health = await fetch(`${baseUrl}/api/v1/health`);
    expect(await health.json()).toMatchObject({ localDemoEnabled: false });

    const campaigns = await fetch(`${baseUrl}/api/v1/campaigns`);
    expect(campaigns.status).toBe(503);
  });

  it('returns receipt-inferred recovery notes from campaign collection and detail routes', async () => {
    await start(true, true);
    const collectionResponse = await fetch(`${baseUrl}/api/v1/campaigns`);
    expect(collectionResponse.status).toBe(200);
    const campaigns = await collectionResponse.json();
    expect(campaigns).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          verification: expect.objectContaining({
            ok: true,
            notes: [
              expect.stringContaining(
                'restart time inferred from recovery receipt (replacement launch not registered)'
              ),
            ],
          }),
        }),
      ])
    );

    const detailResponse = await fetch(`${baseUrl}/api/v1/campaigns/${campaignId}`);
    expect(detailResponse.status).toBe(200);
    expect(await detailResponse.json()).toMatchObject({
      verification: {
        ok: true,
        notes: [
          expect.stringContaining(
            'restart time inferred from recovery receipt (replacement launch not registered)'
          ),
        ],
      },
    });
  });

  it('rejects stale confirmation and active worker sets with 409', async () => {
    await start(true);
    const preview = await fetch(`${baseUrl}/api/v1/campaigns/${campaignId}/kill-preview`);
    expect(await preview.json()).toEqual([
      expect.objectContaining({
        id: workerId,
        role: 'experiment_campaign',
        runId: expect.any(String),
      }),
    ]);
    const post = (confirmCampaignId: string, expectedWorkerIds: string[]) =>
      fetch(`${baseUrl}/api/v1/campaigns/${campaignId}/commands`, {
        method: 'POST',
        headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command: 'kill_all_agents',
          confirmCampaignId,
          expectedWorkerIds,
        }),
      });

    expect((await post('different-campaign', [workerId])).status).toBe(409);
    expect((await post(campaignId, [])).status).toBe(409);
  });

  it('enqueues a confirmed kill command and returns 202 without signalling workers', async () => {
    await start(true);
    const response = await fetch(`${baseUrl}/api/v1/campaigns/${campaignId}/commands`, {
      method: 'POST',
      headers: { Origin: baseUrl, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command: 'kill_all_agents',
        confirmCampaignId: campaignId,
        expectedWorkerIds: [workerId],
      }),
    });

    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({
      campaignId,
      command: 'kill_all_agents',
      status: 'pending',
      requestedBy: 'local-dashboard',
    });
  });
});

describe('repair history API', () => {
  it('returns lifecycle history for the selected repair run', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-repair-history-api-'));
    const dbPath = join(directory, 'afterlife.sqlite');
    const store = new AfterlifeStore(dbPath);
    const candidateId = randomUUID();
    const now = '2026-12-20T12:00:00.000Z';
    let runId = '';
    let taskId = '';
    try {
      const fixture = seedRepairTestFixture(store, {
        now,
        projectName: 'Repair history API fixture',
        workflowPayload: {
          task: { executionMode: 'fixture_test' },
          finalResult: { candidates: [{ candidateId, verdict: { blockingReasons: [] } }] },
        },
      });
      runId = fixture.runId;
      taskId = fixture.taskId;
      store.appendRepairWorkflowEvent({
        taskId,
        sequenceNumber: 0,
        occurredAt: now,
        eventType: 'repair.candidate.state_changed',
        payload: {
          candidateId,
          from: null,
          to: 'PROPOSED',
          reasonCodes: [],
        },
      });
      const api = createDashboardApi(dbPath, join(directory, 'artifacts'));
      try {
        api.server.listen(0, '127.0.0.1');
        await once(api.server, 'listening');
        const address = api.server.address();
        if (!address || typeof address === 'string') throw new Error('Missing API address');
        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/v1/runs/${runId}/repair-history`
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          runId,
          workflows: [
            {
              taskId,
              candidates: [
                {
                  candidateId,
                  origin: 'fixture_test',
                  lifecycleTransitions: [{ from: null, to: 'PROPOSED' }],
                },
              ],
            },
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
});

describe('parallel universe API', () => {
  it('returns the persisted comparison after validating its schema', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-universes-api-'));
    const dbPath = join(directory, 'afterlife.sqlite');
    const artifactsRoot = join(directory, 'artifacts');
    const store = new AfterlifeStore(dbPath);
    const runId = randomUUID();
    const comparisonRunId = randomUUID();
    const projectId = randomUUID();
    const now = new Date().toISOString();
    const revision = 'a'.repeat(40);
    const configurationHash = 'b'.repeat(64);
    let api: ReturnType<typeof createDashboardApi> | null = null;
    let storeClosed = false;
    try {
      store.saveProject({
        id: projectId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: runId,
        name: 'Universe API fixture',
        sourceRevision: revision,
        configurationHash,
        evidenceReferences: [],
      });
      store.saveRun({
        id: runId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: runId,
        projectId,
        status: 'completed',
        executionMode: 'fixture_test',
        sequenceNumber: 0,
        sourceRevision: revision,
        configurationHash,
        attemptNumber: 1,
        evidenceReferences: [],
        metadata: { workflowType: 'checkout-experiment' },
      });
      store.saveRun({
        id: comparisonRunId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: comparisonRunId,
        projectId,
        status: 'completed',
        executionMode: 'fixture_test',
        sequenceNumber: 1,
        sourceRevision: revision,
        configurationHash,
        attemptNumber: 1,
        evidenceReferences: [],
        metadata: { workflowType: 'universe-comparison', sourceRunId: runId },
      });
      const artifacts = new RunArtifactStore(store, artifactsRoot);
      const bundle = artifacts.write({
        runId: comparisonRunId,
        name: 'universe-bundle-normal',
        contentType: 'application/json',
        bytes: Buffer.from('{}'),
        correlationId: comparisonRunId,
        sourceRevision: revision,
        configurationHash,
        executionMode: 'fixture_test',
        attemptNumber: 1,
      });
      const outcome = {
        status: 'completed',
        reason: null,
        measurements: {
          successfulPayments: 1,
          committedOrders: 1,
          inventoryChange: 1,
          committedUnits: 1,
          confirmations: 1,
        },
        persistedRequestStates: [{ intentId: 'intent-1', status: 'completed' }],
        invariantResults: { I1: 'passed' },
        businessEquivalent: true,
      };
      const response = {
        comparison: {
          schemaVersion: 1,
          runId: comparisonRunId,
          sourceRunId: runId,
          sourceRevision: revision,
          generatedAt: now,
          seed: 7,
          variant: 'seeded_teaching',
          boundaryId: 'after_payment_commit',
          rows: [
            {
              universe: 'normal',
              boundaryId: null,
              status: 'completed',
              reason: null,
              expected: outcome,
              observed: outcome,
              businessEquivalent: true,
            },
          ],
        },
        bundles: [
          {
            universe: 'normal',
            artifactId: bundle.id,
            logicalReference: bundle.logicalReference,
            digestSha256: bundle.digestSha256,
            name: bundle.name,
          },
        ],
      };
      artifacts.write({
        runId: comparisonRunId,
        name: 'universe-comparison',
        contentType: 'application/json',
        bytes: Buffer.from(JSON.stringify(response)),
        correlationId: comparisonRunId,
        sourceRevision: revision,
        configurationHash,
        executionMode: 'fixture_test',
        attemptNumber: 1,
      });
      store.close();
      storeClosed = true;

      api = createDashboardApi(dbPath, artifactsRoot);
      api.server.listen(0, '127.0.0.1');
      await once(api.server, 'listening');
      const address = api.server.address();
      if (!address || typeof address === 'string') throw new Error('Missing API address');
      const result = await fetch(`http://127.0.0.1:${address.port}/api/v1/runs/${runId}/universes`);

      expect(result.status).toBe(200);
      expect(await result.json()).toEqual(response);
    } finally {
      if (api !== null) {
        await api.close();
      }
      if (!storeClosed) {
        store.close();
      }
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
