import { createHash, randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { resolve } from 'node:path';
import { trustedChildPath, type RecoveryWorkflowKind, type Run } from '@afterlife/domain';
import { parseTirionMaxModelRequests } from '@afterlife/integrations';
import {
  AfterlifeStore,
  type CampaignCommandRecord,
  type CampaignInterruptionRecord,
  type CampaignWorkerRecord,
  type SupervisedCampaignRecord,
  type SupervisedCampaignRole,
} from '@afterlife/storage';
import { completedStepsAtResume } from '@afterlife/worker';
import {
  campaignConfigSchema,
  calculateRecoveryWork,
  expectedRunModeForRole,
  mulberry32,
  scheduleInterruption,
  type CampaignConfig,
} from './config.js';
import { canSignalRegisteredWorker, readProcessStartTicks } from './process.js';

const TERMINAL_RUN_STATUSES = new Set(['completed', 'failed', 'cancelled', 'blocked']);
const CHILD_OUTPUT_LIMIT = 20_000;
const RUN_CREATION_TIMEOUT_MS = 15_000;

interface ProcessCloseResult {
  readonly exitCode: number | null;
  readonly exitSignal: NodeJS.Signals | null;
}

interface ActiveWorker {
  readonly runId: string;
  readonly role: SupervisedCampaignRole;
  readonly phase: 'start' | 'resume' | 'awaiting_lease';
  readonly child: ChildProcess | null;
  readonly adopted: boolean;
  readonly startedAt: string;
  readonly closeResult: ProcessCloseResult | null;
  readonly output: string;
  readonly worker: CampaignWorkerRecord;
  readonly scheduleEvidence: Record<string, unknown> | null;
  readonly interruptAt: number | null;
  readonly interruption: CampaignInterruptionRecord | null;
  readonly previousFencingToken: number | null;
  readonly restartAt: string | null;
  readonly recoveryDeadline: number | null;
  readonly leaseExpiresAt: number | null;
  readonly terminationKind: 'stop' | 'timeout' | null;
  readonly terminationDeadline: number | null;
  readonly terminationInterruption: CampaignInterruptionRecord | null;
  readonly signalAccepted: boolean;
}

export interface CampaignRuntimeOptions {
  readonly store: AfterlifeStore;
  readonly repoRoot: string;
  readonly workspaceRoot: string;
  readonly dbPath: string;
  readonly artifactsRoot: string;
  readonly signal?: AbortSignal;
  readonly onCampaignCreated?: (campaignId: string) => void;
  readonly processControl?: CampaignProcessControl;
}

export interface CampaignProcessControl {
  readonly readStartTicks: (pid: number) => string | null;
  readonly signal: (pid: number, signal: NodeJS.Signals) => boolean;
}

export interface KillAllAgentsRecovery {
  readonly worker: CampaignWorkerRecord;
  readonly interruption: CampaignInterruptionRecord;
}

const systemProcessControl: CampaignProcessControl = {
  readStartTicks: readProcessStartTicks,
  signal(pid, signal) {
    try {
      process.kill(pid, signal);
      return true;
    } catch {
      return false;
    }
  },
};

interface CampaignOwner {
  readonly campaign: SupervisedCampaignRecord;
  readonly ownerId: string;
  readonly fencingToken: number;
  readonly config: CampaignConfig;
}

function campaignDigest(config: Record<string, unknown>): string {
  return createHash('sha256').update(JSON.stringify(config)).digest('hex');
}

function workerWorkflowKind(role: SupervisedCampaignRole): RecoveryWorkflowKind {
  if (role === 'experiment_campaign') return 'experiment_campaign';
  if (role === 'repair') return 'repair';
  return 'agent_review';
}

function isTerminalRun(run: Run | null): boolean {
  return run !== null && TERMINAL_RUN_STATUSES.has(run.status);
}

export function listSignalableCampaignWorkers(
  store: AfterlifeStore,
  campaignId: string,
  readStartTicks: (pid: number) => string | null = readProcessStartTicks
): CampaignWorkerRecord[] {
  const evidence = store.listCampaignEvidence(campaignId);
  if (evidence === null) return [];
  return evidence.workers.filter((worker) => {
    if (worker.endedAt !== null) return false;
    const run = store.getRun(worker.runId);
    return (
      run !== null &&
      !isTerminalRun(run) &&
      canSignalRegisteredWorker({
        worker,
        campaignId,
        pid: worker.pid,
        registeredStartTicks: worker.processStartTicks,
        currentStartTicks: readStartTicks(worker.pid),
        runStatus: run.status,
      })
    );
  });
}

export function makeChildEnvironment(
  options: CampaignRuntimeOptions,
  mode: CampaignConfig['mode'],
  tirionMaxModelRequests?: number
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { PATH: trustedChildPath() };
  for (const name of ['HOME', 'LANG'] as const) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  for (const [name, value] of Object.entries(process.env)) {
    if (name.startsWith('AFTERLIFE_') && value !== undefined) env[name] = value;
  }
  env.AFTERLIFE_DB_PATH = options.dbPath;
  env.AFTERLIFE_ARTIFACTS_DIR = options.artifactsRoot;
  if (tirionMaxModelRequests !== undefined) {
    env.AFTERLIFE_TIRION_MAX_MODEL_REQUESTS = String(tirionMaxModelRequests);
  }
  if (mode === 'live' && process.env.GOOGLE_API_KEY !== undefined) {
    env.GOOGLE_API_KEY = process.env.GOOGLE_API_KEY;
  }
  return env;
}

function commandForRole(input: {
  readonly role: SupervisedCampaignRole;
  readonly runId: string;
  readonly expectedRunMode: CampaignConfig['mode'];
  readonly phase: 'start' | 'resume';
  readonly sourceRunId: string | null;
}): string[] {
  if (input.phase === 'resume') return ['resume', input.runId, '--json'];
  if (input.role === 'agent_review') {
    return ['run', '--mode', input.expectedRunMode, '--run-id', input.runId, '--json'];
  }
  if (input.role === 'experiment_campaign') {
    return [
      'experiment',
      'checkout',
      '--variant',
      'seeded_teaching',
      '--run-id',
      input.runId,
      '--json',
    ];
  }
  if (input.sourceRunId === null) {
    throw new Error('A completed experiment_campaign run is required before repair can start.');
  }
  return [
    'repair',
    'start',
    input.sourceRunId,
    '--mode',
    input.expectedRunMode,
    '--run-id',
    input.runId,
    '--json',
  ];
}

function findRepairSourceRun(store: AfterlifeStore, campaignId: string): string | null {
  const evidence = store.listCampaignEvidence(campaignId);
  if (evidence === null) return null;
  const candidates = evidence.workers
    .map((worker) => store.getRun(worker.runId))
    .filter(
      (run): run is Run =>
        run !== null &&
        run.status === 'completed' &&
        run.metadata.workflowType === 'checkout-experiment'
    )
    .sort((left, right) =>
      right.createdAt < left.createdAt ? -1 : right.createdAt > left.createdAt ? 1 : 0
    );
  return candidates[0]?.id ?? null;
}

function scheduledInterruptionCount(store: AfterlifeStore, campaignId: string): number {
  const evidence = store.listCampaignEvidence(campaignId);
  return (
    evidence?.interruptions.filter(
      (interruption) => interruption.evidence.reason === 'scheduled_interruption'
    ).length ?? 0
  );
}

function latestScheduledInterruptionAt(store: AfterlifeStore, campaignId: string): number {
  const evidence = store.listCampaignEvidence(campaignId);
  const values = evidence?.interruptions
    .filter((interruption) => interruption.evidence.reason === 'scheduled_interruption')
    .map((interruption) => Date.parse(interruption.terminatedAt));
  return values === undefined || values.length === 0 ? 0 : Math.max(...values);
}

function reconcileStartSchedule(
  store: AfterlifeStore,
  owner: CampaignOwner,
  workers: readonly CampaignWorkerRecord[],
  interruptions: readonly CampaignInterruptionRecord[],
  activeWorker: CampaignWorkerRecord | null
): { readonly evidence: Record<string, unknown>; readonly interruptAt: number | null } | null {
  const starts = [...workers]
    .filter((worker) => worker.phase === 'start')
    .sort((left, right) =>
      left.startedAt < right.startedAt
        ? -1
        : left.startedAt > right.startedAt
          ? 1
          : left.id < right.id
            ? -1
            : left.id > right.id
              ? 1
              : 0
    );
  const random = mulberry32(owner.config.seed);
  let scheduledCount = 0;
  let lastScheduledAt = 0;
  let activeEvidence = activeWorker?.scheduleEvidence ?? {};
  for (const [decisionIndex, worker] of starts.entries()) {
    const persisted = typeof worker.scheduleEvidence.interrupt === 'boolean';
    let evidence = worker.scheduleEvidence;
    if (persisted) {
      random();
      random();
    } else {
      const allowed =
        scheduledCount < owner.config.maxInterruptions &&
        Date.parse(worker.startedAt) - lastScheduledAt >= owner.config.minInterruptionIntervalMs;
      const decision = scheduleInterruption(random, {
        allowed,
        probability: owner.config.interruptProbability,
        delayRangeMs: owner.config.interruptDelayRangeMs,
      });
      const delayMs = decision.delayMs;
      evidence = {
        seed: owner.config.seed,
        decisionIndex,
        allowed,
        interrupt: decision.interrupt,
        randomValue: decision.randomValue,
        delayMs,
        interruptAt:
          decision.interrupt && delayMs !== null ? Date.parse(worker.startedAt) + delayMs : null,
      };
      store.assertSupervisedCampaignOwnership(owner.campaign.id, owner.ownerId, owner.fencingToken);
      store.updateCampaignWorkerScheduleEvidence({
        campaignId: owner.campaign.id,
        ownerId: owner.ownerId,
        fencingToken: owner.fencingToken,
        workerId: worker.id,
        scheduleEvidence: evidence,
      });
    }
    if (worker.id === activeWorker?.id) activeEvidence = evidence;
    const interruption = interruptions.find(
      (entry) => entry.workerId === worker.id && entry.evidence.reason === 'scheduled_interruption'
    );
    if (interruption !== undefined) {
      scheduledCount += 1;
      lastScheduledAt = Date.parse(interruption.terminatedAt);
    }
  }
  if (activeWorker?.phase !== 'start') return null;
  if (typeof activeEvidence.interruptAt === 'number') {
    return { evidence: activeEvidence, interruptAt: activeEvidence.interruptAt };
  }
  const fallbackInterruptAt =
    activeEvidence.interrupt === true && typeof activeEvidence.delayMs === 'number'
      ? Date.parse(activeWorker.startedAt) + activeEvidence.delayMs
      : null;
  return {
    evidence: activeEvidence,
    interruptAt: Number.isFinite(fallbackInterruptAt) ? fallbackInterruptAt : null,
  };
}

function priorFencingTokenFrom(evidence: Record<string, unknown>): number | null {
  const token = evidence.priorFencingToken ?? evidence.previousFencingToken;
  return typeof token === 'number' ? token : null;
}

function buildInterruption(
  owner: CampaignOwner,
  worker: CampaignWorkerRecord,
  run: Run,
  reason: string,
  evidence: Record<string, unknown>,
  store: AfterlifeStore
): CampaignInterruptionRecord {
  const workflowKind = workerWorkflowKind(worker.role);
  const progress = completedStepsAtResume(store, run, workflowKind);
  const checkpoint = store.getLatestCheckpoint(run.id);
  const interruptedOperation =
    workflowKind === 'repair'
      ? (progress.steps.at(-1) ?? checkpoint?.nodeId ?? reason)
      : (checkpoint?.nodeId ?? progress.steps.at(-1) ?? reason);
  return {
    id: randomUUID(),
    campaignId: owner.campaign.id,
    workerId: worker.id,
    runId: worker.runId,
    interruptedOperation,
    lastConfirmedCheckpointSeq: checkpoint?.sequenceNumber ?? null,
    completedBefore: progress.steps,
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
      reason,
      expectedRunMode: worker.expectedRunMode,
      priorOwnerId: store.getWorkerLease(worker.runId)?.ownerId ?? null,
      priorFencingToken: store.getWorkerLease(worker.runId)?.fencingToken ?? null,
      ...evidence,
    },
  };
}

