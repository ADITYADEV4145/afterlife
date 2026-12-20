import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseTirionMaxModelRequests } from '@afterlife/integrations';
import {
  AfterlifeStore,
  type CampaignInterruptionRecord,
  type CampaignWorkerRecord,
} from '@afterlife/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyKillAllAgentsCommand,
  listSignalableCampaignWorkers,
  makeChildEnvironment,
  modelRequestsUsed,
  reconcileOnResume,
  recordSupervisorLeaseRevocation,
  resumeSupervisedCampaign,
  tirionMaxModelRequestsForWorker,
} from './campaign.js';
import { campaignConfigSchema } from './config.js';
import { readProcessStartTicks } from './process.js';
import { verifyCampaign } from './verification.js';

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

  function applyKillAll(
    campaignId: string,
    ownerId: string,
    fencingToken: number,
    workers: readonly CampaignWorkerRecord[]
  ) {
    const command = store!.enqueueCampaignCommand({
      campaignId,
      ownerId,
      fencingToken,
      command: 'kill_all_agents',
      requestedBy: 'test',
      expectedWorkerIds: workers.map((worker) => worker.id),
    });
    return applyKillAllAgentsCommand({
      store: store!,
      campaignId,
      ownerId,
      fencingToken,
      command,
      processControl: {
        readStartTicks: (pid) => String(pid),
        signal: () => true,
      },
    });
  }

  function createPendingInterruption(
    target: CampaignWorkerRecord,
    ownerId: string,
    fencingToken: number,
    now: string,
    evidence: Record<string, unknown> = {
      reason: 'kill_all_agents',
      priorOwnerId: 'worker-0',
      priorFencingToken: 1,
    },
    interruptedOperation: CampaignInterruptionRecord['interruptedOperation'] = 'kill_all_agents'
  ): CampaignInterruptionRecord {
    const interruption: CampaignInterruptionRecord = {
      id: randomUUID(),
      campaignId: target.campaignId,
      workerId: target.id,
      runId: target.runId,
      interruptedOperation,
      lastConfirmedCheckpointSeq: null,
      completedBefore: [],
      terminatedAt: now,
      restartAt: null,
      recoveryConfirmedAt: null,
      recoveryMs: null,
      repeatedCompleted: null,
      resumedUnfinished: null,
      lostWork: null,
      outcome: 'pending',
      recoveryReceiptId: null,
      evidence,
    };
    store!.createCampaignInterruption({
      campaignId: target.campaignId,
      ownerId,
      fencingToken,
      interruption,
    });
    return interruption;
  }

  function finishWorkers(
    workers: readonly CampaignWorkerRecord[],
    ownerId: string,
    fencingToken: number,
    now: string,
    targetWorkerId: string,
    exitCode: number | null,
    exitSignal: NodeJS.Signals | null
  ): void {
    for (const worker of workers) {
      store!.finishCampaignWorker({
        campaignId: worker.campaignId,
        ownerId,
        fencingToken,
        workerId: worker.id,
        endedAt: now,
        exitCode,
        exitSignal,
        terminatedBySupervisor: worker.id === targetWorkerId,
      });
    }
  }

  it('signals every guarded active worker, records per-worker results, and keeps the campaign running', () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const command = store!.enqueueCampaignCommand({
      campaignId,
      ownerId,
      fencingToken,
      command: 'kill_all_agents',
      requestedBy: 'test',
      expectedWorkerIds: workers.map((worker) => worker.id),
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

  it('rejects a queued dashboard command if a confirmed PID no longer identifies its worker', () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const command = store!.enqueueCampaignCommand({
      campaignId,
      ownerId,
      fencingToken,
      command: 'kill_all_agents',
      requestedBy: 'local-dashboard',
      expectedWorkerIds: workers.map(({ id }) => id),
    });
    const signal = vi.fn(() => true);
    const result = applyKillAllAgentsCommand({
      store: store!,
      campaignId,
      ownerId,
      fencingToken,
      command,
      processControl: {
        readStartTicks: (pid) => (pid === workers[0]?.pid ? String(pid) : 'changed'),
        signal,
      },
    });
    expect(result.status).toBe('rejected');
    expect(signal).not.toHaveBeenCalled();
    expect(store!.listCampaignEvidence(campaignId)?.commands.at(-1)?.resultJson).toEqual({
      reason: 'stale_confirmation',
      affectedWorkers: [],
    });
  });

  it('rejects a command when the signalable worker set changes after confirmation', () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const expectedWorkerIds = workers.map((worker) => worker.id);
    store!.enqueueCampaignCommand({
      campaignId,
      ownerId,
      fencingToken,
      command: 'kill_all_agents',
      requestedBy: 'test',
      expectedWorkerIds,
    });
    const command = store!
      .listCampaignEvidence(campaignId)!
      .commands.find((entry) => entry.command === 'kill_all_agents')!;
    expect(command.expectedWorkerIds).toEqual(expectedWorkerIds);
    store!.finishCampaignWorker({
      campaignId,
      ownerId,
      fencingToken,
      workerId: workers[0]!.id,
      endedAt: new Date().toISOString(),
      exitCode: 0,
      exitSignal: null,
      terminatedBySupervisor: false,
    });
    const signals: number[] = [];
    const result = applyKillAllAgentsCommand({
      store: store!,
      campaignId,
      ownerId,
      fencingToken,
      command,
      processControl: {
        readStartTicks: (pid) => String(pid),
        signal(pid) {
          signals.push(pid);
          return true;
        },
      },
    });

    expect(result).toMatchObject({
      status: 'rejected',
      affectedWorkers: [],
      recoveries: [],
    });
    expect(signals).toEqual([]);
    expect(
      store!.listCampaignEvidence(campaignId)?.commands.find((entry) => entry.id === command.id)
    ).toMatchObject({
      status: 'rejected',
      resultJson: { reason: 'stale_confirmation' },
    });
  });

  it('uses the shared signalable worker filter and revokes a confirmed dead worker lease', () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const signalableWorkers = listSignalableCampaignWorkers(store!, campaignId, (pid) =>
      pid === workers[0]?.pid ? String(pid) : 'stale-start-ticks'
    );
    expect(signalableWorkers.map((worker) => worker.id)).toEqual([workers[0]?.id]);

    const result = applyKillAll(campaignId, ownerId, fencingToken, workers);
    const recovery = result.recoveries[0];
    expect(recovery).toBeDefined();
    const recorded = recordSupervisorLeaseRevocation({
      store: store!,
      campaignId,
      ownerId,
      fencingToken,
      runId: recovery!.worker.runId,
      interruption: recovery!.interruption,
    });

    expect(recorded.leaseRevokedBySupervisor).toBe(true);
    expect(recorded.interruption.evidence.leaseRevokedBySupervisor).toBe(true);
    const lease = store!.getWorkerLease(recovery!.worker.runId);
    expect(lease?.fencingToken).toBe(1);
    expect(Date.parse(lease!.expiresAt)).toBeLessThanOrEqual(Date.now());
  });

  it('keeps the lease expiry fallback when the fenced revocation fails', () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const result = applyKillAll(campaignId, ownerId, fencingToken, workers);
    const recovery = result.recoveries[0];
    expect(recovery).toBeDefined();
    const leaseBefore = store!.getWorkerLease(recovery!.worker.runId);
    const failed = recordSupervisorLeaseRevocation({
      store: store!,
      campaignId,
      ownerId,
      fencingToken,
      runId: recovery!.worker.runId,
      interruption: {
        ...recovery!.interruption,
        evidence: { ...recovery!.interruption.evidence, priorFencingToken: 999 },
      },
    });

    expect(failed.leaseRevokedBySupervisor).toBe(false);
    expect(failed.interruption.evidence.leaseRevokedBySupervisor).toBe(false);
    expect(store!.getWorkerLease(recovery!.worker.runId)).toEqual(leaseBefore);
  });

  it('revokes the lease for a confirmed scheduled interruption', () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const worker = workers[0]!;
    const interruption: CampaignInterruptionRecord = {
      id: randomUUID(),
      campaignId,
      workerId: worker.id,
      runId: worker.runId,
      interruptedOperation: 'scheduled_interruption',
      lastConfirmedCheckpointSeq: null,
      completedBefore: [],
      terminatedAt: new Date().toISOString(),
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
        priorOwnerId: 'worker-0',
        priorFencingToken: 1,
      },
    };
    store!.createCampaignInterruption({
      campaignId,
      ownerId,
      fencingToken,
      interruption,
    });

    const recorded = recordSupervisorLeaseRevocation({
      store: store!,
      campaignId,
      ownerId,
      fencingToken,
      runId: worker.runId,
      interruption,
    });

    expect(recorded.leaseRevokedBySupervisor).toBe(true);
    expect(recorded.interruption.evidence).toMatchObject({
      reason: 'scheduled_interruption',
      leaseRevokedBySupervisor: true,
    });
    expect(Date.parse(store!.getWorkerLease(worker.runId)!.expiresAt)).toBeLessThanOrEqual(
      Date.now()
    );
  });

  it('rejects another kill_all_agents command while recovery is pending', () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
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
      expectedWorkerIds: workers.map((worker) => worker.id),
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
      expectedWorkerIds: workers.map((worker) => worker.id),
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

  it('restores a resume wait state for an exited target with a pending interruption', async () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const target = workers[0]!;
    const now = new Date().toISOString();
    const interruption = createPendingInterruption(target, ownerId, fencingToken, now);
    finishWorkers(workers, ownerId, fencingToken, now, target.id, null, 'SIGKILL');
    const campaign = store!.getSupervisedCampaign(campaignId)!;
    const reconciled = await reconcileOnResume(
      {
        store: store!,
        repoRoot: '/repo',
        workspaceRoot: '/workspace',
        dbPath: ':memory:',
        artifactsRoot: '/artifacts',
      },
      { campaign, ownerId, fencingToken, config: campaignConfigSchema.parse(campaign.configJson) }
    );

    expect(reconciled).toMatchObject({
      runId: target.runId,
      phase: 'awaiting_lease',
      worker: { id: target.id },
      interruption: { id: interruption.id, outcome: 'pending' },
      previousFencingToken: 1,
    });
  });

  it('adopts a live resume replacement without signalling it during takeover', async () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const target = workers[0]!;
    const now = new Date().toISOString();
    const interruption = createPendingInterruption(target, ownerId, fencingToken, now, {
      reason: 'kill_all_agents',
      priorOwnerId: 'worker-0',
      previousFencingToken: 1,
    });
    finishWorkers(workers, ownerId, fencingToken, now, target.id, 0, null);
    const processStartTicks = readProcessStartTicks(process.pid);
    if (processStartTicks === null)
      throw new Error('A live Linux process is required for this test.');
    const replacement: CampaignWorkerRecord = {
      ...target,
      id: randomUUID(),
      phase: 'resume',
      pid: process.pid,
      processStartTicks,
      startedAt: now,
      endedAt: null,
      exitCode: null,
      exitSignal: null,
      terminatedBySupervisor: false,
    };
    store!.registerCampaignWorker({ campaignId, ownerId, fencingToken, worker: replacement });
    const kill = vi.spyOn(process, 'kill').mockReturnValue(true);

    try {
      const campaign = store!.getSupervisedCampaign(campaignId)!;
      const reconciled = await reconcileOnResume(
        {
          store: store!,
          repoRoot: '/repo',
          workspaceRoot: '/workspace',
          dbPath: ':memory:',
          artifactsRoot: '/artifacts',
        },
        { campaign, ownerId, fencingToken, config: campaignConfigSchema.parse(campaign.configJson) }
      );

      expect(reconciled).toMatchObject({
        runId: target.runId,
        phase: 'resume',
        worker: { id: replacement.id },
        adopted: true,
        interruption: { id: interruption.id, outcome: 'pending' },
        previousFencingToken: 1,
        signalAccepted: false,
      });
      expect(kill).not.toHaveBeenCalled();
    } finally {
      kill.mockRestore();
    }
  });

  it('recovers a completed adopted replacement after a scheduled interruption', async () => {
    const { campaignId, ownerId, fencingToken, workers } = setup();
    const target = workers[0]!;
    const now = new Date().toISOString();
    const interruption = createPendingInterruption(
      target,
      ownerId,
      fencingToken,
      now,
      {
        reason: 'scheduled_interruption',
        priorOwnerId: 'worker-0',
        priorFencingToken: 1,
      },
      'scheduled_interruption'
    );
    finishWorkers(workers, ownerId, fencingToken, now, target.id, null, 'SIGKILL');
    const replacement: CampaignWorkerRecord = {
      ...target,
      id: randomUUID(),
      phase: 'resume',
      pid: 987654,
      processStartTicks: '987654321',
      startedAt: now,
      endedAt: null,
      exitCode: null,
      exitSignal: null,
      terminatedBySupervisor: false,
    };
    store!.registerCampaignWorker({ campaignId, ownerId, fencingToken, worker: replacement });
    const controller = new AbortController();
    let startTickReads = 0;
    controller.abort();
    const lease = store!.getWorkerLease(target.runId)!;
    store!.revokeWorkerLeaseForDeadOwner({
      runId: target.runId,
      expectedOwnerId: lease.ownerId,
      expectedFencingToken: lease.fencingToken,
      reason: 'test_completed_replacement',
    });

    await resumeSupervisedCampaign({
      store: store!,
      repoRoot: '/repo',
      workspaceRoot: '/workspace',
      dbPath: ':memory:',
      artifactsRoot: '/artifacts',
      campaignId,
      signal: controller.signal,
      processControl: {
        readStartTicks: () => {
          startTickReads += 1;
          if (startTickReads === 1) return replacement.processStartTicks;

          if (startTickReads === 2) {
            const currentLease = store!.getWorkerLease(target.runId)!;
            const completedAt = new Date().toISOString();
            store!.createRecoveryReceipt({
              id: randomUUID(),
              runId: target.runId,
              workflowKind: 'experiment_campaign',
              previousOwnerId: currentLease.ownerId,
              previousFencingToken: currentLease.fencingToken,
              previousLeaseExpiresAt: currentLease.expiresAt,
              newOwnerId: 'replacement-worker',
              newFencingToken: currentLease.fencingToken + 1,
              resumedFromCheckpointId: null,
              completedStepsSkipped: [],
              stepsExecutedAfterResume: [],
              resumedAt: completedAt,
              completedAt,
              outcome: 'completed',
            });
            store!.updateRunStatus(target.runId, 'completed');
          }
          return null;
        },
        signal: () => true,
      },
    });

    expect(startTickReads).toBe(2);
    const recoveredInterruption = store!
      .listCampaignEvidence(campaignId)
      ?.interruptions.find((entry) => entry.id === interruption.id);
    expect(recoveredInterruption).toMatchObject({
      outcome: 'recovered',
      recoveryReceiptId: expect.any(String),
    });
    const receipt = store!
      .listRecoveryReceipts(target.runId)
      .find((entry) => entry.id === recoveredInterruption?.recoveryReceiptId);
    expect(receipt).toMatchObject({ previousFencingToken: 1, newFencingToken: 2 });
    expect(
      store!.listCampaignEvidence(campaignId)?.workers.filter((worker) => worker.phase === 'resume')
    ).toHaveLength(1);
  });
});

