import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_AFTERLIFE_MODEL } from '@afterlife/agents';
import {
  SonarQubeAdapter,
  TirionAdapter,
  VortexAdapter,
  type TirionVortexStatus,
} from '@afterlife/integrations';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import type {
  QualityStatus,
  RecoveryReceipt,
  RecoveryReceiptOutcome,
  RecoveryWorkflowKind,
  Run,
} from '@afterlife/domain';
import { checkoutExperimentPlanSchema } from '@afterlife/experiments';
import {
  LOKI_CANDIDATE_IDS,
  type FixtureCandidateKind,
  type LokiCandidateId,
} from '@afterlife/repair';
import { classifyWorkerFailure, formatWorkerFailureDiagnostic } from './diagnostics.js';
import {
  executeAfterlifeWorkflow,
  executeCheckoutExperimentWorkflow,
  executeRepairWorkflow,
  type AfterlifeWorkflowInput,
} from '@afterlife/orchestration';

export interface WorkerOptions {
  readonly store: AfterlifeStore;
  readonly runId: string;
  readonly artifactsRoot: string;
  readonly resume?: boolean;
  readonly model?: string;
  readonly replayResponses?: readonly string[];
  readonly leaseDurationMs?: number;
}

export interface WorkerResult {
  readonly runId: string;
  readonly status: string;
  readonly workflowStatus?: string;
}

interface RecoveryProgressCursor {
  readonly runEventSequence: number;
  readonly experimentAttemptIds: ReadonlySet<string>;
  readonly repairTaskId: string | null;
  readonly repairEventSequence: number;
}

function recoveryWorkflowKind(run: Run): RecoveryWorkflowKind {
  if (run.metadata.workflowType === 'checkout-experiment') return 'experiment_campaign';
  if (run.metadata.workflowType === 'repair') return 'repair';
  return 'agent_review';
}

function experimentCasesForRun(store: AfterlifeStore, runId: string) {
  const campaign = store.getExperimentCampaignForRun(runId);
  return campaign === null ? [] : store.listExperimentCases(campaign.id);
}

export function completedStepsAtResume(
  store: AfterlifeStore,
  run: Run,
  workflowKind: RecoveryWorkflowKind
): { checkpointId: string | null; steps: string[] } {
  const checkpoint = store.getLatestCheckpoint(run.id);
  if (workflowKind === 'agent_review') {
    return {
      checkpointId: checkpoint?.id ?? null,
      steps: [...new Set(checkpoint?.completedNodes ?? [])],
    };
  }
  if (workflowKind === 'experiment_campaign') {
    return {
      checkpointId: checkpoint?.id ?? null,
      steps: experimentCasesForRun(store, run.id)
        .filter((experimentCase) => experimentCase.status === 'completed')
        .map((experimentCase) => experimentCase.experimentId),
    };
  }
  const repairWorkflow = store.listRepairWorkflows(run.id)[0];
  return {
    checkpointId: checkpoint?.id ?? null,
    steps:
      repairWorkflow === undefined
        ? []
        : store
            .listRepairWorkflowSteps(repairWorkflow.taskId)
            .filter((step) => step.status === 'completed')
            .map((step) => step.stepKey),
  };
}

function recoveryProgressCursor(
  store: AfterlifeStore,
  runId: string,
  workflowKind: RecoveryWorkflowKind
): RecoveryProgressCursor {
  const repairWorkflow =
    workflowKind === 'repair' ? (store.listRepairWorkflows(runId)[0] ?? null) : null;
  const experimentAttemptIds =
    workflowKind === 'experiment_campaign'
      ? new Set(
          experimentCasesForRun(store, runId).flatMap((experimentCase) =>
            store
              .listExperimentCaseAttempts(experimentCase.experimentId)
              .map((attempt) => attempt.attemptId)
          )
        )
      : new Set<string>();
  return {
    runEventSequence: store.listRunEvents(runId).at(-1)?.sequenceNumber ?? -1,
    experimentAttemptIds,
    repairTaskId: repairWorkflow?.taskId ?? null,
    repairEventSequence:
      repairWorkflow === null
        ? -1
        : (store.listRepairWorkflowEvents(repairWorkflow.taskId).at(-1)?.sequenceNumber ?? -1),
  };
}

