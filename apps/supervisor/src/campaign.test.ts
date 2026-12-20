import { createHash, randomUUID } from 'node:crypto';
import { AfterlifeStore, type CampaignWorkerRecord } from '@afterlife/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { applyKillAllAgentsCommand } from './campaign.js';
import { campaignConfigSchema } from './config.js';

describe('kill_all_agents command handling', () => {
  let store: AfterlifeStore | null = null;

  afterEach(() => {
    store?.close();
    store = null;
  });

  function setup() {
    store = new AfterlifeStore(':memory:');
    const now = new Date().toISOString();
    const configurationHash = createHash('sha256').update('campaign-test').digest('hex');
    const projectId = randomUUID();
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: 'kill-all-test',
      name: 'Kill all test',
      sourceRevision: 'fixture',
      configurationHash,
      evidenceReferences: [],
    });
    const config = campaignConfigSchema.parse({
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
    });
    const campaignId = randomUUID();
    const ownerId = 'supervisor-test-owner';
    const fencingToken = 1;
    store.createSupervisedCampaign({
      id: campaignId,
      createdAt: now,
      updatedAt: now,
      status: 'running',
      executionMode: 'fixture_test',
      configJson: config,
      configDigest: createHash('sha256').update(JSON.stringify(config)).digest('hex'),
      supervisorOwnerId: ownerId,
      supervisorFencingToken: fencingToken,
      startedAt: now,
      endedAt: null,
      endReason: null,
    });

    const workers: CampaignWorkerRecord[] = [];
    for (let index = 0; index < 2; index += 1) {
      const runId = randomUUID();
      store.saveRun({
        id: runId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: `kill-all-run-${index}`,
        projectId,
        status: 'running',
        executionMode: 'fixture_test',
        sequenceNumber: 0,
        sourceRevision: 'fixture',
        configurationHash,
        attemptNumber: 1,
        evidenceReferences: [],
        metadata: {},
      });
      const pid = 2200 + index;
      const worker: CampaignWorkerRecord = {
        id: randomUUID(),
        campaignId,
        runId,
        role: 'experiment_campaign',
        expectedRunMode: 'fixture_test',
        scheduleEvidence: {},
        phase: 'start',
        pid,
        processStartTicks: String(pid),
        startedAt: now,
        endedAt: null,
        exitCode: null,
        exitSignal: null,
        terminatedBySupervisor: false,
      };
      store.registerCampaignWorker({ campaignId, ownerId, fencingToken, worker });
      store.acquireWorkerLease({
        runId,
        ownerId: `worker-${index}`,
        leaseDurationMs: 60_000,
        now,
      });
      workers.push(worker);
    }
    return { campaignId, ownerId, fencingToken, workers };
  }

  it('signals every guarded active worker, records per-worker results, and keeps the campaign running', () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const command = store!.enqueueCampaignCommand({
      campaignId,
      ownerId,
      fencingToken,
      command: 'kill_all_agents',
      requestedBy: 'test',
    });
    const signals: { pid: number; signal: NodeJS.Signals }[] = [];
    const result = applyKillAllAgentsCommand({
      store: store!,
      campaignId,
      ownerId,
      fencingToken,
      command,
      processControl: {
        readStartTicks: (pid) => String(pid),
        signal(pid, signal) {
          signals.push({ pid, signal });
          return true;
        },
      },
    });

    expect(result.status).toBe('applied');
    expect([...result.affectedWorkers].sort((left, right) => left.pid - right.pid)).toEqual(
      workers
        .map((worker) => ({
          workerId: worker.id,
          role: worker.role,
          pid: worker.pid,
          runId: worker.runId,
          accepted: true,
        }))
        .sort((left, right) => left.pid - right.pid)
    );
    expect([...signals].sort((left, right) => left.pid - right.pid)).toEqual(
      workers
        .map((worker) => ({ pid: worker.pid, signal: 'SIGKILL' }))
        .sort((left, right) => left.pid - right.pid)
    );
    expect(signals.every((entry) => entry.pid !== process.pid)).toBe(true);
    expect(store!.getSupervisedCampaign(campaignId)?.status).toBe('running');
    expect(
      store!.listCampaignEvidence(campaignId)?.interruptions.map((entry) => ({
        reason: entry.evidence.reason,
        signalAccepted: entry.evidence.signalAccepted,
      }))
    ).toEqual([
      { reason: 'kill_all_agents', signalAccepted: true },
      { reason: 'kill_all_agents', signalAccepted: true },
    ]);
    expect(
      store!.listCampaignEvidence(campaignId)?.commands.find((entry) => entry.id === command.id)
    ).toMatchObject({ status: 'applied', resultJson: { stopping: false } });
  });

  it('rejects another kill_all_agents command while recovery is pending', () => {
    const { campaignId, ownerId, fencingToken } = setup();
    const processControl = {
      readStartTicks: (pid: number) => String(pid),
      signal: () => true,
    };
    const first = store!.enqueueCampaignCommand({
      campaignId,
      ownerId,
      fencingToken,
      command: 'kill_all_agents',
      requestedBy: 'test',
    });
    applyKillAllAgentsCommand({
      store: store!,
      campaignId,
      ownerId,
      fencingToken,
      command: first,
      processControl,
    });
    const second = store!.enqueueCampaignCommand({
      campaignId,
      ownerId,
      fencingToken,
      command: 'kill_all_agents',
      requestedBy: 'test',
    });
    const result = applyKillAllAgentsCommand({
      store: store!,
      campaignId,
      ownerId,
      fencingToken,
      command: second,
      processControl,
    });

    expect(result).toMatchObject({ status: 'rejected', affectedWorkers: [], recoveries: [] });
    expect(
      store!.listCampaignEvidence(campaignId)?.commands.find((entry) => entry.id === second.id)
    ).toMatchObject({
      status: 'rejected',
      resultJson: { reason: 'recovery_in_progress' },
    });
  });
});