export function recordSupervisorLeaseRevocation(input: {
  readonly store: AfterlifeStore;
  readonly campaignId: string;
  readonly ownerId: string;
  readonly fencingToken: number;
  readonly runId: string;
  readonly interruption: CampaignInterruptionRecord;
}): {
  readonly interruption: CampaignInterruptionRecord;
  readonly leaseRevokedBySupervisor: boolean;
} {
  const priorOwnerId = input.interruption.evidence.priorOwnerId;
  const priorFencingToken = priorFencingTokenFrom(input.interruption.evidence);
  let leaseRevokedBySupervisor = false;
  if (typeof priorOwnerId === 'string' && priorFencingToken !== null) {
    try {
      input.store.revokeWorkerLeaseForDeadOwner({
        runId: input.runId,
        expectedOwnerId: priorOwnerId,
        expectedFencingToken: priorFencingToken,
        reason:
          typeof input.interruption.evidence.reason === 'string'
            ? input.interruption.evidence.reason
            : 'supervisor_sigkill',
      });
      leaseRevokedBySupervisor = true;
    } catch {
      leaseRevokedBySupervisor = false;
    }
  }
  return {
    interruption: input.store.updateCampaignInterruptionEvidence({
      campaignId: input.campaignId,
      ownerId: input.ownerId,
      fencingToken: input.fencingToken,
      interruptionId: input.interruption.id,
      evidence: { leaseRevokedBySupervisor },
    }),
    leaseRevokedBySupervisor,
  };
}

function signalRegisteredWorker(
  store: AfterlifeStore,
  owner: CampaignOwner,
  workerId: string,
  signal: NodeJS.Signals,
  processControl: CampaignProcessControl = systemProcessControl
): boolean {
  store.assertSupervisedCampaignOwnership(owner.campaign.id, owner.ownerId, owner.fencingToken);
  const bundle = store.listCampaignEvidence(owner.campaign.id);
  const worker = bundle?.workers.find((entry) => entry.id === workerId);
  const run = worker === undefined ? null : store.getRun(worker.runId);
  if (
    !canSignalRegisteredWorker({
      worker,
      campaignId: owner.campaign.id,
      pid: worker?.pid ?? -1,
      registeredStartTicks: worker?.processStartTicks ?? '',
      currentStartTicks: worker === undefined ? null : processControl.readStartTicks(worker.pid),
      runStatus: run?.status ?? null,
    })
  ) {
    return false;
  }
  return processControl.signal(worker!.pid, signal);
}

function updateActive(active: ActiveWorker, updates: Partial<ActiveWorker>): ActiveWorker {
  return { ...active, ...updates };
}

export function applyKillAllAgentsCommand(input: {
  readonly store: AfterlifeStore;
  readonly campaignId: string;
  readonly ownerId: string;
  readonly fencingToken: number;
  readonly command: CampaignCommandRecord;
  readonly processControl?: CampaignProcessControl;
}): {
  readonly affectedWorkers: readonly {
    readonly workerId: string;
    readonly role: SupervisedCampaignRole;
    readonly pid: number;
    readonly runId: string;
    readonly accepted: boolean;
  }[];
  readonly recoveries: readonly KillAllAgentsRecovery[];
  readonly status: 'applied' | 'rejected';
} {
  if (input.command.command !== 'kill_all_agents' || input.command.status !== 'pending') {
    throw new Error('A pending kill_all_agents command is required.');
  }
  const campaign = input.store.getSupervisedCampaign(input.campaignId);
  if (campaign === null) throw new Error('Supervised campaign was not found.');
  const owner: CampaignOwner = {
    campaign,
    ownerId: input.ownerId,
    fencingToken: input.fencingToken,
    config: campaignConfigSchema.parse(campaign.configJson),
  };
  const processControl = input.processControl ?? systemProcessControl;
  const evidence = input.store.listCampaignEvidence(input.campaignId);
  if (evidence === null) throw new Error('Supervised campaign evidence was not found.');
  if (evidence.interruptions.some((entry) => entry.outcome === 'pending')) {
    input.store.applyCampaignCommand({
      campaignId: input.campaignId,
      ownerId: input.ownerId,
      fencingToken: input.fencingToken,
      commandId: input.command.id,
      status: 'rejected',
      resultJson: { reason: 'recovery_in_progress', affectedWorkers: [] },
    });
    return { affectedWorkers: [], recoveries: [], status: 'rejected' };
  }

  const activeWorkers = listSignalableCampaignWorkers(
    input.store,
    input.campaignId,
    processControl.readStartTicks
  );
  const expectedWorkerIds = input.command.expectedWorkerIds;
  const expectedWorkerIdSet = new Set(expectedWorkerIds ?? []);
  const activeWorkerIdSet = new Set(activeWorkers.map((worker) => worker.id));
  if (
    expectedWorkerIds === undefined ||
    expectedWorkerIdSet.size !== expectedWorkerIds.length ||
    expectedWorkerIdSet.size !== activeWorkerIdSet.size ||
    [...expectedWorkerIdSet].some((workerId) => !activeWorkerIdSet.has(workerId))
  ) {
    input.store.applyCampaignCommand({
      campaignId: input.campaignId,
      ownerId: input.ownerId,
      fencingToken: input.fencingToken,
      commandId: input.command.id,
      status: 'rejected',
      resultJson: { reason: 'stale_confirmation', affectedWorkers: [] },
    });
    return { affectedWorkers: [], recoveries: [], status: 'rejected' };
  }

  const affectedWorkers: {
    workerId: string;
    role: SupervisedCampaignRole;
    pid: number;
    runId: string;
    accepted: boolean;
  }[] = [];
  const recoveries: KillAllAgentsRecovery[] = [];
  for (const worker of activeWorkers) {
    const run = input.store.getRun(worker.runId);
    if (run === null) continue;
    const interruption = buildInterruption(
      owner,
      worker,
      run,
      'kill_all_agents',
      { signalAccepted: false, leaseRevokedBySupervisor: false },
      input.store
    );
    input.store.createCampaignInterruption({
      campaignId: input.campaignId,
      ownerId: input.ownerId,
      fencingToken: input.fencingToken,
      interruption,
    });
    const accepted = signalRegisteredWorker(
      input.store,
      owner,
      worker.id,
      'SIGKILL',
      processControl
    );
    const savedInterruption = input.store.updateCampaignInterruptionEvidence({
      campaignId: input.campaignId,
      ownerId: input.ownerId,
      fencingToken: input.fencingToken,
      interruptionId: interruption.id,
      evidence: { signalAccepted: accepted },
    });
    affectedWorkers.push({
      workerId: worker.id,
      role: worker.role,
      pid: worker.pid,
      runId: worker.runId,
      accepted,
    });
    if (accepted) {
      recoveries.push({ worker, interruption: savedInterruption });
    } else {
      completeInterruption(input.store, owner, savedInterruption, {
        outcome: 'abandoned',
        evidence: { signalAccepted: false },
      });
    }
  }
  input.store.applyCampaignCommand({
    campaignId: input.campaignId,
    ownerId: input.ownerId,
    fencingToken: input.fencingToken,
    commandId: input.command.id,
    status: 'applied',
    resultJson: { stopping: false, affectedWorkers },
  });
  return { affectedWorkers, recoveries, status: 'applied' };
}