function executedStepsAfterResume(
  store: AfterlifeStore,
  runId: string,
  workflowKind: RecoveryWorkflowKind,
  ownerId: string,
  cursor: RecoveryProgressCursor
): string[] {
  if (workflowKind === 'agent_review') {
    return [
      ...new Set(
        store
          .listRunEvents(runId)
          .filter(
            (event) =>
              event.sequenceNumber > cursor.runEventSequence &&
              event.eventType === 'workflow.step.started' &&
              typeof event.agentId === 'string'
          )
          .flatMap((event) => (event.agentId === undefined ? [] : [event.agentId]))
      ),
    ];
  }
  if (workflowKind === 'experiment_campaign') {
    return [
      ...new Set(
        experimentCasesForRun(store, runId).flatMap((experimentCase) =>
          store
            .listExperimentCaseAttempts(experimentCase.experimentId)
            .filter(
              (attempt) =>
                attempt.ownerId === ownerId && !cursor.experimentAttemptIds.has(attempt.attemptId)
            )
            .map(() => experimentCase.experimentId)
        )
      ),
    ];
  }
  if (cursor.repairTaskId === null) return [];
  return [
    ...new Set(
      store
        .listRepairWorkflowEvents(cursor.repairTaskId)
        .filter(
          (event) =>
            event.sequenceNumber > cursor.repairEventSequence &&
            event.eventType.startsWith('repair.step.') &&
            typeof event.payload.stepKey === 'string'
        )
        .map((event) => event.payload.stepKey as string)
    ),
  ];
}

function appendWorkerRunEvent(
  store: AfterlifeStore,
  run: Run,
  eventType: string,
  payload: Record<string, unknown>
): void {
  store.saveRunEvent({
    id: randomUUID(),
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    correlationId: run.id,
    runId: run.id,
    sequenceNumber: (store.listRunEvents(run.id).at(-1)?.sequenceNumber ?? -1) + 1,
    eventType,
    payload,
    sourceRevision: run.sourceRevision,
    configurationHash: run.configurationHash,
    executionMode: run.executionMode,
    attemptNumber: run.attemptNumber,
    evidenceReferences: [],
  });
}

function configuredModel(): string {
  return (
    process.env.AFTERLIFE_MODEL ?? process.env.AFTERLIFE_OMEGA_MODEL ?? DEFAULT_AFTERLIFE_MODEL
  );
}

async function waitAtRepairTestStep(stepKey: string, executionMode: string): Promise<void> {
  const blockedStep = process.env.AFTERLIFE_TEST_BLOCK_REPAIR_STEP;
  const reachedFile = process.env.AFTERLIFE_TEST_REPAIR_STEP_REACHED_FILE;
  const releaseFile = process.env.AFTERLIFE_TEST_REPAIR_STEP_RELEASE_FILE;
  if (
    process.env.NODE_ENV !== 'test' ||
    executionMode !== 'fixture_test' ||
    blockedStep !== stepKey ||
    reachedFile === undefined ||
    releaseFile === undefined
  ) {
    return;
  }
  writeFileSync(reachedFile, `${stepKey}\n`, { mode: 0o600 });
  while (!existsSync(releaseFile)) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
  }
}