describe('campaign model request budgeting', () => {
  let store: AfterlifeStore | null = null;
  let artifactsRoot: string | null = null;

  afterEach(() => {
    store?.close();
    store = null;
    if (artifactsRoot !== null) rmSync(artifactsRoot, { recursive: true, force: true });
    artifactsRoot = null;
  });

  function setupLiveCampaign() {
    store = new AfterlifeStore(':memory:');
    const now = new Date().toISOString();
    const configurationHash = createHash('sha256').update('live-model-budget').digest('hex');
    const projectId = randomUUID();
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: 'live-model-budget',
      name: 'Live model budget',
      sourceRevision: 'fixture',
      configurationHash,
      evidenceReferences: [],
    });
    const runId = randomUUID();
    store.saveRun({
      id: runId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: runId,
      projectId,
      status: 'running',
      executionMode: 'live',
      sequenceNumber: 0,
      sourceRevision: 'fixture',
      configurationHash,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {},
    });
    const config = campaignConfigSchema.parse({
      durationMs: 60_000,
      cycleIntervalMs: 1000,
      roles: ['agent_review'],
      mode: 'live',
      seed: 7,
      maxInterruptions: 2,
      minInterruptionIntervalMs: 0,
      interruptProbability: 0,
      interruptDelayRangeMs: [0, 0],
      maxRecoveryAttempts: 2,
      recoveryTimeoutMs: 5000,
      maxModelRequests: 3,
    });
    const campaignId = randomUUID();
    store.createSupervisedCampaign({
      id: campaignId,
      createdAt: now,
      updatedAt: now,
      status: 'running',
      executionMode: 'live',
      configJson: config,
      configDigest: createHash('sha256').update(JSON.stringify(config)).digest('hex'),
      supervisorOwnerId: 'live-budget-owner',
      supervisorFencingToken: 1,
      startedAt: now,
      endedAt: null,
      endReason: null,
    });
    const worker: CampaignWorkerRecord = {
      id: randomUUID(),
      campaignId,
      runId,
      role: 'agent_review',
      expectedRunMode: 'live',
      scheduleEvidence: { interrupt: false },
      phase: 'start',
      pid: 2200,
      processStartTicks: '2200',
      startedAt: now,
      endedAt: null,
      exitCode: null,
      exitSignal: null,
      terminatedBySupervisor: false,
    };
    store.registerCampaignWorker({
      campaignId,
      ownerId: 'live-budget-owner',
      fencingToken: 1,
      worker,
    });
    return { campaignId, runId, configurationHash, workerId: worker.id };
  }

  function addTirionOperation(
    runId: string,
    configurationHash: string,
    logicalKey: string,
    payload: Record<string, unknown>
  ) {
    store!.beginExternalOperation({
      id: randomUUID(),
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      correlationId: runId,
      runId,
      logicalKey,
      serviceName: 'tirion',
      operationName: 'repair_candidate_generation',
      status: 'planned',
      attemptNumber: 1,
      executionMode: 'live',
      payload,
      evidenceReferences: [],
      sourceRevision: 'fixture',
      configurationHash,
    });
  }

  function createBudgetInterruption(
    campaignId: string,
    runId: string,
    workerId: string,
    now: string
  ): CampaignInterruptionRecord {
    const interruption: CampaignInterruptionRecord = {
      id: randomUUID(),
      campaignId,
      workerId,
      runId,
      interruptedOperation: 'scheduled_interruption',
      lastConfirmedCheckpointSeq: null,
      completedBefore: [],
      terminatedAt: now,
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
        priorOwnerId: 'live-budget-owner',
        priorFencingToken: 1,
      },
    };
    store!.createCampaignInterruption({
      campaignId,
      ownerId: 'live-budget-owner',
      fencingToken: 1,
      interruption,
    });
    return interruption;
  }

  function finishBudgetWorker(campaignId: string, workerId: string, now: string): void {
    store!.finishCampaignWorker({
      campaignId,
      ownerId: 'live-budget-owner',
      fencingToken: 1,
      workerId,
      endedAt: now,
      exitCode: null,
      exitSignal: 'SIGKILL',
      terminatedBySupervisor: true,
    });
  }

  function addCompletedRecoveryReceipt(input: {
    runId: string;
    terminatedAt: string;
    resumedAt: string;
  }): string {
    const receiptId = randomUUID();
    store!.createRecoveryReceipt({
      id: receiptId,
      runId: input.runId,
      workflowKind: 'repair',
      previousOwnerId: 'live-budget-owner',
      previousFencingToken: 1,
      previousLeaseExpiresAt: input.terminatedAt,
      newOwnerId: 'replacement-worker',
      newFencingToken: 2,
      resumedFromCheckpointId: null,
      completedStepsSkipped: [],
      stepsExecutedAfterResume: [],
      resumedAt: input.resumedAt,
      completedAt: input.resumedAt,
      outcome: 'completed',
    });
    return receiptId;
  }

  function addCompletedRecoveryReplacement(input: {
    campaignId: string;
    runId: string;
    originalWorkerId: string;
    terminatedAt: string;
    replacementStartedAt: string;
    resumedAt: string;
  }): string {
    const originalWorker = store!
      .listCampaignEvidence(input.campaignId)!
      .workers.find((worker) => worker.id === input.originalWorkerId)!;
    const replacementWorker: CampaignWorkerRecord = {
      ...originalWorker,
      id: randomUUID(),
      phase: 'resume',
      pid: 2201,
      processStartTicks: '2201',
      startedAt: input.replacementStartedAt,
      endedAt: null,
      exitCode: null,
      exitSignal: null,
      terminatedBySupervisor: false,
    };
    store!.registerCampaignWorker({
      campaignId: input.campaignId,
      ownerId: 'live-budget-owner',
      fencingToken: 1,
      worker: replacementWorker,
    });
    store!.finishCampaignWorker({
      campaignId: input.campaignId,
      ownerId: 'live-budget-owner',
      fencingToken: 1,
      workerId: replacementWorker.id,
      endedAt: input.resumedAt,
      exitCode: 0,
      exitSignal: null,
      terminatedBySupervisor: false,
    });
    return addCompletedRecoveryReceipt(input);
  }

  function expectInterruptionVerified(campaignId: string, interruptionId: string) {
    artifactsRoot = mkdtempSync(join(tmpdir(), 'afterlife-supervisor-recovery-'));
    const verification = verifyCampaign(store!, artifactsRoot, campaignId);
    expect(
      verification.findings.filter((finding) => finding.endsWith(`:${interruptionId}`))
    ).toEqual([]);
    return verification;
  }

  it('counts live Tirion model steps toward the campaign limit without agent invocations', () => {
    const { campaignId, runId, configurationHash } = setupLiveCampaign();
    addTirionOperation(runId, configurationHash, 'tirion:regression', { model_steps: 2 });
    addTirionOperation(runId, configurationHash, 'tirion:candidate', {
      tirionResult: { modelRequests: 1 },
    });

    expect(store!.listAgentInvocations(runId)).toHaveLength(0);
    expect(modelRequestsUsed(store!, campaignId)).toBe(3);
  });

  it('charges one request for a live Tirion operation without recorded model steps', () => {
    const { campaignId, runId, configurationHash } = setupLiveCampaign();
    addTirionOperation(runId, configurationHash, 'tirion:unreported-count', {});

    expect(modelRequestsUsed(store!, campaignId)).toBe(1);
  });

  it('blocks a live run and records why when its exhausted budget prevents recovery', async () => {
    const { campaignId, runId, configurationHash, workerId } = setupLiveCampaign();
    addTirionOperation(runId, configurationHash, 'tirion:budget-exhausted', { model_steps: 3 });
    const now = new Date().toISOString();
    const interruption = createBudgetInterruption(campaignId, runId, workerId, now);
    finishBudgetWorker(campaignId, workerId, now);

    const controller = new AbortController();
    const saveRunEvent = store!.saveRunEvent.bind(store!);
    const saveRunEventSpy = vi.spyOn(store!, 'saveRunEvent').mockImplementation((event) => {
      const saved = saveRunEvent(event);
      if (event.eventType === 'campaign.model_request_budget_exhausted') controller.abort();
      return saved;
    });
    try {
      await resumeSupervisedCampaign({
        store: store!,
        repoRoot: '/repo',
        workspaceRoot: '/workspace',
        dbPath: ':memory:',
        artifactsRoot: '/artifacts',
        campaignId,
        signal: controller.signal,
      });
    } finally {
      saveRunEventSpy.mockRestore();
    }

    expect(store!.getRun(runId)?.status).toBe('blocked');
    expect(store!.listRunEvents(runId)).toContainEqual(
      expect.objectContaining({
        eventType: 'campaign.model_request_budget_exhausted',
        payload: expect.objectContaining({ reason: 'model_request_budget_exhausted' }),
      })
    );
    expect(store!.listCampaignEvidence(campaignId)?.interruptions).toContainEqual(
      expect.objectContaining({
        id: interruption.id,
        outcome: 'abandoned',
        evidence: expect.objectContaining({
          reason: 'scheduled_interruption',
          abandonReason: 'model_request_budget_exhausted',
        }),
      })
    );
    expect(
      store!
        .listCampaignEvidence(campaignId)!
        .interruptions.filter((entry) => entry.evidence.reason === 'scheduled_interruption')
    ).toHaveLength(1);
    expect(store!.listRecoveryReceipts(runId)).toHaveLength(0);
    artifactsRoot = mkdtempSync(join(tmpdir(), 'afterlife-supervisor-budget-'));
    expect(verifyCampaign(store!, artifactsRoot, campaignId).findings).not.toContain(
      `run_not_terminal_or_flagged:${runId}`
    );
  });

  it('completes an event-first budget block when takeover finds the run status unchanged', async () => {
    const { campaignId, runId, configurationHash, workerId } = setupLiveCampaign();
    addTirionOperation(runId, configurationHash, 'tirion:budget-exhausted', { model_steps: 3 });
    const now = new Date().toISOString();
    const interruption = createBudgetInterruption(campaignId, runId, workerId, now);
    finishBudgetWorker(campaignId, workerId, now);
    store!.saveRunEvent({
      id: randomUUID(),
      schemaVersion: 1,
      createdAt: now,
      correlationId: runId,
      runId,
      sequenceNumber: 0,
      eventType: 'campaign.model_request_budget_exhausted',
      payload: {
        reason: 'model_request_budget_exhausted',
        maxModelRequests: 3,
        modelRequestsUsed: 3,
      },
      sourceRevision: 'fixture',
      configurationHash,
      executionMode: 'live',
      attemptNumber: 1,
      evidenceReferences: [],
    });
    expect(store!.getRun(runId)?.status).toBe('running');
    const campaign = store!.getSupervisedCampaign(campaignId)!;

    const reconciled = await reconcileOnResume(
      {
        store: store!,
        repoRoot: '/repo',
        workspaceRoot: '/workspace',
        dbPath: ':memory:',
        artifactsRoot: '/artifacts',
      },
      {
        campaign,
        ownerId: campaign.supervisorOwnerId,
        fencingToken: campaign.supervisorFencingToken,
        config: campaignConfigSchema.parse(campaign.configJson),
      }
    );

    expect(reconciled).toBeNull();
    expect(store!.getRun(runId)?.status).toBe('blocked');
    expect(store!.listRunEvents(runId)).toContainEqual(
      expect.objectContaining({
        eventType: 'campaign.model_request_budget_exhausted',
        payload: expect.objectContaining({ reason: 'model_request_budget_exhausted' }),
      })
    );
    expect(
      store!
        .listRunEvents(runId)
        .filter((event) => event.eventType === 'campaign.model_request_budget_exhausted')
    ).toHaveLength(1);
    const campaignInterruptions = store!.listCampaignEvidence(campaignId)!.interruptions;
    expect(campaignInterruptions).toContainEqual(
      expect.objectContaining({
        id: interruption.id,
        outcome: 'abandoned',
        evidence: expect.objectContaining({
          reason: 'scheduled_interruption',
          abandonReason: 'model_request_budget_exhausted',
          recoveryNotStarted: true,
        }),
      })
    );
    expect(
      campaignInterruptions.filter((entry) => entry.evidence.reason === 'scheduled_interruption')
    ).toHaveLength(1);
  });

  it('links a repair recovery receipt for a blocked run during takeover', async () => {
    const { campaignId, runId, configurationHash, workerId } = setupLiveCampaign();
    addTirionOperation(runId, configurationHash, 'tirion:budget-exhausted', { model_steps: 3 });
    const originalStartedAt = store!
      .listCampaignEvidence(campaignId)!
      .workers.find((worker) => worker.id === workerId)!.startedAt;
    const now = new Date(Date.parse(originalStartedAt) + 1000).toISOString();
    const interruption = createBudgetInterruption(campaignId, runId, workerId, now);
    expect(interruption.restartAt).toBeNull();
    finishBudgetWorker(campaignId, workerId, now);
    store!.updateRunStatus(runId, 'blocked');
    const replacementStartedAt = new Date(Date.parse(now) + 1000).toISOString();
    const resumedAt = new Date(Date.parse(now) + 2000).toISOString();
    const receiptId = addCompletedRecoveryReplacement({
      campaignId,
      runId,
      originalWorkerId: workerId,
      terminatedAt: now,
      replacementStartedAt,
      resumedAt,
    });
    const campaign = store!.getSupervisedCampaign(campaignId)!;

    await reconcileOnResume(
      {
        store: store!,
        repoRoot: '/repo',
        workspaceRoot: '/workspace',
        dbPath: ':memory:',
        artifactsRoot: '/artifacts',
      },
      {
        campaign,
        ownerId: campaign.supervisorOwnerId,
        fencingToken: campaign.supervisorFencingToken,
        config: campaignConfigSchema.parse(campaign.configJson),
      }
    );

    const recovered = store!
      .listCampaignEvidence(campaignId)!
      .interruptions.find((entry) => entry.id === interruption.id);
    expect(recovered).toMatchObject({
      outcome: 'recovered',
      recoveryReceiptId: receiptId,
      restartAt: replacementStartedAt,
      evidence: { restartAtSource: 'replacement_worker' },
    });
    expect(recovered?.evidence).not.toHaveProperty('recoveryNotStarted');
    expect(store!.listRecoveryReceipts(runId)).toContainEqual(
      expect.objectContaining({ id: receiptId, outcome: 'completed' })
    );
    expect(expectInterruptionVerified(campaignId, interruption.id).notes).toEqual([]);
  });

  it('records a valid restart time for a completed run recovered during takeover', async () => {
    const { campaignId, runId, workerId } = setupLiveCampaign();
    const originalStartedAt = store!
      .listCampaignEvidence(campaignId)!
      .workers.find((worker) => worker.id === workerId)!.startedAt;
    const now = new Date(Date.parse(originalStartedAt) + 1000).toISOString();
    const interruption = createBudgetInterruption(campaignId, runId, workerId, now);
    expect(interruption.restartAt).toBeNull();
    finishBudgetWorker(campaignId, workerId, now);
    store!.updateRunStatus(runId, 'completed');
    const replacementStartedAt = new Date(Date.parse(now) + 1000).toISOString();
    const resumedAt = new Date(Date.parse(now) + 2000).toISOString();
    const receiptId = addCompletedRecoveryReplacement({
      campaignId,
      runId,
      originalWorkerId: workerId,
      terminatedAt: now,
      replacementStartedAt,
      resumedAt,
    });
    const campaign = store!.getSupervisedCampaign(campaignId)!;

    await reconcileOnResume(
      {
        store: store!,
        repoRoot: '/repo',
        workspaceRoot: '/workspace',
        dbPath: ':memory:',
        artifactsRoot: '/artifacts',
      },
      {
        campaign,
        ownerId: campaign.supervisorOwnerId,
        fencingToken: campaign.supervisorFencingToken,
        config: campaignConfigSchema.parse(campaign.configJson),
      }
    );

    const recovered = store!
      .listCampaignEvidence(campaignId)!
      .interruptions.find((entry) => entry.id === interruption.id);
    expect(recovered).toMatchObject({
      outcome: 'recovered',
      recoveryReceiptId: receiptId,
      restartAt: replacementStartedAt,
      evidence: { restartAtSource: 'replacement_worker' },
    });
    expect(expectInterruptionVerified(campaignId, interruption.id).notes).toEqual([]);
  });

  it('notes when a recovered interruption uses the receipt resume time', async () => {
    const { campaignId, runId, workerId } = setupLiveCampaign();
    const originalStartedAt = store!
      .listCampaignEvidence(campaignId)!
      .workers.find((worker) => worker.id === workerId)!.startedAt;
    const terminatedAt = new Date(Date.parse(originalStartedAt) + 1000).toISOString();
    const interruption = createBudgetInterruption(campaignId, runId, workerId, terminatedAt);
    expect(interruption.restartAt).toBeNull();
    finishBudgetWorker(campaignId, workerId, terminatedAt);
    store!.updateRunStatus(runId, 'completed');
    const resumedAt = new Date(Date.parse(terminatedAt) + 2000).toISOString();
    const receiptId = addCompletedRecoveryReceipt({
      runId,
      terminatedAt,
      resumedAt,
    });
    const campaign = store!.getSupervisedCampaign(campaignId)!;

    await reconcileOnResume(
      {
        store: store!,
        repoRoot: '/repo',
        workspaceRoot: '/workspace',
        dbPath: ':memory:',
        artifactsRoot: '/artifacts',
      },
      {
        campaign,
        ownerId: campaign.supervisorOwnerId,
        fencingToken: campaign.supervisorFencingToken,
        config: campaignConfigSchema.parse(campaign.configJson),
      }
    );

    const recovered = store!
      .listCampaignEvidence(campaignId)!
      .interruptions.find((entry) => entry.id === interruption.id);
    expect(recovered).toMatchObject({
      outcome: 'recovered',
      recoveryReceiptId: receiptId,
      restartAt: resumedAt,
      evidence: { restartAtSource: 'receipt_resumed_at' },
    });
    const verification = expectInterruptionVerified(campaignId, interruption.id);
    expect(verification.ok).toBe(true);
    expect(verification.notes).toContain(
      `restart time inferred from recovery receipt (replacement launch not registered): ${interruption.id}`
    );
  });

  it('does not treat a blocked run as recoverable during takeover', async () => {
    const { campaignId, runId } = setupLiveCampaign();
    store!.updateRunStatus(runId, 'blocked');
    const campaign = store!.getSupervisedCampaign(campaignId)!;

    const reconciled = await reconcileOnResume(
      {
        store: store!,
        repoRoot: '/repo',
        workspaceRoot: '/workspace',
        dbPath: ':memory:',
        artifactsRoot: '/artifacts',
        processControl: { readStartTicks: () => null, signal: () => false },
      },
      {
        campaign,
        ownerId: campaign.supervisorOwnerId,
        fencingToken: campaign.supervisorFencingToken,
        config: campaignConfigSchema.parse(campaign.configJson),
      }
    );

    expect(reconciled).toBeNull();
    expect(store!.listCampaignEvidence(campaignId)?.interruptions).toHaveLength(0);
    expect(store!.listRecoveryReceipts(runId)).toHaveLength(0);
    artifactsRoot = mkdtempSync(join(tmpdir(), 'afterlife-supervisor-budget-'));
    expect(verifyCampaign(store!, artifactsRoot, campaignId).findings).not.toContain(
      `run_not_terminal_or_flagged:${runId}`
    );
  });

  it('sets the live worker environment to the remaining valid Tirion budget', () => {
    const { campaignId, runId, configurationHash } = setupLiveCampaign();
    addTirionOperation(runId, configurationHash, 'tirion:prior-work', { model_steps: 2 });
    const tirionMaxModelRequests = tirionMaxModelRequestsForWorker(
      '8',
      3,
      modelRequestsUsed(store!, campaignId)
    );
    const environment = makeChildEnvironment(
      {
        store: store!,
        repoRoot: '/repo',
        workspaceRoot: '/workspace',
        dbPath: ':memory:',
        artifactsRoot: '/artifacts',
      },
      'live',
      tirionMaxModelRequests ?? undefined
    );

    expect(environment.AFTERLIFE_TIRION_MAX_MODEL_REQUESTS).toBe('1');
    expect(parseTirionMaxModelRequests(environment.AFTERLIFE_TIRION_MAX_MODEL_REQUESTS)).toBe(1);
    expect(tirionMaxModelRequestsForWorker(undefined, 12, 0)).toBe(8);
    expect(tirionMaxModelRequestsForWorker('2', 12, 0)).toBe(2);
    expect(tirionMaxModelRequestsForWorker('32', 3, 3)).toBeNull();
  });
});