function pendingKillRecovery(
  worker: CampaignWorkerRecord,
  interruption: CampaignInterruptionRecord
): ActiveWorker {
  return {
    runId: worker.runId,
    role: worker.role,
    phase: 'start',
    child: null,
    adopted: true,
    startedAt: worker.startedAt,
    closeResult: null,
    output: '',
    worker,
    scheduleEvidence: null,
    interruptAt: null,
    interruption,
    previousFencingToken: priorFencingTokenFrom(interruption.evidence),
    restartAt: null,
    recoveryDeadline: null,
    leaseExpiresAt: null,
    terminationKind: null,
    terminationDeadline: null,
    terminationInterruption: null,
    signalAccepted: true,
  };
}

function spawnWorkerProcess(
  options: CampaignRuntimeOptions,
  owner: CampaignOwner,
  role: SupervisedCampaignRole,
  runId: string,
  phase: 'start' | 'resume',
  sourceRunId: string | null,
  tirionMaxModelRequests?: number
): {
  readonly child: ChildProcess;
  readonly readCloseResult: () => ProcessCloseResult | null;
  readonly readOutput: () => string;
} {
  const expectedRunMode = expectedRunModeForRole(role, owner.config.mode);
  const args = commandForRole({ role, runId, expectedRunMode, phase, sourceRunId });
  const workspaceArgs =
    options.workspaceRoot === options.repoRoot ? [] : ['--workspace', options.workspaceRoot];
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      resolve(options.repoRoot, 'apps/cli/src/bin.ts'),
      ...args,
      ...workspaceArgs,
    ],
    {
      cwd: options.repoRoot,
      env: makeChildEnvironment(options, owner.config.mode, tirionMaxModelRequests),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  let output = '';
  let closeResult: ProcessCloseResult | null = null;
  const appendOutput = (chunk: Buffer): void => {
    output = `${output}${chunk.toString('utf8')}`.slice(-CHILD_OUTPUT_LIMIT);
  };
  child.stdout?.on('data', appendOutput);
  child.stderr?.on('data', appendOutput);
  child.once('close', (exitCode, exitSignal) => {
    closeResult = { exitCode, exitSignal };
  });
  child.once('error', () => {
    closeResult = { exitCode: 1, exitSignal: null };
  });
  return { child, readCloseResult: () => closeResult, readOutput: () => output };
}

async function registerSpawnedWorker(input: {
  readonly options: CampaignRuntimeOptions;
  readonly owner: CampaignOwner;
  readonly role: SupervisedCampaignRole;
  readonly runId: string;
  readonly phase: 'start' | 'resume';
  readonly sourceRunId: string | null;
  readonly random: () => number;
  readonly decisionIndex: number;
  readonly interruptionAllowed: boolean;
}): Promise<ActiveWorker | null> {
  const expectedRunMode = expectedRunModeForRole(input.role, input.owner.config.mode);
  const tirionMaxModelRequests =
    expectedRunMode === 'live'
      ? tirionMaxModelRequestsForWorker(
          process.env.AFTERLIFE_TIRION_MAX_MODEL_REQUESTS,
          input.owner.config.maxModelRequests,
          modelRequestsUsed(input.options.store, input.owner.campaign.id)
        )
      : undefined;
  if (expectedRunMode === 'live' && tirionMaxModelRequests === null) return null;
  const startedAt = new Date().toISOString();
  const spawned = spawnWorkerProcess(
    input.options,
    input.owner,
    input.role,
    input.runId,
    input.phase,
    input.sourceRunId,
    tirionMaxModelRequests ?? undefined
  );
  const pid = spawned.child.pid;
  if (pid === undefined) throw new Error('Supervisor child process did not receive a PID.');
  const waitStarted = Date.now();
  let run: Run | null = null;
  let processStartTicks: string | null = null;
  while (Date.now() - waitStarted < RUN_CREATION_TIMEOUT_MS) {
    input.options.store.assertSupervisedCampaignOwnership(
      input.owner.campaign.id,
      input.owner.ownerId,
      input.owner.fencingToken
    );
    run = input.options.store.getRun(input.runId);
    processStartTicks = readProcessStartTicks(pid);
    if (run !== null && processStartTicks !== null) break;
    if (spawned.readCloseResult() !== null && run === null) {
      throw new Error(
        `CLI worker exited before creating run ${input.runId}: ${spawned.readOutput()}`
      );
    }
    await delay(20);
  }
  if (run === null || processStartTicks === null) {
    throw new Error(`Timed out registering CLI worker for run ${input.runId}.`);
  }
  let worker: CampaignWorkerRecord = {
    id: randomUUID(),
    campaignId: input.owner.campaign.id,
    runId: input.runId,
    role: input.role,
    expectedRunMode: expectedRunModeForRole(input.role, input.owner.config.mode),
    scheduleEvidence: {},
    phase: input.phase,
    pid,
    processStartTicks,
    startedAt,
    endedAt: null,
    exitCode: null,
    exitSignal: null,
    terminatedBySupervisor: false,
  };
  worker = input.options.store.registerCampaignWorker({
    campaignId: input.owner.campaign.id,
    ownerId: input.owner.ownerId,
    fencingToken: input.owner.fencingToken,
    worker,
  });
  let scheduleEvidence: Record<string, unknown> | null = null;
  let interruptAt: number | null = null;
  if (input.phase === 'start') {
    const decision = scheduleInterruption(input.random, {
      allowed: input.interruptionAllowed,
      probability: input.owner.config.interruptProbability,
      delayRangeMs: input.owner.config.interruptDelayRangeMs,
    });
    scheduleEvidence = {
      seed: input.owner.config.seed,
      decisionIndex: input.decisionIndex,
      allowed: input.interruptionAllowed,
      interrupt: decision.interrupt,
      randomValue: decision.randomValue,
      delayMs: decision.delayMs,
      interruptAt:
        decision.interrupt && decision.delayMs !== null ? Date.now() + decision.delayMs : null,
    };
    worker = input.options.store.updateCampaignWorkerScheduleEvidence({
      campaignId: input.owner.campaign.id,
      ownerId: input.owner.ownerId,
      fencingToken: input.owner.fencingToken,
      workerId: worker.id,
      scheduleEvidence,
    });
    interruptAt =
      typeof scheduleEvidence.interruptAt === 'number' ? scheduleEvidence.interruptAt : null;
  }
  return {
    runId: input.runId,
    role: input.role,
    phase: input.phase,
    child: spawned.child,
    adopted: false,
    startedAt,
    closeResult: spawned.readCloseResult(),
    output: spawned.readOutput(),
    worker,
    scheduleEvidence,
    interruptAt,
    interruption: null,
    previousFencingToken: null,
    restartAt: null,
    recoveryDeadline: null,
    leaseExpiresAt: null,
    terminationKind: null,
    terminationDeadline: null,
    terminationInterruption: null,
    signalAccepted: false,
  };
}