export async function runAfterlifeWorker(options: WorkerOptions): Promise<WorkerResult> {
  const initialRun = options.store.getRun(options.runId);
  if (initialRun === null) {
    throw new Error('Run was not found.');
  }
  const runId = initialRun.id;
  let run = initialRun;
  const project = options.store.getProject(run.projectId);
  if (project === null) {
    throw new Error('Project was not found for the requested run.');
  }
  if (run.metadata.workflowType === 'checkout-experiment' && run.executionMode !== 'fixture_test') {
    throw new Error('Checkout experiment workflows must use fixture_test mode.');
  }

  const leaseDurationMs = options.leaseDurationMs ?? 30_000;
  const ownerId = `${process.pid}-${randomUUID()}`;
  const lease = options.store.acquireWorkerLease({
    runId,
    ownerId,
    leaseDurationMs,
  });
  if (lease === null) {
    throw new Error('Another worker currently holds this run lease.');
  }

  const leaseToken = () => ({
    runId,
    ownerId,
    leaseDurationMs,
    fencingToken: lease.fencingToken,
  });
  let leaseLost = false;
  let leaseRenewalClassification: ReturnType<typeof classifyWorkerFailure> | null = null;
  let cancelRequested = false;
  let recoveryReceipt: RecoveryReceipt | null = null;
  let progressCursor: RecoveryProgressCursor | null = null;
  let recoveryOutcome: RecoveryReceiptOutcome = 'failed';
  const cancellation = new AbortController();
  const drain = new AbortController();
  const renewTimer = setInterval(
    () => {
      try {
        options.store.renewWorkerLease(leaseToken());
      } catch (error) {
        leaseRenewalClassification = classifyWorkerFailure(error);
        leaseLost = true;
        cancellation.abort();
      }
    },
    Math.max(1, Math.floor(leaseDurationMs / 4))
  );
  const cancelTimer = setInterval(() => {
    if (options.store.getRun(runId)?.status === 'cancelled') {
      cancelRequested = true;
      cancellation.abort();
    }
  }, 100);
  const requestDrain = () => drain.abort();
  process.once('SIGTERM', requestDrain);
  process.once('SIGINT', requestDrain);

  try {
    options.store.assertWorkerLease(runId, ownerId, lease.fencingToken);
    appendWorkerRunEvent(options.store, run, 'worker.lease_acquired', {
      fencingToken: lease.fencingToken,
      takeover: lease.previousOwnerId !== null,
      previousFencingToken: lease.previousFencingToken,
      previousLeaseExpired: lease.previousLeaseExpired,
    });
    if (options.resume) {
      run = options.store.beginRunResume(runId);
      run = options.store.updateRunStatus(runId, 'running');
      const workflowKind = recoveryWorkflowKind(run);
      const completed = completedStepsAtResume(options.store, run, workflowKind);
      const resumedAt = new Date().toISOString();
      recoveryReceipt = options.store.createRecoveryReceipt({
        id: randomUUID(),
        runId,
        workflowKind,
        previousOwnerId: lease.previousOwnerId,
        previousFencingToken: lease.previousFencingToken,
        previousLeaseExpiresAt: lease.previousLeaseExpiresAt,
        newOwnerId: ownerId,
        newFencingToken: lease.fencingToken,
        resumedFromCheckpointId: completed.checkpointId,
        completedStepsSkipped: completed.steps,
        stepsExecutedAfterResume: [],
        resumedAt,
        completedAt: null,
        outcome: null,
      });
      appendWorkerRunEvent(options.store, run, 'worker.resume_started', {
        receiptId: recoveryReceipt.id,
        workflowKind,
        resumedFromCheckpointId: recoveryReceipt.resumedFromCheckpointId,
        completedStepsSkippedCount: recoveryReceipt.completedStepsSkipped.length,
      });
      progressCursor = recoveryProgressCursor(options.store, runId, workflowKind);
    } else if (run.status === 'created' || run.status === 'queued') {
      run = options.store.updateRunStatus(runId, 'running');
    } else if (run.status !== 'running') {
      throw new Error('Run is not in a state that can be started by a worker.');
    }

    const assertLease = () => {
      if (leaseLost) {
        throw new Error('The worker lease was lost.');
      }
      options.store.assertWorkerLease(runId, ownerId, lease.fencingToken);
    };
    const workspaceRoot =
      typeof run.metadata.workspaceRoot === 'string' ? run.metadata.workspaceRoot : '';
    let tirionAdapter: TirionAdapter | undefined;
    if (run.executionMode === 'live' && workspaceRoot.length > 0) {
      try {
        tirionAdapter = new TirionAdapter({
          executable: process.env.TIRION_PATH || 'tirion',
          workspaceRoots: [workspaceRoot],
        });
      } catch {
        tirionAdapter = undefined;
      }
    }
    let qualityStatus: QualityStatus | 'not_checked' = 'not_checked';
    let vortexStatus: TirionVortexStatus['status'] | 'not_checked' = 'not_checked';
    let eventSequence = (options.store.listRunEvents(run.id).at(-1)?.sequenceNumber ?? -1) + 1;
    if (run.executionMode === 'live') {
      assertLease();
      const sonarStatus = await new SonarQubeAdapter().qualityStatus(run.sourceRevision);
      qualityStatus = sonarStatus.status;
      assertLease();
      options.store.saveRunEvent({
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        correlationId: run.id,
        runId: run.id,
        sequenceNumber: eventSequence,
        eventType: 'integration.sonarqube.status',
        payload: { ...sonarStatus },
        sourceRevision: run.sourceRevision,
        configurationHash: run.configurationHash,
        executionMode: run.executionMode,
        attemptNumber: run.attemptNumber,
        evidenceReferences: [],
      });
      eventSequence += 1;

      let vortexResult: TirionVortexStatus = { status: 'unavailable' };
      if (tirionAdapter !== undefined) {
        try {
          vortexResult = await new VortexAdapter(tirionAdapter).detect(workspaceRoot);
        } catch {
          vortexResult = { status: 'unavailable' };
        }
      }
      vortexStatus = vortexResult.status;
      assertLease();
      options.store.saveRunEvent({
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        correlationId: run.id,
        runId: run.id,
        sequenceNumber: eventSequence,
        eventType: 'integration.vortex.status',
        payload: { ...vortexResult },
        sourceRevision: run.sourceRevision,
        configurationHash: run.configurationHash,
        executionMode: run.executionMode,
        attemptNumber: run.attemptNumber,
        evidenceReferences: [],
      });
    }
    const repairAdapter = tirionAdapter;

    const artifactStore = new RunArtifactStore(options.store, options.artifactsRoot);
    const workflowResult =
      run.metadata.workflowType === 'checkout-experiment'
        ? await (async () => {
            if (run.executionMode !== 'fixture_test') {
              throw new Error('Checkout experiment workflows must use fixture_test mode.');
            }
            const plan = checkoutExperimentPlanSchema.parse(run.metadata.experimentPlan);
            return executeCheckoutExperimentWorkflow({
              store: options.store,
              artifactStore,
              toolJournalPath: resolve(options.artifactsRoot, 'omega-tool-journal.sqlite'),
              run,
              plan,
              sourceRevision: run.sourceRevision,
              configurationHash: run.configurationHash,
              workspaceRoot: resolve(dirname(options.artifactsRoot), 'checkout-experiments'),
              ownerId,
              model: options.model ?? configuredModel(),
              signal: cancellation.signal,
              drainSignal: drain.signal,
              ...(options.resume === undefined ? {} : { resume: options.resume }),
              assertLease,
            });
          })()
        : run.metadata.workflowType === 'repair'
          ? await (async () => {
              const repairWorkflows = options.store.listRepairWorkflows(run.id);
              if (repairWorkflows.length !== 1) {
                throw new Error('A repair run must have exactly one persisted RepairTask.');
              }
              const record = repairWorkflows[0];
              if (record === undefined || workspaceRoot.length === 0) {
                throw new Error('The persisted repair task or workspace root is unavailable.');
              }
              const candidateKindAllowed = (kind: unknown): kind is FixtureCandidateKind =>
                kind === 'good' ||
                kind === 'bad' ||
                (typeof kind === 'string' && LOKI_CANDIDATE_IDS.includes(kind as LokiCandidateId));
              const candidateKinds: FixtureCandidateKind[] = Array.isArray(
                record.payload.candidateKinds
              )
                ? record.payload.candidateKinds.filter(candidateKindAllowed)
                : ['good', 'bad'];
              return executeRepairWorkflow({
                store: options.store,
                artifactStore,
                toolJournalPath: resolve(options.artifactsRoot, 'omega-tool-journal.sqlite'),
                run,
                taskId: record.taskId,
                repoRoot: workspaceRoot,
                ...(process.env.NODE_ENV === 'test' &&
                process.env.AFTERLIFE_TEST_REPAIR_SOURCE_ROOT !== undefined
                  ? { sourceRoot: process.env.AFTERLIFE_TEST_REPAIR_SOURCE_ROOT }
                  : {}),
                workspaceRoot: resolve(workspaceRoot, '.afterlife', 'repair-experiments'),
                ownerId,
                candidateKinds,
                model: options.model ?? configuredModel(),
                ...(options.replayResponses === undefined
                  ? {}
                  : { replayResponses: options.replayResponses }),
                signal: cancellation.signal,
                drainSignal: drain.signal,
                ...(options.resume === undefined ? {} : { resume: options.resume }),
                ...(repairAdapter === undefined ? {} : { tirionAdapter: repairAdapter }),
                afterStep: async (stepKey) =>
                  await waitAtRepairTestStep(stepKey, run.executionMode),
                assertLease,
              });
            })()
          : await executeAfterlifeWorkflow({
              store: options.store,
              artifactStore,
              toolJournalPath: resolve(options.artifactsRoot, 'omega-tool-journal.sqlite'),
              run,
              input: {
                application: project.name,
                sourceRevision: run.sourceRevision,
                configurationHash: run.configurationHash,
                executionMode: run.executionMode,
                workspaceRoot,
                qualityStatus,
                vortexStatus,
              } satisfies AfterlifeWorkflowInput,
              model: options.model ?? configuredModel(),
              signal: cancellation.signal,
              drainSignal: drain.signal,
              ...(options.replayResponses === undefined
                ? {}
                : { replayResponses: options.replayResponses }),
              ...(options.resume === undefined ? {} : { resume: options.resume }),
              allowLiveTirionRepair: process.env.AFTERLIFE_ALLOW_TIRION_REPAIR === 'true',
              ...(repairAdapter === undefined ? {} : { tirionAdapterFactory: () => repairAdapter }),
              assertLease,
            });

    const currentRun = options.store.getRun(run.id);
    if (currentRun === null) {
      throw new Error('Run disappeared while the worker was executing.');
    }
    if (currentRun.status !== 'cancelled') {
      options.store.assertWorkerLease(run.id, ownerId, lease.fencingToken);
      const campaignStatus = options.store.getExperimentCampaignForRun(run.id)?.status;
      const repairStatus =
        run.metadata.workflowType === 'repair'
          ? options.store.listRepairWorkflows(run.id)[0]?.status
          : undefined;
      const nextStatus =
        workflowResult.status === 'succeeded' &&
        (campaignStatus === undefined || campaignStatus === null || campaignStatus === 'completed')
          ? repairStatus === 'blocked'
            ? 'blocked'
            : 'completed'
          : workflowResult.status === 'waiting'
            ? 'blocked'
            : 'failed';
      run = options.store.updateRunStatus(run.id, nextStatus);
    } else {
      run = currentRun;
    }

    recoveryOutcome =
      run.status === 'cancelled' ? 'cancelled' : run.status === 'failed' ? 'failed' : 'completed';
    return {
      runId: run.id,
      status: run.status,
      workflowStatus: workflowResult.status,
    };
  } catch (error) {
    recoveryOutcome = cancelRequested ? 'cancelled' : 'failed';
    const classification = leaseRenewalClassification ?? classifyWorkerFailure(error);
    let currentRun: typeof run | null = null;
    try {
      currentRun = options.store.getRun(run.id);
    } catch {
      currentRun = null;
    }
    let stillOwnsLease = false;
    try {
      options.store.assertWorkerLease(run.id, ownerId, lease.fencingToken);
      stillOwnsLease = true;
    } catch {
      stillOwnsLease = false;
    }
    if (stillOwnsLease && !cancelRequested) {
      try {
        const sequenceNumber =
          (options.store.listRunEvents(run.id).at(-1)?.sequenceNumber ?? -1) + 1;
        options.store.saveRunEvent({
          id: randomUUID(),
          schemaVersion: 1,
          createdAt: new Date().toISOString(),
          correlationId: run.id,
          runId: run.id,
          sequenceNumber,
          eventType: 'worker.execution_failed',
          payload: { ...classification },
          sourceRevision: run.sourceRevision,
          configurationHash: run.configurationHash,
          executionMode: run.executionMode,
          attemptNumber: run.attemptNumber,
          evidenceReferences: [],
        });
      } catch {
        // Diagnostics must not replace the original workflow failure.
      }
    }
    if (
      stillOwnsLease &&
      currentRun !== null &&
      currentRun.status !== 'cancelled' &&
      (currentRun.status === 'running' || currentRun.status === 'recovering')
    ) {
      try {
        run = options.store.updateRunStatus(run.id, 'failed');
      } catch {
        run = currentRun;
      }
    }
    if (!cancelRequested) {
      const diagnostic = formatWorkerFailureDiagnostic(classification);
      console.error(diagnostic);
      throw new Error(diagnostic);
    }
    return { runId: run.id, status: 'cancelled' };
  } finally {
    clearInterval(renewTimer);
    clearInterval(cancelTimer);
    process.removeListener('SIGTERM', requestDrain);
    process.removeListener('SIGINT', requestDrain);
    if (recoveryReceipt !== null && progressCursor !== null) {
      try {
        options.store.assertWorkerLease(run.id, ownerId, lease.fencingToken);
        const completed = options.store.completeRecoveryReceipt(recoveryReceipt.id, {
          completedAt: new Date().toISOString(),
          outcome: recoveryOutcome,
          stepsExecutedAfterResume: executedStepsAfterResume(
            options.store,
            run.id,
            recoveryReceipt.workflowKind,
            ownerId,
            progressCursor
          ),
        });
        appendWorkerRunEvent(options.store, run, 'worker.recovery_receipt', {
          receiptId: completed.id,
          workflowKind: completed.workflowKind,
          outcome: completed.outcome,
          completedStepsSkippedCount: completed.completedStepsSkipped.length,
          stepsExecutedAfterResumeCount: completed.stepsExecutedAfterResume.length,
        });
      } catch (error) {
        console.error(
          `Recovery receipt persistence failed: ${formatWorkerFailureDiagnostic(classifyWorkerFailure(error))}`
        );
      }
    }
    try {
      options.store.releaseWorkerLease(run.id, ownerId, lease.fencingToken);
    } catch {
      // A fenced worker cannot release a lease that has already moved to a newer owner.
    }
  }
}