function completeInterruption(
  store: AfterlifeStore,
  owner: CampaignOwner,
  interruption: CampaignInterruptionRecord,
  values: {
    readonly restartAt?: string | null;
    readonly recoveryConfirmedAt?: string | null;
    readonly recoveryMs?: number | null;
    readonly repeatedCompleted?: string[] | null;
    readonly resumedUnfinished?: string[] | null;
    readonly lostWork?: string[] | null;
    readonly outcome: Exclude<CampaignInterruptionRecord['outcome'], 'pending'>;
    readonly recoveryReceiptId?: string | null;
    readonly evidence?: Record<string, unknown>;
  }
): void {
  store.completeCampaignInterruption({
    campaignId: owner.campaign.id,
    ownerId: owner.ownerId,
    fencingToken: owner.fencingToken,
    interruptionId: interruption.id,
    restartAt: values.restartAt ?? null,
    recoveryConfirmedAt: values.recoveryConfirmedAt ?? null,
    recoveryMs: values.recoveryMs ?? null,
    repeatedCompleted: values.repeatedCompleted ?? null,
    resumedUnfinished: values.resumedUnfinished ?? null,
    lostWork: values.lostWork ?? null,
    outcome: values.outcome,
    recoveryReceiptId: values.recoveryReceiptId ?? null,
    evidence: { ...interruption.evidence, ...(values.evidence ?? {}) },
  });
}

function blockRunForModelRequestBudget(
  store: AfterlifeStore,
  owner: CampaignOwner,
  runId: string
): void {
  const currentRun = store.getRun(runId);
  if (currentRun === null) return;
  if (
    currentRun.status !== 'running' &&
    currentRun.status !== 'recovering' &&
    currentRun.status !== 'blocked'
  ) {
    return;
  }
  const eventType = 'campaign.model_request_budget_exhausted';
  if (!store.listRunEvents(runId).some((event) => event.eventType === eventType)) {
    store.saveRunEvent({
      id: randomUUID(),
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      correlationId: currentRun.correlationId,
      runId: currentRun.id,
      sequenceNumber: (store.listRunEvents(runId).at(-1)?.sequenceNumber ?? -1) + 1,
      eventType,
      payload: {
        reason: 'model_request_budget_exhausted',
        maxModelRequests: owner.config.maxModelRequests,
        modelRequestsUsed: modelRequestsUsed(store, owner.campaign.id),
      },
      sourceRevision: currentRun.sourceRevision,
      configurationHash: currentRun.configurationHash,
      executionMode: currentRun.executionMode,
      attemptNumber: currentRun.attemptNumber,
      evidenceReferences: [],
    });
  }
  if (currentRun.status === 'running' || currentRun.status === 'recovering') {
    store.updateRunStatus(runId, 'blocked');
  }
}

function isModelBudgetBlock(store: AfterlifeStore, owner: CampaignOwner, run: Run): boolean {
  const hasBudgetEvent = store
    .listRunEvents(run.id)
    .some((event) => event.eventType === 'campaign.model_request_budget_exhausted');
  if (!hasBudgetEvent) return false;
  if (run.status === 'running' || run.status === 'recovering') {
    blockRunForModelRequestBudget(store, owner, run.id);
    return true;
  }
  return run.status === 'blocked';
}

function recoveryAttemptsForRun(store: AfterlifeStore, campaignId: string, runId: string): number {
  return (
    store.listCampaignEvidence(campaignId)?.interruptions.filter((interruption) => {
      if (interruption.runId !== runId) return false;
      const reason = interruption.evidence.reason;
      return reason !== 'recovery_timeout' && reason !== 'stop' && reason !== 'signal';
    }).length ?? 0
  );
}

function scheduleRecoveryRetry(
  store: AfterlifeStore,
  owner: CampaignOwner,
  active: ActiveWorker,
  worker: CampaignWorkerRecord,
  run: Run,
  recoveryAttempt: number
): ActiveWorker {
  const interruption = buildInterruption(
    owner,
    worker,
    run,
    'recovery_retry',
    { recoveryAttempt },
    store
  );
  store.createCampaignInterruption({
    campaignId: owner.campaign.id,
    ownerId: owner.ownerId,
    fencingToken: owner.fencingToken,
    interruption,
  });
  const lease = store.getWorkerLease(active.runId);
  return updateActive(active, {
    worker,
    phase: 'awaiting_lease',
    child: null,
    adopted: false,
    closeResult: null,
    interruption,
    previousFencingToken: lease?.fencingToken ?? null,
    restartAt: null,
    recoveryDeadline: null,
    leaseExpiresAt: lease === null ? Date.now() : Date.parse(lease.expiresAt),
    signalAccepted: false,
  });
}

function recoveryReceiptFor(store: AfterlifeStore, runId: string, previousFencingToken: number) {
  return store
    .listRecoveryReceipts(runId)
    .find(
      (receipt) =>
        receipt.previousFencingToken === previousFencingToken &&
        receipt.newFencingToken > previousFencingToken
    );
}

function recoverCompletedWorker(input: {
  readonly store: AfterlifeStore;
  readonly owner: CampaignOwner;
  readonly interruption: CampaignInterruptionRecord;
  readonly previousFencingToken: number | null;
  readonly restartAt: string;
  readonly maxAttemptsReached: boolean;
}): void {
  if (input.previousFencingToken === null) {
    completeInterruption(input.store, input.owner, input.interruption, {
      restartAt: input.restartAt,
      outcome: input.maxAttemptsReached ? 'abandoned' : 'failed',
      evidence: { recoveryFailure: 'previous_worker_lease_missing' },
    });
    return;
  }
  const receipt = recoveryReceiptFor(
    input.store,
    input.interruption.runId,
    input.previousFencingToken
  );
  const run = input.store.getRun(input.interruption.runId);
  if (receipt === undefined) {
    completeInterruption(input.store, input.owner, input.interruption, {
      restartAt: input.restartAt,
      outcome: input.maxAttemptsReached ? 'abandoned' : 'failed',
      evidence: { recoveryFailure: 'matching_recovery_receipt_missing' },
    });
    return;
  }
  const work = calculateRecoveryWork({
    completedBefore: input.interruption.completedBefore,
    completedStepsSkipped: receipt.completedStepsSkipped,
    stepsExecutedAfterResume: receipt.stepsExecutedAfterResume,
  });
  const confirmedAt = receipt.resumedAt;
  const terminatedAtMs = Date.parse(input.interruption.terminatedAt);
  const resumedAtMs = Date.parse(receipt.resumedAt);
  const isWithinRecoveryWindow = (value: string): boolean => {
    const timestamp = Date.parse(value);
    return (
      Number.isFinite(terminatedAtMs) &&
      Number.isFinite(timestamp) &&
      Number.isFinite(resumedAtMs) &&
      timestamp >= terminatedAtMs &&
      timestamp <= resumedAtMs
    );
  };
  const replacementStartedAt = (
    input.store.listCampaignEvidence(input.owner.campaign.id)?.workers ?? []
  )
    .filter(
      (worker) =>
        worker.runId === input.interruption.runId &&
        worker.id !== input.interruption.workerId &&
        worker.phase === 'resume' &&
        isWithinRecoveryWindow(worker.startedAt)
    )
    .map((worker) => worker.startedAt)
    .sort((left, right) => Date.parse(left) - Date.parse(right))
    .at(-1);
  const restartAtChoice = isWithinRecoveryWindow(input.restartAt)
    ? { restartAt: input.restartAt, restartAtSource: 'interruption' as const }
    : replacementStartedAt !== undefined
      ? { restartAt: replacementStartedAt, restartAtSource: 'replacement_worker' as const }
      : { restartAt: receipt.resumedAt, restartAtSource: 'receipt_resumed_at' as const };
  const recovered =
    receipt.outcome === 'completed' &&
    (run?.status === 'completed' || run?.status === 'blocked') &&
    work.repeatedCompleted.length === 0 &&
    work.lostWork.length === 0;
  completeInterruption(input.store, input.owner, input.interruption, {
    restartAt: restartAtChoice.restartAt,
    recoveryConfirmedAt: confirmedAt,
    recoveryMs: Math.max(0, Date.parse(confirmedAt) - Date.parse(input.interruption.terminatedAt)),
    repeatedCompleted: work.repeatedCompleted,
    resumedUnfinished: work.resumedUnfinished,
    lostWork: work.lostWork,
    outcome: recovered ? 'recovered' : input.maxAttemptsReached ? 'abandoned' : 'failed',
    recoveryReceiptId: receipt.id,
    evidence: {
      previousFencingToken: input.previousFencingToken,
      newFencingToken: receipt.newFencingToken,
      recoveryOutcome: receipt.outcome,
      restartAtSource: restartAtChoice.restartAtSource,
    },
  });
}

function findCompletedSourceRun(store: AfterlifeStore, campaignId: string): string | null {
  return findRepairSourceRun(store, campaignId);
}

function chooseRole(
  store: AfterlifeStore,
  campaign: SupervisedCampaignRecord,
  config: CampaignConfig,
  nextRoleIndex: number
): { readonly role: SupervisedCampaignRole | null; readonly nextRoleIndex: number } {
  for (let offset = 0; offset < config.roles.length; offset += 1) {
    const index = (nextRoleIndex + offset) % config.roles.length;
    const role = config.roles[index];
    if (role === undefined) continue;
    if (role === 'repair' && findCompletedSourceRun(store, campaign.id) === null) continue;
    return { role, nextRoleIndex: (index + 1) % config.roles.length };
  }
  return { role: null, nextRoleIndex };
}

function tirionModelRequestsUsed(payload: Record<string, unknown>): number {
  const tirionResult = payload.tirionResult;
  const tirionResultRecord =
    tirionResult !== null && typeof tirionResult === 'object' && !Array.isArray(tirionResult)
      ? (tirionResult as Record<string, unknown>)
      : undefined;
  const modelSteps =
    payload.model_steps ?? tirionResultRecord?.model_steps ?? tirionResultRecord?.modelRequests;
  if (Array.isArray(modelSteps)) return modelSteps.length;
  return typeof modelSteps === 'number' && Number.isInteger(modelSteps) && modelSteps >= 0
    ? modelSteps
    : 1;
}

export function modelRequestsUsed(store: AfterlifeStore, campaignId: string): number {
  const bundle = store.listCampaignEvidence(campaignId);
  const runIds = new Set(
    (bundle?.workers ?? [])
      .filter((worker) => worker.expectedRunMode === 'live')
      .map((worker) => worker.runId)
  );
  return [...runIds].reduce(
    (total, runId) =>
      total +
      store.listAgentInvocations(runId).filter((invocation) => invocation.executionMode === 'live')
        .length +
      store
        .listExternalOperations(runId)
        .filter(
          (operation) => operation.serviceName === 'tirion' && operation.executionMode === 'live'
        )
        .reduce((operationTotal, operation) => {
          return operationTotal + tirionModelRequestsUsed(operation.payload);
        }, 0),
    0
  );
}

function startAllowed(
  store: AfterlifeStore,
  owner: CampaignOwner,
  role: SupervisedCampaignRole
): boolean {
  const expectedRunMode = expectedRunModeForRole(role, owner.config.mode);
  if (expectedRunMode !== 'live') return true;
  return (
    tirionMaxModelRequestsForWorker(
      process.env.AFTERLIFE_TIRION_MAX_MODEL_REQUESTS,
      owner.config.maxModelRequests,
      modelRequestsUsed(store, owner.campaign.id)
    ) !== null
  );
}

export function tirionMaxModelRequestsForWorker(
  configuredValue: string | undefined,
  maxModelRequests: number,
  modelRequestsUsed: number
): number | null {
  const remaining = maxModelRequests - modelRequestsUsed;
  if (!Number.isSafeInteger(remaining) || remaining <= 0) return null;
  return Math.min(parseTirionMaxModelRequests(configuredValue), remaining);
}

async function launchInitialWorker(input: {
  readonly options: CampaignRuntimeOptions;
  readonly owner: CampaignOwner;
  readonly role: SupervisedCampaignRole;
  readonly random: () => number;
  readonly decisionIndex: number;
  readonly allowed: boolean;
}): Promise<ActiveWorker | null> {
  const runId = randomUUID();
  const sourceRunId =
    input.role === 'repair'
      ? findCompletedSourceRun(input.options.store, input.owner.campaign.id)
      : null;
  return registerSpawnedWorker({
    options: input.options,
    owner: input.owner,
    role: input.role,
    runId,
    phase: 'start',
    sourceRunId,
    random: input.random,
    decisionIndex: input.decisionIndex,
    interruptionAllowed: input.allowed,
  });
}

async function launchResumeWorker(input: {
  readonly options: CampaignRuntimeOptions;
  readonly owner: CampaignOwner;
  readonly previous: ActiveWorker;
  readonly previousFencingToken: number | null;
  readonly interruption: CampaignInterruptionRecord;
}): Promise<ActiveWorker | null> {
  const restartAt = new Date().toISOString();
  const resumed = await registerSpawnedWorker({
    options: input.options,
    owner: input.owner,
    role: input.previous.role,
    runId: input.previous.runId,
    phase: 'resume',
    sourceRunId: null,
    random: () => 0,
    decisionIndex: 0,
    interruptionAllowed: false,
  });
  if (resumed === null) return null;
  return updateActive(resumed, {
    interruption: input.interruption,
    previousFencingToken: input.previousFencingToken,
    restartAt,
    recoveryDeadline: Date.now() + input.owner.config.recoveryTimeoutMs,
  });
}

function finishWorker(
  store: AfterlifeStore,
  owner: CampaignOwner,
  active: ActiveWorker,
  terminatedBySupervisor: boolean
): CampaignWorkerRecord {
  const result = active.closeResult ?? { exitCode: null, exitSignal: null };
  return store.finishCampaignWorker({
    campaignId: owner.campaign.id,
    ownerId: owner.ownerId,
    fencingToken: owner.fencingToken,
    workerId: active.worker.id,
    endedAt: new Date().toISOString(),
    exitCode: result.exitCode,
    exitSignal: result.exitSignal,
    terminatedBySupervisor,
  });
}

export async function reconcileOnResume(
  options: CampaignRuntimeOptions,
  owner: CampaignOwner
): Promise<ActiveWorker | null> {
  const bundle = options.store.listCampaignEvidence(owner.campaign.id);
  const activeWorker = bundle?.workers.find((worker) => worker.endedAt === null);
  const recoveredSchedule = reconcileStartSchedule(
    options.store,
    owner,
    bundle?.workers ?? [],
    bundle?.interruptions ?? [],
    activeWorker ?? null
  );
  if (activeWorker === undefined) {
    const pendingInterruption =
      bundle?.interruptions.find((candidate) => candidate.outcome === 'pending') ?? null;
    const interruptedWorker =
      pendingInterruption === null
        ? null
        : (bundle?.workers.find((worker) => worker.id === pendingInterruption.workerId) ?? null);
    const interruptedRun =
      pendingInterruption === null ? null : options.store.getRun(pendingInterruption.runId);
    if (pendingInterruption === null || interruptedWorker === null || interruptedRun === null) {
      return null;
    }
    if (isModelBudgetBlock(options.store, owner, interruptedRun)) {
      completeInterruption(options.store, owner, pendingInterruption, {
        restartAt: null,
        outcome: 'abandoned',
        evidence: {
          abandonReason: 'model_request_budget_exhausted',
          recoveryNotStarted: true,
          modelRequestBudgetExhausted: true,
        },
      });
      return null;
    }
    if (isTerminalRun(interruptedRun)) {
      const lease = options.store.getWorkerLease(interruptedRun.id);
      recoverCompletedWorker({
        store: options.store,
        owner,
        interruption: pendingInterruption,
        previousFencingToken:
          priorFencingTokenFrom(pendingInterruption.evidence) ?? lease?.fencingToken ?? null,
        restartAt: pendingInterruption.restartAt ?? interruptedWorker.startedAt,
        maxAttemptsReached:
          recoveryAttemptsForRun(options.store, owner.campaign.id, interruptedRun.id) >=
          owner.config.maxRecoveryAttempts,
      });
      return null;
    }
    const lease = options.store.getWorkerLease(interruptedRun.id);
    return {
      runId: interruptedRun.id,
      role: interruptedWorker.role,
      phase: 'awaiting_lease',
      child: null,
      adopted: false,
      startedAt: interruptedWorker.startedAt,
      closeResult: null,
      output: '',
      worker: interruptedWorker,
      scheduleEvidence: null,
      interruptAt: null,
      interruption: pendingInterruption,
      previousFencingToken:
        priorFencingTokenFrom(pendingInterruption.evidence) ?? lease?.fencingToken ?? null,
      restartAt: null,
      recoveryDeadline: null,
      leaseExpiresAt: lease === null ? Date.now() : Date.parse(lease.expiresAt),
      terminationKind: null,
      terminationDeadline: null,
      terminationInterruption: null,
      signalAccepted: false,
    };
  }
  const run = options.store.getRun(activeWorker.runId);
  const currentTicks = (options.processControl ?? systemProcessControl).readStartTicks(
    activeWorker.pid
  );
  const alive = currentTicks !== null && currentTicks === activeWorker.processStartTicks;
  const pendingInterruption =
    bundle?.interruptions.find(
      (candidate) => candidate.runId === activeWorker.runId && candidate.outcome === 'pending'
    ) ?? null;
  if (alive && !isTerminalRun(run)) {
    const previousFencingToken =
      pendingInterruption === null ? null : priorFencingTokenFrom(pendingInterruption.evidence);
    const signalAccepted =
      pendingInterruption?.workerId === activeWorker.id
        ? signalRegisteredWorker(options.store, owner, activeWorker.id, 'SIGKILL')
        : false;
    return {
      runId: activeWorker.runId,
      role: activeWorker.role,
      phase: activeWorker.phase === 'resume' ? 'resume' : 'start',
      child: null,
      adopted: true,
      startedAt: activeWorker.startedAt,
      closeResult: null,
      output: '',
      worker: activeWorker,
      scheduleEvidence: recoveredSchedule?.evidence ?? activeWorker.scheduleEvidence,
      interruptAt: pendingInterruption === null ? (recoveredSchedule?.interruptAt ?? null) : null,
      interruption: pendingInterruption,
      previousFencingToken,
      restartAt: pendingInterruption?.restartAt ?? activeWorker.startedAt,
      recoveryDeadline:
        pendingInterruption === null ? null : Date.now() + owner.config.recoveryTimeoutMs,
      leaseExpiresAt: null,
      terminationKind: null,
      terminationDeadline: null,
      terminationInterruption: null,
      signalAccepted,
    };
  }
  const ended = options.store.finishCampaignWorker({
    campaignId: owner.campaign.id,
    ownerId: owner.ownerId,
    fencingToken: owner.fencingToken,
    workerId: activeWorker.id,
    endedAt: new Date().toISOString(),
    exitCode: null,
    exitSignal: null,
    terminatedBySupervisor: false,
  });
  if (run !== null && isModelBudgetBlock(options.store, owner, run)) {
    if (pendingInterruption !== null) {
      completeInterruption(options.store, owner, pendingInterruption, {
        restartAt: null,
        outcome: 'abandoned',
        evidence: {
          abandonReason: 'model_request_budget_exhausted',
          recoveryNotStarted: true,
          modelRequestBudgetExhausted: true,
        },
      });
    }
    return null;
  }
  if (isTerminalRun(run)) {
    if (pendingInterruption !== null) {
      const previousFencingToken =
        priorFencingTokenFrom(pendingInterruption.evidence) ??
        options.store.getWorkerLease(ended.runId)?.fencingToken ??
        null;
      recoverCompletedWorker({
        store: options.store,
        owner,
        interruption: pendingInterruption,
        previousFencingToken,
        restartAt: pendingInterruption.restartAt ?? ended.startedAt,
        maxAttemptsReached:
          recoveryAttemptsForRun(options.store, owner.campaign.id, ended.runId) >=
          owner.config.maxRecoveryAttempts,
      });
    }
    return null;
  }
  if (run === null) return null;
  let interruption = pendingInterruption;
  if (interruption === null) {
    if (run === null) return null;
    interruption = buildInterruption(
      owner,
      ended,
      run,
      'supervisor_restart',
      { supervisorRestart: true, pidAlive: alive, currentStartTicks: currentTicks },
      options.store
    );
    options.store.createCampaignInterruption({
      campaignId: owner.campaign.id,
      ownerId: owner.ownerId,
      fencingToken: owner.fencingToken,
      interruption,
    });
  }
  const previousFencingToken =
    priorFencingTokenFrom(interruption.evidence) ??
    options.store.getWorkerLease(ended.runId)?.fencingToken ??
    null;
  const lease = options.store.getWorkerLease(ended.runId);
  const leaseExpiresAt = lease === null ? Date.now() : Date.parse(lease.expiresAt);
  return {
    runId: ended.runId,
    role: ended.role,
    phase: 'awaiting_lease',
    child: null,
    adopted: false,
    startedAt: ended.startedAt,
    closeResult: null,
    output: '',
    worker: ended,
    scheduleEvidence: null,
    interruptAt: null,
    interruption,
    previousFencingToken,
    restartAt: null,
    recoveryDeadline: null,
    leaseExpiresAt,
    terminationKind: null,
    terminationDeadline: null,
    terminationInterruption: null,
    signalAccepted: false,
  };
}