function readReplayResponses(path: string | undefined): readonly string[] | undefined {
  if (path === undefined || path.length === 0) {
    return undefined;
  }
  const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error('Replay file must contain an array of recorded response strings.');
  }
  return value;
}

export async function workerMain(args = process.argv.slice(2)): Promise<void> {
  const [command, runId] = args;
  if ((command !== 'run' && command !== 'resume') || runId === undefined) {
    console.error('Usage: afterlife-worker <run|resume> <runId>');
    process.exitCode = 2;
    return;
  }

  const dbPath = resolve(
    process.env.AFTERLIFE_DB_PATH ?? join(process.cwd(), '.afterlife', 'afterlife.sqlite')
  );
  const artifactsRoot = resolve(
    process.env.AFTERLIFE_ARTIFACTS_DIR ?? join(dirname(dbPath), 'artifacts')
  );
  if (!existsSync(dirname(dbPath))) {
    process.exitCode = 1;
    throw new Error('The AFTERLIFE database directory does not exist.');
  }
  const store = new AfterlifeStore(dbPath);
  try {
    const leaseDurationMs = Number(process.env.AFTERLIFE_WORKER_LEASE_MS ?? 30_000);
    const replayResponses = readReplayResponses(process.env.AFTERLIFE_REPLAY_FILE);
    const result = await runAfterlifeWorker({
      store,
      runId,
      artifactsRoot,
      resume: command === 'resume',
      model: configuredModel(),
      ...(replayResponses === undefined ? {} : { replayResponses }),
      leaseDurationMs,
    });
    console.log(JSON.stringify(result));
    if (result.status === 'failed') {
      process.exitCode = 1;
    }
  } finally {
    store.close();
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  void workerMain();
}