async function runCampaignLoop(
  options: CampaignRuntimeOptions,
  owner: CampaignOwner,
  resume: boolean
): Promise<SupervisedCampaignRecord> {
  const { store, signal } = options;
  const config = owner.config;
  const deadline = Date.parse(owner.campaign.startedAt) + config.durationMs;
  const random = mulberry32(config.seed);
  const initialEvidence = store.listCampaignEvidence(owner.campaign.id);
  let interruptionCount = scheduledInterruptionCount(store, owner.campaign.id);
  let lastInterruptionAt = latestScheduledInterruptionAt(store, owner.campaign.id);
  const priorStarts =
    initialEvidence?.workers.filter((worker) => worker.phase === 'start').length ?? 0;
  for (let index = 0; index < priorStarts * 2; index += 1) random();
  const lastStartedRole = initialEvidence?.workers
    .filter((worker) => worker.phase === 'start')
    .at(-1)?.role;
  const lastRoleIndex = lastStartedRole === undefined ? -1 : config.roles.indexOf(lastStartedRole);
  let nextRoleIndex = lastRoleIndex < 0 ? 0 : (lastRoleIndex + 1) % config.roles.length;
  let decisionIndex = priorStarts;
  let nextStartAt = Date.now();
  let active = resume ? await reconcileOnResume(options, owner) : null;
  const pendingKillRecoveries: ActiveWorker[] = [];
  interruptionCount = scheduledInterruptionCount(store, owner.campaign.id);
  lastInterruptionAt = latestScheduledInterruptionAt(store, owner.campaign.id);
  let stopReason: string | null = null;
  let stopStatus: 'completed' | 'cancelled' = 'completed';
  let transitionToStopping = false;
  if (resume && owner.campaign.status === 'stopping') {
    stopReason = owner.campaign.endReason ?? 'stop_requested';
    stopStatus = 'cancelled';
  }

  while (true) {
    store.assertSupervisedCampaignOwnership(owner.campaign.id, owner.ownerId, owner.fencingToken);
    const command = store.claimCampaignCommand(
      owner.campaign.id,
      owner.ownerId,
      owner.fencingToken
    );
    if (command !== null && command.status === 'pending') {
      if (command.command === 'kill_all_agents') {
        const result = applyKillAllAgentsCommand({
          store,
          campaignId: owner.campaign.id,
          ownerId: owner.ownerId,
          fencingToken: owner.fencingToken,
          command,
        });
        for (const recovery of result.recoveries) {
          if (active?.worker.id === recovery.worker.id) {
            active = updateActive(active, {
              interruption: recovery.interruption,
              previousFencingToken: priorFencingTokenFrom(recovery.interruption.evidence),
              interruptAt: null,
              signalAccepted: true,
            });
          } else {
            pendingKillRecoveries.push(pendingKillRecovery(recovery.worker, recovery.interruption));
          }
        }
      } else {
        store.applyCampaignCommand({
          campaignId: owner.campaign.id,
          ownerId: owner.ownerId,
          fencingToken: owner.fencingToken,
          commandId: command.id,
          status: 'applied',
          resultJson: { accepted: true, stopping: true },
        });
        stopReason = command.command;
        stopStatus = 'cancelled';
        transitionToStopping = true;
      }
    }
    if (active === null && pendingKillRecoveries.length > 0) {
      active = pendingKillRecoveries.shift() ?? null;
    }
    if (signal?.aborted && stopReason === null) {
      stopReason = 'signal';
      stopStatus = 'cancelled';
      transitionToStopping = true;
    }
    if (Date.now() >= deadline && stopReason === null) {
      stopReason = 'duration_elapsed';
      stopStatus = 'completed';
    }
    if (transitionToStopping) {
      const campaign = store.getSupervisedCampaign(owner.campaign.id);
      if (campaign?.status === 'running') {
        store.transitionSupervisedCampaign({
          campaignId: owner.campaign.id,
          ownerId: owner.ownerId,
          fencingToken: owner.fencingToken,
          status: 'stopping',
          endReason: stopReason,
        });
      }
      transitionToStopping = false;
    }

    if (
      active !== null &&
      stopReason !== null &&
      stopReason !== 'duration_elapsed' &&
      active.terminationKind === null &&
      active.interruption?.evidence.reason !== 'kill_all_agents'
    ) {
      if (active.phase === 'awaiting_lease') {
        if (active.interruption !== null) {
          completeInterruption(store, owner, active.interruption, {
            restartAt: null,
            outcome: 'abandoned',
            evidence: { stopReason },
          });
        }
        active = null;
      } else if (active.child !== null || active.adopted) {
        const run = store.getRun(active.runId);
        if (run !== null && !isTerminalRun(run)) {
          const terminationInterruption = buildInterruption(
            owner,
            active.worker,
            run,
            'supervisor_stop',
            { stopReason },
            store
          );
          store.createCampaignInterruption({
            campaignId: owner.campaign.id,
            ownerId: owner.ownerId,
            fencingToken: owner.fencingToken,
            interruption: terminationInterruption,
          });
          const accepted = signalRegisteredWorker(store, owner, active.worker.id, 'SIGTERM');
          active = updateActive(active, {
            terminationKind: 'stop',
            terminationDeadline: Date.now() + 30_000,
            terminationInterruption,
            signalAccepted: accepted,
          });
          if (!accepted) {
            completeInterruption(store, owner, terminationInterruption, {
              outcome: 'abandoned',
              evidence: { signalAccepted: false },
            });
            active = updateActive(active, {
              terminationInterruption: null,
              terminationKind: null,
              terminationDeadline: null,
            });
          }
        }
      }
    }

    if (
      active !== null &&
      active.phase === 'start' &&
      active.interruptAt !== null &&
      active.interruption === null &&
      stopReason === null
    ) {
      if (Date.now() >= active.interruptAt) {
        const run = store.getRun(active.runId);
        const lease = store.getWorkerLease(active.runId);
        if (
          run !== null &&
          !isTerminalRun(run) &&
          lease !== null &&
          canSignalRegisteredWorker({
            worker: active.worker,
            campaignId: owner.campaign.id,
            pid: active.worker.pid,
            registeredStartTicks: active.worker.processStartTicks,
            currentStartTicks: readProcessStartTicks(active.worker.pid),
            runStatus: run.status,
          })
        ) {
          const interruption = buildInterruption(
            owner,
            active.worker,
            run,
            'scheduled_interruption',
            active.scheduleEvidence ?? {},
            store
          );
          store.createCampaignInterruption({
            campaignId: owner.campaign.id,
            ownerId: owner.ownerId,
            fencingToken: owner.fencingToken,
            interruption,
          });
          const accepted = signalRegisteredWorker(store, owner, active.worker.id, 'SIGKILL');
          if (accepted) {
            interruptionCount += 1;
            lastInterruptionAt = Date.parse(interruption.terminatedAt);
            active = updateActive(active, {
              interruption,
              previousFencingToken: lease.fencingToken,
              signalAccepted: true,
              interruptAt: null,
            });
          } else {
            completeInterruption(store, owner, interruption, {
              outcome: 'abandoned',
              evidence: { signalAccepted: false },
            });
            active = updateActive(active, { interruptAt: null });
          }
        } else {
          active = updateActive(active, { interruptAt: null });
        }
      }
    }

    if (active !== null && active.phase === 'resume' && active.recoveryDeadline !== null) {
      if (Date.now() >= active.recoveryDeadline && active.terminationKind === null) {
        const run = store.getRun(active.runId);
        if (run !== null && !isTerminalRun(run)) {
          const timeoutInterruption = buildInterruption(
            owner,
            active.worker,
            run,
            'recovery_timeout',
            { recoveryTimeoutMs: config.recoveryTimeoutMs },
            store
          );
          store.createCampaignInterruption({
            campaignId: owner.campaign.id,
            ownerId: owner.ownerId,
            fencingToken: owner.fencingToken,
            interruption: timeoutInterruption,
          });
          const accepted = signalRegisteredWorker(store, owner, active.worker.id, 'SIGTERM');
          active = updateActive(active, {
            terminationKind: accepted ? 'timeout' : null,
            terminationDeadline: accepted ? Date.now() + 30_000 : null,
            terminationInterruption: accepted ? timeoutInterruption : null,
            signalAccepted: accepted,
          });
          if (!accepted) {
            completeInterruption(store, owner, timeoutInterruption, {
              outcome: 'abandoned',
              evidence: { signalAccepted: false },
            });
          }
        }
      }
    }

    if (
      active !== null &&
      active.terminationKind !== null &&
      active.terminationDeadline !== null &&
      Date.now() >= active.terminationDeadline
    ) {
      const accepted = signalRegisteredWorker(store, owner, active.worker.id, 'SIGKILL');
      active = updateActive(active, {
        terminationDeadline: accepted ? Date.now() + 5000 : null,
        signalAccepted: active.signalAccepted || accepted,
      });
    }

    let closeResult: ProcessCloseResult | null = null;
    if (active?.adopted) {
      const currentTicks = (options.processControl ?? systemProcessControl).readStartTicks(
        active.worker.pid
      );
      if (currentTicks !== active.worker.processStartTicks) {
        closeResult = {
          exitCode: null,
          exitSignal: active.signalAccepted ? 'SIGKILL' : null,
        };
      }
    } else if (active?.child !== null && active !== null) {
      closeResult =
        active.child.exitCode !== null || active.child.signalCode !== null
          ? (active.closeResult ?? {
              exitCode: active.child.exitCode,
              exitSignal: active.child.signalCode,
            })
          : null;
    }
    if (active !== null && active.phase !== 'awaiting_lease' && closeResult !== null) {
      active = updateActive(active, { closeResult });
      const finishedWorker = finishWorker(store, owner, active, active.signalAccepted);
      if (active.terminationKind !== null) {
        if (active.terminationInterruption !== null) {
          completeInterruption(store, owner, active.terminationInterruption, {
            outcome: 'abandoned',
            evidence: { exitCode: closeResult.exitCode, exitSignal: closeResult.exitSignal },
          });
        }
        if (active.interruption !== null) {
          completeInterruption(store, owner, active.interruption, {
            restartAt: active.restartAt,
            outcome:
              active.terminationKind === 'timeout'
                ? recoveryAttemptsForRun(store, owner.campaign.id, active.runId) >=
                  config.maxRecoveryAttempts
                  ? 'abandoned'
                  : 'timed_out'
                : 'abandoned',
            evidence: { stoppedDuringRecovery: active.terminationKind === 'stop' },
          });
        }
        const run = store.getRun(active.runId);
        const attempts = recoveryAttemptsForRun(store, owner.campaign.id, active.runId);
        if (
          active.terminationKind === 'timeout' &&
          run !== null &&
          !isTerminalRun(run) &&
          attempts < config.maxRecoveryAttempts
        ) {
          active = scheduleRecoveryRetry(store, owner, active, finishedWorker, run, attempts + 1);
          active = updateActive(active, {
            terminationKind: null,
            terminationDeadline: null,
            terminationInterruption: null,
          });
        } else {
          active = null;
        }
      } else if (active.interruption !== null && active.signalAccepted) {
        const lease = store.getWorkerLease(active.runId);
        const revocation = recordSupervisorLeaseRevocation({
          store,
          campaignId: owner.campaign.id,
          ownerId: owner.ownerId,
          fencingToken: owner.fencingToken,
          runId: active.runId,
          interruption: active.interruption,
        });
        const remainingLease = store.getWorkerLease(active.runId);
        active = updateActive(active, {
          worker: finishedWorker,
          phase: 'awaiting_lease',
          child: null,
          adopted: false,
          closeResult: null,
          interruption: revocation.interruption,
          previousFencingToken:
            active.previousFencingToken ??
            priorFencingTokenFrom(active.interruption.evidence) ??
            lease?.fencingToken ??
            null,
          leaseExpiresAt: revocation.leaseRevokedBySupervisor
            ? Date.now()
            : remainingLease === null
              ? Date.now()
              : Date.parse(remainingLease.expiresAt),
        });
      } else if (active.adopted) {
        const run = store.getRun(active.runId);
        if (active.interruption !== null) {
          if (run !== null && isTerminalRun(run)) {
            const attemptsBeforeCompletion = recoveryAttemptsForRun(
              store,
              owner.campaign.id,
              active.runId
            );
            recoverCompletedWorker({
              store,
              owner,
              interruption: active.interruption,
              previousFencingToken: active.previousFencingToken,
              restartAt: active.restartAt ?? active.startedAt,
              maxAttemptsReached: attemptsBeforeCompletion >= config.maxRecoveryAttempts,
            });
            active = null;
          } else {
            const lease = store.getWorkerLease(active.runId);
            active = updateActive(active, {
              worker: finishedWorker,
              phase: 'awaiting_lease',
              child: null,
              adopted: false,
              closeResult: null,
              leaseExpiresAt: lease === null ? Date.now() : Date.parse(lease.expiresAt),
              previousFencingToken: active.previousFencingToken ?? lease?.fencingToken ?? null,
            });
          }
        } else if (run !== null && !isTerminalRun(run)) {
          const unexpectedTermination =
            closeResult.exitSignal !== null ||
            (closeResult.exitCode !== null && closeResult.exitCode !== 0);
          const interruption = buildInterruption(
            owner,
            finishedWorker,
            run,
            unexpectedTermination ? 'unexpected_termination' : 'supervisor_restart',
            {
              priorSupervisorLost: !unexpectedTermination,
              exitCode: closeResult.exitCode,
              exitSignal: closeResult.exitSignal,
            },
            store
          );
          store.createCampaignInterruption({
            campaignId: owner.campaign.id,
            ownerId: owner.ownerId,
            fencingToken: owner.fencingToken,
            interruption,
          });
          const lease = store.getWorkerLease(active.runId);
          active = updateActive(active, {
            worker: finishedWorker,
            phase: 'awaiting_lease',
            child: null,
            adopted: false,
            closeResult: null,
            interruption,
            leaseExpiresAt: lease === null ? Date.now() : Date.parse(lease.expiresAt),
            previousFencingToken: lease?.fencingToken ?? null,
          });
        } else {
          active = null;
        }
      } else if (active.phase === 'resume') {
        if (active.interruption !== null && active.restartAt !== null) {
          const attemptsBeforeCompletion = recoveryAttemptsForRun(
            store,
            owner.campaign.id,
            active.runId
          );
          recoverCompletedWorker({
            store,
            owner,
            interruption: active.interruption,
            previousFencingToken: active.previousFencingToken,
            restartAt: active.restartAt,
            maxAttemptsReached: attemptsBeforeCompletion >= config.maxRecoveryAttempts,
          });
        }
        const run = store.getRun(active.runId);
        const attempts = recoveryAttemptsForRun(store, owner.campaign.id, active.runId);
        const unexpectedTermination =
          closeResult.exitSignal !== null ||
          (closeResult.exitCode !== null && closeResult.exitCode !== 0);
        if (run !== null && !isTerminalRun(run) && unexpectedTermination) {
          const unexpectedInterruption = buildInterruption(
            owner,
            finishedWorker,
            run,
            'unexpected_termination',
            { exitCode: closeResult.exitCode, exitSignal: closeResult.exitSignal },
            store
          );
          store.createCampaignInterruption({
            campaignId: owner.campaign.id,
            ownerId: owner.ownerId,
            fencingToken: owner.fencingToken,
            interruption: unexpectedInterruption,
          });
          if (
            recoveryAttemptsForRun(store, owner.campaign.id, active.runId) >=
            config.maxRecoveryAttempts
          ) {
            completeInterruption(store, owner, unexpectedInterruption, {
              outcome: 'abandoned',
              evidence: { maxRecoveryAttemptsReached: true },
            });
            active = null;
          } else {
            const lease = store.getWorkerLease(active.runId);
            active = updateActive(active, {
              worker: finishedWorker,
              phase: 'awaiting_lease',
              child: null,
              closeResult: null,
              interruption: unexpectedInterruption,
              previousFencingToken: lease?.fencingToken ?? null,
              restartAt: null,
              recoveryDeadline: null,
              leaseExpiresAt: lease === null ? Date.now() : Date.parse(lease.expiresAt),
              signalAccepted: false,
            });
          }
        } else if (run !== null && !isTerminalRun(run) && attempts < config.maxRecoveryAttempts) {
          active = scheduleRecoveryRetry(store, owner, active, finishedWorker, run, attempts + 1);
        } else {
          active = null;
        }
      } else if (active.interruption !== null) {
        const lease = store.getWorkerLease(active.runId);
        active = updateActive(active, {
          worker: finishedWorker,
          phase: 'awaiting_lease',
          child: null,
          closeResult: null,
          leaseExpiresAt: lease === null ? Date.now() : Date.parse(lease.expiresAt),
          previousFencingToken: active.previousFencingToken ?? lease?.fencingToken ?? null,
        });
      } else {
        const run = store.getRun(active.runId);
        if (run !== null && !isTerminalRun(run)) {
          const unexpectedTermination =
            closeResult.exitSignal !== null ||
            (closeResult.exitCode !== null && closeResult.exitCode !== 0);
          const interruption = buildInterruption(
            owner,
            finishedWorker,
            run,
            unexpectedTermination ? 'unexpected_termination' : 'worker_exited_nonterminal',
            { exitCode: closeResult.exitCode, exitSignal: closeResult.exitSignal },
            store
          );
          store.createCampaignInterruption({
            campaignId: owner.campaign.id,
            ownerId: owner.ownerId,
            fencingToken: owner.fencingToken,
            interruption,
          });
          const lease = store.getWorkerLease(active.runId);
          active = updateActive(active, {
            worker: finishedWorker,
            phase: 'awaiting_lease',
            child: null,
            closeResult: null,
            interruption,
            leaseExpiresAt: lease === null ? Date.now() : Date.parse(lease.expiresAt),
            previousFencingToken: lease?.fencingToken ?? null,
          });
        } else {
          active = null;
        }
      }
    }

    if (
      active !== null &&
      active.phase === 'awaiting_lease' &&
      active.leaseExpiresAt !== null &&
      Date.now() >= active.leaseExpiresAt
    ) {
      if (
        (stopReason !== null && stopReason !== 'duration_elapsed') ||
        active.interruption === null ||
        active.previousFencingToken === null
      ) {
        if (active.interruption !== null && active.interruption.outcome === 'pending') {
          completeInterruption(store, owner, active.interruption, {
            restartAt: null,
            outcome: 'abandoned',
            evidence: { recoveryNotStarted: true, stopReason },
          });
        }
        active = null;
      } else {
        const resumed = await launchResumeWorker({
          options,
          owner,
          previous: active,
          previousFencingToken: active.previousFencingToken,
          interruption: active.interruption,
        });
        if (resumed === null) {
          blockRunForModelRequestBudget(store, owner, active.runId);
          if (active.interruption.outcome === 'pending') {
            completeInterruption(store, owner, active.interruption, {
              restartAt: null,
              outcome: 'abandoned',
              evidence: {
                abandonReason: 'model_request_budget_exhausted',
                recoveryNotStarted: true,
                modelRequestBudgetExhausted: true,
              },
            });
          }
          active = null;
        } else {
          active = resumed;
        }
      }
    }

    if (
      active === null &&
      stopReason === null &&
      Date.now() < deadline &&
      Date.now() >= nextStartAt
    ) {
      const selected = chooseRole(store, owner.campaign, config, nextRoleIndex);
      nextRoleIndex = selected.nextRoleIndex;
      if (selected.role !== null && startAllowed(store, owner, selected.role)) {
        const now = Date.now();
        const canInterrupt =
          interruptionCount < config.maxInterruptions &&
          now - lastInterruptionAt >= config.minInterruptionIntervalMs;
        const started = await launchInitialWorker({
          options,
          owner,
          role: selected.role,
          random,
          decisionIndex,
          allowed: canInterrupt,
        });
        if (started !== null) {
          active = started;
          decisionIndex += 1;
          nextStartAt = Date.now() + config.cycleIntervalMs;
        }
      } else {
        await delay(50);
      }
    } else if (active === null && stopReason === null && Date.now() < deadline) {
      await delay(Math.max(1, Math.min(50, nextStartAt - Date.now())));
    }

    if (active === null && stopReason !== null) break;
    if (active === null && Date.now() >= deadline) break;
    if (active !== null) await delay(25);
  }

  const finalStatus = stopStatus;
  const currentCampaign = store.getSupervisedCampaign(owner.campaign.id);
  if (currentCampaign?.status === 'running') {
    store.transitionSupervisedCampaign({
      campaignId: owner.campaign.id,
      ownerId: owner.ownerId,
      fencingToken: owner.fencingToken,
      status: stopReason === 'duration_elapsed' ? 'completed' : finalStatus,
      endReason: stopReason,
    });
  } else if (currentCampaign?.status === 'stopping') {
    store.transitionSupervisedCampaign({
      campaignId: owner.campaign.id,
      ownerId: owner.ownerId,
      fencingToken: owner.fencingToken,
      status: finalStatus,
      endReason: stopReason,
    });
  }
  const result = store.getSupervisedCampaign(owner.campaign.id);
  if (result === null) throw new Error('Supervised campaign disappeared during execution.');
  return result;
}

export async function startSupervisedCampaign(
  options: CampaignRuntimeOptions & { readonly config: unknown }
): Promise<SupervisedCampaignRecord> {
  const config = campaignConfigSchema.parse(options.config);
  const now = new Date().toISOString();
  const ownerId = randomUUID();
  const configJson = config as unknown as Record<string, unknown>;
  const campaign = options.store.createSupervisedCampaign({
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    status: 'running',
    executionMode: config.mode,
    configJson,
    configDigest: campaignDigest(configJson),
    supervisorOwnerId: ownerId,
    supervisorFencingToken: 1,
    startedAt: now,
    endedAt: null,
    endReason: null,
  });
  options.onCampaignCreated?.(campaign.id);
  const owner: CampaignOwner = {
    campaign,
    ownerId,
    fencingToken: campaign.supervisorFencingToken,
    config,
  };
  try {
    return await runCampaignLoop(options, owner, false);
  } catch (error) {
    const current = options.store.getSupervisedCampaign(campaign.id);
    if (current?.status === 'running' || current?.status === 'stopping') {
      options.store.transitionSupervisedCampaign({
        campaignId: campaign.id,
        ownerId,
        fencingToken: campaign.supervisorFencingToken,
        status: 'failed',
        endReason: 'supervisor_error',
      });
    }
    throw error;
  }
}

export async function resumeSupervisedCampaign(
  options: CampaignRuntimeOptions & { readonly campaignId: string }
): Promise<SupervisedCampaignRecord> {
  const ownerId = randomUUID();
  const campaign = options.store.takeOverSupervisedCampaign(options.campaignId, ownerId);
  const config = campaignConfigSchema.parse(campaign.configJson);
  const owner: CampaignOwner = {
    campaign,
    ownerId,
    fencingToken: campaign.supervisorFencingToken,
    config,
  };
  try {
    return await runCampaignLoop(options, owner, true);
  } catch (error) {
    const current = options.store.getSupervisedCampaign(campaign.id);
    if (current?.status === 'running' || current?.status === 'stopping') {
      options.store.transitionSupervisedCampaign({
        campaignId: campaign.id,
        ownerId,
        fencingToken: campaign.supervisorFencingToken,
        status: 'failed',
        endReason: 'supervisor_error',
      });
    }
    throw error;
  }
}
