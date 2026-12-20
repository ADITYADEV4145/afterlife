import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import { compareCodeUnits } from '@afterlife/domain';
import {
  type ExperimentCaseAttemptRecord,
  type ExperimentCaseRecord,
  type ExperimentInvariantEvaluationRecord,
} from '@afterlife/storage';
import { initializeCheckoutDatabases, readCheckoutState } from '@afterlife/fixture-checkout';
import {
  CHECKOUT_CONTRACT,
  checkoutVariantSchema,
  type CheckoutBoundaryId,
  type CheckoutVariant,
} from './contract.js';
import { checkoutFixtureRevision, loadCheckoutFixtureManifest } from './fixture-manifest.js';
import { buildCoverageMatrix, type CoverageAttempt, type CoverageMatrix } from './coverage.js';
import {
  checkoutSnapshotSchema,
  evaluateCheckoutInvariants,
  type CheckoutSnapshot,
  type InvariantEvaluationRecord,
  type ExperimentOutcome,
} from './evaluation.js';
import { buildFailureGroupSummaries, type FailureGroupSummary } from './failures.js';
import { calculateExperimentCaseAttemptBudget } from './attempt-budget.js';
import {
  createCheckoutExperimentPlan,
  checkoutExperimentPlanSchema,
  orderPlanForChaos,
  minimumArtifactsForExperimentCase,
  type CheckoutExperimentPlan,
  type PlannedCheckoutCase,
} from './planner.js';
import { digestJson } from './canonical.js';
import {
  reconcileOrphanedFixtureProcesses,
  FixtureProcessError,
  type FixtureProcessErrorDetails,
  runFixtureRequest,
  shouldHoldBoundaryForRecoveryTest,
  TwoRequestBoundaryBarrier,
  type FixtureBoundaryDecision,
  type FixtureProcessRequest,
  type FixtureRequestRun,
} from './process-supervisor.js';

export interface RunCheckoutCampaignOptions {
  readonly store: AfterlifeStore;
  readonly artifactStore: RunArtifactStore;
  readonly plan: CheckoutExperimentPlan;
  readonly sourceRevision: string;
  readonly configurationHash: string;
  readonly runAttemptNumber: number;
  readonly ownerId: string;
  readonly workspaceRoot: string;
  readonly fixtureRoot?: string;
  readonly preferredCaseIds: readonly string[];
  readonly signal?: AbortSignal;
  readonly assertLease?: () => void;
  readonly now?: () => string;
  readonly deadlineAt?: number;
}

export interface CheckoutCampaignReport {
  readonly schemaVersion: 1;
  readonly campaignId: string;
  readonly runId: string;
  readonly variant: CheckoutVariant;
  readonly contractVersion: string;
  readonly fixtureRevision: string;
  readonly sourceRevision: string;
  readonly planId: string;
  readonly planDigest: string;
  readonly status: 'running' | 'completed' | 'failed';
  readonly matrix: CoverageMatrix;
  readonly cases: readonly {
    readonly experimentId: string;
    readonly caseDigest: string;
    readonly caseClass: PlannedCheckoutCase['caseClass'];
    readonly boundaryId: CheckoutBoundaryId | null;
    readonly status: ExperimentCaseRecord['status'];
    readonly outcome: ExperimentOutcome | null;
    readonly attempts: readonly {
      readonly attemptId: string;
      readonly attemptNumber: number;
      readonly status: ExperimentCaseAttemptRecord['status'];
      readonly outcome: ExperimentCaseAttemptRecord['outcome'];
      readonly artifactId: string | null;
      readonly artifactDigest: string | null;
      readonly observedBoundaryIds: readonly string[];
    }[];
  }[];
  readonly failures: readonly FailureGroupSummary[];
  readonly totals: {
    readonly experiments: number;
    readonly completedExperiments: number;
    readonly violatedExperiments: number;
    readonly inconclusiveExperiments: number;
    readonly unreachableExperiments: number;
    readonly attempts: number;
    readonly invariantViolations: number;
    readonly distinctFailureGroups: number;
    readonly infrastructureFailureGroups: number;
  };
}

interface SnapshotReference {
  readonly label: string;
  readonly artifactId: string;
  readonly logicalReference: string;
  readonly digestSha256: string;
  readonly snapshot: CheckoutSnapshot;
}

interface AttemptExecutionResult {
  readonly status: 'completed' | 'inconclusive' | 'infrastructure_error';
  readonly outcome: ExperimentOutcome;
  readonly terminalOutcome: 'completed' | 'rejected' | 'cancelled' | 'compensated' | 'incomplete';
  readonly recoveryCompleted: boolean;
  readonly evaluations: readonly InvariantEvaluationRecord[];
  readonly observedBoundaryIds: readonly CheckoutBoundaryId[];
  readonly snapshots: readonly SnapshotReference[];
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly database?: 'app' | 'ledger';
  readonly operation?: string;
  readonly sqliteErrorCode?: number;
  readonly sqliteErrorString?: string;
  readonly unreachableBoundary?: CheckoutBoundaryId;
}

function timestamp(options: RunCheckoutCampaignOptions): string {
  return options.now?.() ?? new Date().toISOString();
}

function assertPathWithin(root: string, candidate: string): void {
  const path = relative(root, candidate);
  if (path === '' || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new Error('Experiment workspace path is outside the configured local workspace root.');
  }
}

function stringValue(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') {
    throw new Error(`Fixture state field ${key} is not a string.`);
  }
  return value;
}

function numberValue(row: Record<string, unknown>, key: string): number {
  const value = Number(row[key]);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Fixture state field ${key} is not a safe integer.`);
  }
  return value;
}

function snapshotFromFixture(input: {
  readonly attemptDirectory: string;
  readonly experiment: PlannedCheckoutCase;
  readonly attemptId: string;
  readonly fixtureRevision: string;
  readonly variant: CheckoutVariant;
  readonly currentBoundary: string | null;
  readonly complete: boolean;
}): CheckoutSnapshot {
  const raw = readCheckoutState({
    appDatabasePath: join(input.attemptDirectory, 'app.sqlite'),
    ledgerDatabasePath: join(input.attemptDirectory, 'ledger.sqlite'),
  });
  return checkoutSnapshotSchema.parse({
    snapshotVersion: 1,
    fixtureId: 'checkout',
    variant: input.variant,
    fixtureRevision: input.fixtureRevision,
    experimentId: input.experiment.experimentId,
    attemptId: input.attemptId,
    seed: input.experiment.seed,
    logicalIntentIds: [...raw.logicalIntentIds],
    requests: raw.requests.map((row) => ({
      requestId: stringValue(row, 'requestId'),
      intentId: stringValue(row, 'intentId'),
      customerId: stringValue(row, 'customerId'),
      sku: stringValue(row, 'sku'),
      quantity: numberValue(row, 'quantity'),
      status: stringValue(row, 'status'),
      createdAt: stringValue(row, 'createdAt'),
      completedAt: row.completedAt === null ? null : stringValue(row, 'completedAt'),
      response: row.response,
    })),
    payments: raw.payments.map((row) => ({
      paymentOperationId: stringValue(row, 'paymentOperationId'),
      idempotencyKey: stringValue(row, 'idempotencyKey'),
      intentId: stringValue(row, 'intentId'),
      requestId: stringValue(row, 'requestId'),
      customerId: stringValue(row, 'customerId'),
      amountMinor: numberValue(row, 'amountMinor'),
      currency: stringValue(row, 'currency'),
      status: stringValue(row, 'status'),
      createdAt: stringValue(row, 'createdAt'),
    })),
    orders: raw.orders.map((row) => ({
      orderId: stringValue(row, 'orderId'),
      intentId: stringValue(row, 'intentId'),
      requestId: stringValue(row, 'requestId'),
      customerId: stringValue(row, 'customerId'),
      sku: stringValue(row, 'sku'),
      quantity: numberValue(row, 'quantity'),
      amountMinor: numberValue(row, 'amountMinor'),
      status: stringValue(row, 'status'),
      createdAt: stringValue(row, 'createdAt'),
    })),
    inventory: raw.inventory.map((row) => ({
      sku: stringValue(row, 'sku'),
      initialUnits: numberValue(row, 'initialUnits'),
      availableUnits: numberValue(row, 'availableUnits'),
      committedUnits: numberValue(row, 'committedUnits'),
      discardedUnits: numberValue(row, 'discardedUnits'),
      restockedUnits: numberValue(row, 'restockedUnits'),
    })),
    confirmations: raw.confirmations.map((row) => ({
      confirmationId: stringValue(row, 'confirmationId'),
      intentId: stringValue(row, 'intentId'),
      orderId: stringValue(row, 'orderId'),
      requestId: stringValue(row, 'requestId'),
      status: stringValue(row, 'status'),
      createdAt: stringValue(row, 'createdAt'),
    })),
    compensations: raw.compensations.map((row) => ({
      compensationId: stringValue(row, 'compensationId'),
      intentId: stringValue(row, 'intentId'),
      paymentOperationId: stringValue(row, 'paymentOperationId'),
      amountMinor: numberValue(row, 'amountMinor'),
      status: stringValue(row, 'status'),
      reason: stringValue(row, 'reason'),
      createdAt: stringValue(row, 'createdAt'),
    })),
    operationSequence: raw.operationSequence.map((row) => ({
      sequence: numberValue(row, 'sequence'),
      intentId: stringValue(row, 'intentId'),
      requestId: stringValue(row, 'requestId'),
      kind: stringValue(row, 'kind'),
      boundaryId: row.boundaryId === null ? null : stringValue(row, 'boundaryId'),
      createdAt: stringValue(row, 'createdAt'),
    })),
    currentBoundary: input.currentBoundary,
    capturedAt: new Date().toISOString(),
    complete: input.complete,
  });
}

function createAttemptDirectory(
  workspaceRoot: string,
  runId: string,
  experimentId: string,
  attemptId: string
): string {
  const root = resolve(workspaceRoot);
  const attemptDirectory = resolve(root, runId, experimentId, attemptId);
  assertPathWithin(root, attemptDirectory);
  mkdirSync(attemptDirectory, { recursive: true, mode: 0o700 });
  return attemptDirectory;
}

function requestId(attemptId: string, index: number): string {
  return `request_${digestJson({ attemptId, index }).slice(0, 32)}`;
}

function intentId(experiment: PlannedCheckoutCase, index = 0): string {
  return `intent_${digestJson({ experimentId: experiment.experimentId, seed: experiment.seed, index }).slice(0, 32)}`;
}

function customerId(experiment: PlannedCheckoutCase, index = 0): string {
  return `customer_${digestJson({ experimentId: experiment.experimentId, seed: experiment.seed, index }).slice(0, 24)}`;
}

function caseTerminalOutcome(
  experiment: PlannedCheckoutCase
): AttemptExecutionResult['terminalOutcome'] {
  if (experiment.scenario === 'rejected_insufficient_inventory') return 'rejected';
  if (experiment.scenario === 'cancel_before_payment') return 'cancelled';
  return 'completed';
}

function finalOutcome(
  evaluations: readonly InvariantEvaluationRecord[],
  infrastructureError: boolean
): ExperimentOutcome {
  if (infrastructureError) return 'inconclusive';
  if (evaluations.some((entry) => entry.outcome === 'violated')) return 'violated';
  if (evaluations.some((entry) => entry.outcome === 'inconclusive')) return 'inconclusive';
  return 'passed';
}

function finalCaseStatus(
  result: AttemptExecutionResult,
  completedRepetitions: number,
  targetRepetitions: number
): Extract<
  ExperimentCaseRecord['status'],
  'running' | 'completed' | 'inconclusive' | 'unreachable' | 'infrastructure_error'
> {
  if (result.unreachableBoundary !== undefined) return 'unreachable';
  if (result.status === 'infrastructure_error') return 'infrastructure_error';
  if (result.outcome === 'inconclusive') return 'inconclusive';
  return completedRepetitions < targetRepetitions ? 'running' : 'completed';
}

function evaluationRows(
  attemptId: string,
  evaluations: readonly InvariantEvaluationRecord[]
): ExperimentInvariantEvaluationRecord[] {
  return evaluations.map((evaluation) => ({
    evaluationId: digestJson({ attemptId, invariantId: evaluation.invariantId }),
    attemptId,
    invariantId: evaluation.invariantId,
    outcome: evaluation.outcome,
    payload: evaluation as unknown as Record<string, unknown>,
  }));
}

function removeCaseSensitiveDetails(message: string, attemptDirectory: string): string {
  return message.replaceAll(attemptDirectory, '[attempt]').slice(0, 300);
}

function attemptResultFromRecord(
  attempt: ExperimentCaseAttemptRecord
): AttemptExecutionResult | null {
  if (attempt.resultJson === null) return null;
  const result = attempt.resultJson;
  const evaluations = Array.isArray(result.evaluations)
    ? (result.evaluations as InvariantEvaluationRecord[])
    : [];
  const snapshots = Array.isArray(result.snapshots)
    ? (result.snapshots as SnapshotReference[])
    : [];
  const observed = Array.isArray(result.observedBoundaryIds)
    ? result.observedBoundaryIds.filter(
        (value): value is CheckoutBoundaryId => typeof value === 'string'
      )
    : [];
  const terminal = result.terminalOutcome;
  const terminalOutcome =
    terminal === 'rejected' ||
    terminal === 'cancelled' ||
    terminal === 'compensated' ||
    terminal === 'incomplete'
      ? terminal
      : 'completed';
  return {
    status:
      attempt.status === 'infrastructure_error'
        ? 'infrastructure_error'
        : attempt.status === 'inconclusive'
          ? 'inconclusive'
          : 'completed',
    outcome: attempt.outcome ?? 'inconclusive',
    terminalOutcome,
    recoveryCompleted: result.recoveryCompleted === true,
    evaluations,
    observedBoundaryIds: observed,
    snapshots,
    ...(typeof result.errorCode === 'string' ? { errorCode: result.errorCode } : {}),
    ...(typeof result.errorMessage === 'string' ? { errorMessage: result.errorMessage } : {}),
    ...(result.database === 'app' || result.database === 'ledger'
      ? { database: result.database }
      : {}),
    ...(typeof result.operation === 'string' ? { operation: result.operation } : {}),
    ...(typeof result.sqliteErrorCode === 'number'
      ? { sqliteErrorCode: result.sqliteErrorCode }
      : {}),
    ...(typeof result.sqliteErrorString === 'string'
      ? { sqliteErrorString: result.sqliteErrorString }
      : {}),
  };
}

async function executeAttempt(
  options: RunCheckoutCampaignOptions,
  experiment: PlannedCheckoutCase,
  attempt: ExperimentCaseAttemptRecord
): Promise<AttemptExecutionResult> {
  const attemptDirectory = createAttemptDirectory(
    options.workspaceRoot,
    options.plan.runId,
    experiment.experimentId,
    attempt.attemptId
  );
  const appDatabasePath = join(attemptDirectory, 'app.sqlite');
  const ledgerDatabasePath = join(attemptDirectory, 'ledger.sqlite');
  initializeCheckoutDatabases({ appDatabasePath, ledgerDatabasePath });

  const snapshots: SnapshotReference[] = [];
  const observedBoundaries = new Set<CheckoutBoundaryId>();
  let recoveryCompleted = false;
  let snapshotSequence = 0;
  let infrastructureDiagnostics: FixtureProcessErrorDetails | undefined;
  const writeSnapshot = (
    label: string,
    currentBoundary: string | null,
    complete: boolean
  ): CheckoutSnapshot => {
    options.assertLease?.();
    if (
      options.store.listArtifacts(options.plan.runId).length >=
      options.plan.budget.maxRetainedArtifacts
    ) {
      throw new Error('retained_artifact_budget_exhausted');
    }
    const snapshot = snapshotFromFixture({
      attemptDirectory,
      experiment,
      attemptId: attempt.attemptId,
      fixtureRevision: options.plan.fixtureRevision,
      variant: options.plan.variant,
      currentBoundary,
      complete,
    });
    const artifact = options.artifactStore.write({
      runId: options.plan.runId,
      name: `experiment-${experiment.experimentId.slice(0, 12)}-${attempt.attemptId.slice(0, 12)}-snapshot-${snapshotSequence.toString().padStart(3, '0')}`,
      contentType: 'application/json',
      bytes: Buffer.from(JSON.stringify({ label, snapshot })),
      correlationId: options.plan.runId,
      sourceRevision: options.sourceRevision,
      configurationHash: options.configurationHash,
      executionMode: 'fixture_test',
      attemptNumber: options.runAttemptNumber,
    });
    options.assertLease?.();
    const reference: SnapshotReference = {
      label,
      artifactId: artifact.id,
      logicalReference: artifact.logicalReference,
      digestSha256: artifact.digestSha256,
      snapshot,
    };
    snapshots.push(reference);
    options.store.appendExperimentCaseEvent({
      eventId: randomUUID(),
      attemptId: attempt.attemptId,
      occurredAt: snapshot.capturedAt,
      eventType: 'snapshot_captured',
      payload: {
        label,
        artifactId: artifact.id,
        logicalReference: artifact.logicalReference,
        digestSha256: artifact.digestSha256,
      },
    });
    snapshotSequence += 1;
    return snapshot;
  };

  writeSnapshot('initial', null, false);
  const normalQuantity = 1;
  let requestSequence = 0;
  let lastBoundary: string | null = null;
  const attemptDeadline = Math.min(
    Date.now() + options.plan.budget.maxExperimentDurationMs,
    options.deadlineAt ?? Number.MAX_SAFE_INTEGER
  );
  const barrier =
    experiment.caseClass === 'concurrent_double_submit' ||
    experiment.scenario === 'independent_intents'
      ? new TwoRequestBoundaryBarrier()
      : null;

  const makeRequest = (
    intentIndex = 0,
    scenario = experiment.scenario,
    quantity = normalQuantity
  ): FixtureProcessRequest => ({
    variant: options.plan.variant,
    experimentId: experiment.experimentId,
    attemptId: attempt.attemptId,
    attemptDirectory,
    appDatabasePath,
    ledgerDatabasePath,
    intentId: intentId(experiment, intentIndex),
    requestId: requestId(attempt.attemptId, requestSequence++),
    customerId: customerId(experiment, intentIndex),
    sku: 'synthetic-widget',
    quantity,
    scenario:
      scenario === 'cancel_before_payment'
        ? 'cancel_before_payment'
        : scenario === 'rejected_insufficient_inventory'
          ? 'rejected_insufficient_inventory'
          : scenario === 'independent_intents'
            ? 'independent_intents'
            : scenario === 'single_intent_duplicate'
              ? 'single_intent_duplicate'
              : 'normal_success',
  });

  const runRequest = async (
    request: FixtureProcessRequest,
    requestIndex: number,
    isRecovery: boolean,
    interruptBoundary: CheckoutBoundaryId | null
  ) =>
    runFixtureRequest({
      store: options.store,
      runId: options.plan.runId,
      attempt,
      ownerId: options.ownerId,
      request,
      ...(options.fixtureRoot === undefined ? {} : { fixtureRoot: options.fixtureRoot }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      maxDurationMs: Math.max(
        1,
        Math.min(
          options.plan.budget.maxExperimentDurationMs,
          attemptDeadline - Date.now(),
          isRecovery ? CHECKOUT_CONTRACT.maximumRecoveryDurationMs : Number.MAX_SAFE_INTEGER
        )
      ),
      onStarted: async () => {
        if (isRecovery) {
          writeSnapshot('after_restart', lastBoundary, false);
        }
      },
      onBoundary: async (boundary, observedAt, pid): Promise<FixtureBoundaryDecision> => {
        options.assertLease?.();
        if (options.signal?.aborted) {
          return 'interrupt';
        }
        observedBoundaries.add(boundary);
        lastBoundary = boundary;
        writeSnapshot(`boundary:${requestIndex}:${boundary}`, boundary, false);
        if (await shouldHoldBoundaryForRecoveryTest(experiment.experimentId, boundary)) {
          return 'interrupt';
        }
        if (interruptBoundary === boundary) {
          return 'interrupt';
        }
        if (barrier !== null && boundary === 'before_payment_commit') {
          await barrier.arrive(requestIndex);
        }
        options.store.appendExperimentCaseEvent({
          eventId: randomUUID(),
          attemptId: attempt.attemptId,
          occurredAt: observedAt,
          eventType: 'supervisor_continued_fixture',
          payload: { boundaryId: boundary, pid },
        });
        return 'continue';
      },
    });

  const runSynchronizedRequests = async (
    requests: readonly FixtureProcessRequest[]
  ): Promise<[FixtureRequestRun, FixtureRequestRun]> => {
    if (barrier === null || requests.length !== 2) {
      throw new Error('The registered two-request schedule is unavailable.');
    }
    const requestRuns = requests.map((request, index) =>
      runRequest(request, index, false, null).catch((error: unknown) => {
        barrier.fail(error);
        throw error;
      })
    );
    const allRequestRuns = Promise.all(requestRuns);
    void allRequestRuns.catch(() => undefined);
    try {
      await barrier.waitForBoth();
      const first = await requestRuns[0]!;
      barrier.releaseSecond();
      const second = await requestRuns[1]!;
      return [first, second];
    } catch (error) {
      barrier.fail(error);
      throw error;
    }
  };

  let terminalOutcome = caseTerminalOutcome(experiment);
  let infrastructureError: string | undefined;
  let unreachableBoundary: CheckoutBoundaryId | undefined;
  try {
    if (experiment.caseClass === 'controlled_interruption') {
      const targetBoundary = experiment.boundaryId;
      if (targetBoundary === null) {
        throw new Error('Controlled interruption plan entry is missing its declared boundary.');
      }
      const first = await runRequest(makeRequest(), 0, false, targetBoundary);
      if (first.interruptedAt !== targetBoundary) {
        unreachableBoundary = targetBoundary;
      } else {
        writeSnapshot('after_interruption', targetBoundary, false);
        const recovery = await runRequest(makeRequest(0), 1, true, null);
        if (recovery.response === null) {
          throw new Error('Recovery request did not produce a terminal response.');
        }
        recoveryCompleted = true;
        writeSnapshot('after_retry', null, true);
      }
    } else if (experiment.caseClass === 'sequential_duplicate') {
      const first = await runRequest(makeRequest(), 0, false, null);
      if (first.response === null) {
        throw new Error('First sequential request did not produce a terminal response.');
      }
      writeSnapshot('after_first_request', null, false);
      const duplicate = await runRequest(makeRequest(), 1, false, null);
      if (duplicate.response === null) {
        throw new Error('Sequential duplicate request did not produce a terminal response.');
      }
      writeSnapshot('after_retry', null, true);
    } else if (experiment.caseClass === 'concurrent_double_submit') {
      const outcomes = await runSynchronizedRequests([makeRequest(), makeRequest()]);
      if (outcomes.some((outcome) => outcome.response === null)) {
        throw new Error('Concurrent double-submit did not produce two terminal responses.');
      }
      writeSnapshot('after_retry', null, true);
    } else if (experiment.scenario === 'independent_intents') {
      const outcomes = await runSynchronizedRequests([makeRequest(0), makeRequest(1)]);
      if (outcomes.some((entry) => entry.response === null)) {
        throw new Error('Independent checkout requests did not produce terminal responses.');
      }
      writeSnapshot('after_retry', null, true);
    } else {
      const quantity = experiment.scenario === 'rejected_insufficient_inventory' ? 21 : 1;
      const outcome = await runRequest(
        makeRequest(0, experiment.scenario, quantity),
        0,
        false,
        null
      );
      if (outcome.response === null) {
        throw new Error('Control fixture request did not produce a terminal response.');
      }
      writeSnapshot('after_retry', null, true);
    }
  } catch (error) {
    infrastructureError =
      error instanceof Error
        ? removeCaseSensitiveDetails(error.message, attemptDirectory)
        : 'fixture_process_error';
    if (error instanceof FixtureProcessError) {
      infrastructureDiagnostics = {
        ...(error.database === undefined ? {} : { database: error.database }),
        ...(error.operation === undefined ? {} : { operation: error.operation }),
        ...(error.sqliteErrorCode === undefined ? {} : { sqliteErrorCode: error.sqliteErrorCode }),
        ...(error.sqliteErrorString === undefined
          ? {}
          : { sqliteErrorString: error.sqliteErrorString }),
      };
    }
    terminalOutcome = 'incomplete';
    try {
      writeSnapshot('after_infrastructure_error', lastBoundary, false);
    } catch {
      // The original failure is retained; an unavailable snapshot is reflected in evidence quality.
    }
  }

  const settledSnapshot = writeSnapshot(
    'settled',
    lastBoundary,
    infrastructureError === undefined &&
      unreachableBoundary === undefined &&
      (experiment.caseClass !== 'controlled_interruption' || recoveryCompleted)
  );
  const evidenceReferences = snapshots.map((snapshot) => snapshot.logicalReference);
  const evaluations = evaluateCheckoutInvariants({
    contractVersion: CHECKOUT_CONTRACT.version,
    experiment,
    attemptId: attempt.attemptId,
    snapshot: settledSnapshot,
    terminalOutcome,
    deadlineElapsed: infrastructureError === undefined && unreachableBoundary === undefined,
    ...(infrastructureError === undefined ? {} : { infrastructureError }),
    evidenceReferences,
  });
  const outcome = finalOutcome(evaluations, infrastructureError !== undefined);
  const status =
    infrastructureError !== undefined
      ? 'infrastructure_error'
      : outcome === 'inconclusive'
        ? 'inconclusive'
        : 'completed';
  const observedBoundaryIds = [...observedBoundaries];
  const result: AttemptExecutionResult = {
    status,
    outcome,
    terminalOutcome,
    recoveryCompleted,
    evaluations,
    observedBoundaryIds,
    snapshots,
    ...(infrastructureError === undefined
      ? {}
      : {
          errorCode: 'fixture_process_error',
          errorMessage: infrastructureError,
          ...infrastructureDiagnostics,
        }),
    ...(unreachableBoundary === undefined ? {} : { unreachableBoundary }),
  };
  return result;
}

function persistAttemptResult(
  options: RunCheckoutCampaignOptions,
  experiment: PlannedCheckoutCase,
  attempt: ExperimentCaseAttemptRecord,
  result: AttemptExecutionResult,
  completedRepetitions: number
): void {
  options.store.appendExperimentCaseEvent({
    eventId: randomUUID(),
    attemptId: attempt.attemptId,
    occurredAt: timestamp(options),
    eventType: 'experiment_attempt_evaluated',
    payload: {
      outcome: result.outcome,
      status: result.status,
      invariantOutcomes: result.evaluations.map(({ invariantId, outcome }) => ({
        invariantId,
        outcome,
      })),
    },
  });
  const events = options.store.listExperimentCaseEvents(attempt.attemptId);
  const bundleBytes = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      fixtureId: 'checkout',
      variant: options.plan.variant,
      contractVersion: options.plan.contractVersion,
      fixtureRevision: options.plan.fixtureRevision,
      sourceRevision: options.sourceRevision,
      planDigest: options.plan.planDigest,
      experiment,
      attempt: {
        attemptId: attempt.attemptId,
        attemptNumber: attempt.attemptNumber,
        status: result.status,
        outcome: result.outcome,
        terminalOutcome: result.terminalOutcome,
        recoveryCompleted: result.recoveryCompleted,
        observedBoundaryIds: result.observedBoundaryIds,
        errorCode: result.errorCode ?? null,
        errorMessage: result.errorMessage ?? null,
        database: result.database ?? null,
        operation: result.operation ?? null,
        sqliteErrorCode: result.sqliteErrorCode ?? null,
        sqliteErrorString: result.sqliteErrorString ?? null,
      },
      snapshots: result.snapshots.map(({ snapshot: _snapshot, ...reference }) => reference),
      evaluations: result.evaluations,
      events,
    })
  );
  let bundleArtifactId: string | null = null;
  let bundleDigest: string | null = null;
  if (
    options.store.listArtifacts(options.plan.runId).length <
    options.plan.budget.maxRetainedArtifacts
  ) {
    const artifact = options.artifactStore.write({
      runId: options.plan.runId,
      name: `experiment-${experiment.experimentId.slice(0, 12)}-${attempt.attemptId.slice(0, 12)}-evidence`,
      contentType: 'application/json',
      bytes: bundleBytes,
      correlationId: options.plan.runId,
      sourceRevision: options.sourceRevision,
      configurationHash: options.configurationHash,
      executionMode: 'fixture_test',
      attemptNumber: options.runAttemptNumber,
    });
    bundleArtifactId = artifact.id;
    bundleDigest = artifact.digestSha256;
  }
  const snapshotReferences = result.snapshots.map(
    ({ snapshot: _snapshot, ...reference }) => reference
  );
  const resultJson: Record<string, unknown> = {
    outcome: result.outcome,
    status: result.status,
    terminalOutcome: result.terminalOutcome,
    recoveryCompleted: result.recoveryCompleted,
    observedBoundaryIds: result.observedBoundaryIds,
    snapshots: snapshotReferences,
    evaluations: result.evaluations,
    evidenceReferences: [
      ...snapshotReferences.map((reference) => reference.logicalReference),
      ...(bundleArtifactId === null ? [] : [`artifact:${bundleArtifactId}`]),
    ],
    evidenceQuality:
      result.status === 'completed' && result.snapshots.length >= 2 ? 'complete' : 'partial',
    errorCode: result.errorCode ?? null,
    errorMessage: result.errorMessage ?? null,
    database: result.database ?? null,
    operation: result.operation ?? null,
    sqliteErrorCode: result.sqliteErrorCode ?? null,
    sqliteErrorString: result.sqliteErrorString ?? null,
    unreachableBoundary: result.unreachableBoundary ?? null,
    evidenceArtifactId: bundleArtifactId,
    evidenceArtifactDigest: bundleDigest,
  };
  const targetRepetitions = options.plan.budget.maxRepetitions;
  const nextCompletedRepetitions =
    completedRepetitions +
    (result.status === 'completed' || result.status === 'inconclusive' ? 1 : 0);
  const finalStatus = finalCaseStatus(result, nextCompletedRepetitions, targetRepetitions);
  const attemptStatus = result.unreachableBoundary !== undefined ? 'inconclusive' : result.status;
  const evaluationRecords = evaluationRows(attempt.attemptId, result.evaluations);
  options.store.completeExperimentCaseAttempt({
    attemptId: attempt.attemptId,
    experimentId: experiment.experimentId,
    ownerId: options.ownerId,
    status: attemptStatus,
    outcome: result.outcome === 'not_applicable' ? 'inconclusive' : result.outcome,
    finishedAt: timestamp(options),
    resultJson,
    artifactId: bundleArtifactId,
    artifactDigest: bundleDigest,
    evaluations: evaluationRecords,
    finalCaseStatus: finalStatus,
  });
}

function storePlan(options: RunCheckoutCampaignOptions): void {
  const now = timestamp(options);
  const existing = options.store.getExperimentCampaignForRun(options.plan.runId);
  if (existing !== null) {
    if (
      existing.planDigest !== options.plan.planDigest ||
      existing.contractVersion !== options.plan.contractVersion ||
      existing.fixtureRevision !== options.plan.fixtureRevision
    ) {
      throw new Error(
        'Persisted campaign plan, contract or fixture revision does not match resume input.'
      );
    }
  } else {
    options.store.saveExperimentCampaign({
      id: options.plan.runId,
      runId: options.plan.runId,
      fixtureId: 'checkout',
      variant: options.plan.variant,
      contractVersion: options.plan.contractVersion,
      fixtureRevision: options.plan.fixtureRevision,
      planDigest: options.plan.planDigest,
      planJson: options.plan as unknown as Record<string, unknown>,
      status: 'planned',
      createdAt: now,
      updatedAt: now,
    });
  }
  for (const entry of options.plan.cases) {
    options.store.saveExperimentCase({
      experimentId: entry.experimentId,
      campaignId: options.plan.runId,
      runId: options.plan.runId,
      caseDigest: entry.caseDigest,
      caseClass: entry.caseClass,
      boundaryId: entry.boundaryId,
      status: 'planned',
      planJson: entry as unknown as Record<string, unknown>,
      activeAttemptId: null,
      createdAt: now,
      updatedAt: now,
    });
  }
}

function aggregateFailures(
  options: RunCheckoutCampaignOptions,
  cases: readonly PlannedCheckoutCase[],
  attempts: readonly ExperimentCaseAttemptRecord[]
): FailureGroupSummary[] {
  const persistedEvaluations = options.store.listExperimentInvariantEvaluations(options.plan.runId);
  const evaluations = persistedEvaluations.map(
    (entry) => entry.payload as unknown as InvariantEvaluationRecord
  );
  const attemptTimes = new Map(
    attempts.map((attempt) => [attempt.attemptId, attempt.finishedAt ?? attempt.startedAt])
  );
  const evidenceQualityByAttempt = new Map<string, 'complete' | 'partial' | 'insufficient'>();
  const evidenceReferencesByAttempt = new Map<string, readonly string[]>();
  for (const attempt of attempts) {
    const result = attempt.resultJson;
    const quality = result?.evidenceQuality;
    evidenceQualityByAttempt.set(
      attempt.attemptId,
      quality === 'complete' || quality === 'partial' ? quality : 'insufficient'
    );
    const refs = result?.evidenceReferences;
    evidenceReferencesByAttempt.set(
      attempt.attemptId,
      Array.isArray(refs) ? refs.filter((ref): ref is string => typeof ref === 'string') : []
    );
  }
  const summaries = buildFailureGroupSummaries({
    evaluations,
    cases,
    attemptTimes,
    sourceRevision: options.sourceRevision,
    evidenceQualityByAttempt,
    evidenceReferencesByAttempt,
  });
  for (const summary of summaries) {
    options.store.saveExperimentFailureGroup({
      fingerprint: summary.fingerprint,
      campaignId: options.plan.runId,
      failureKind: summary.kind,
      invariantId: summary.invariantId ?? null,
      firstObservedAt: summary.firstObservedAt,
      mostRecentlyObservedAt: summary.mostRecentlyObservedAt,
      attemptCount: summary.attemptCount,
      violationCount: summary.violationCount,
      reproductionRate: summary.reproductionRate,
      classification: summary.classification,
      evidenceQuality: summary.evidenceQuality,
      sourceRevision: summary.sourceRevision,
      payload: summary as unknown as Record<string, unknown>,
    });
  }
  const casesById = new Map(cases.map((entry) => [entry.experimentId, entry]));
  const infrastructureGroups = new Map<
    string,
    {
      readonly caseEntry: PlannedCheckoutCase;
      readonly code: string;
      attempts: ExperimentCaseAttemptRecord[];
    }
  >();
  for (const attempt of attempts.filter((entry) => entry.status === 'infrastructure_error')) {
    const caseEntry = casesById.get(attempt.experimentId);
    if (caseEntry === undefined) continue;
    const result = attempt.resultJson ?? {};
    const code = typeof result.errorCode === 'string' ? result.errorCode : 'fixture_process_error';
    const fingerprint = digestJson({
      fixtureId: 'checkout',
      kind: 'infrastructure',
      code,
      caseDigest: caseEntry.caseDigest,
    });
    const group = infrastructureGroups.get(fingerprint);
    if (group === undefined) {
      infrastructureGroups.set(fingerprint, { caseEntry, code, attempts: [attempt] });
    } else {
      group.attempts.push(attempt);
    }
  }
  for (const [fingerprint, group] of infrastructureGroups) {
    const allAttempts = attempts
      .filter(
        (attempt) =>
          attempt.experimentId === group.caseEntry.experimentId &&
          attempt.status !== 'interrupted' &&
          attempt.status !== 'claimed'
      )
      .sort((left, right) => compareCodeUnits(left.attemptId, right.attemptId));
    const failedAttempts = group.attempts.sort(
      (left, right) =>
        compareCodeUnits(left.startedAt, right.startedAt) ||
        compareCodeUnits(left.attemptId, right.attemptId)
    );
    const firstAttempt = failedAttempts[0];
    const lastAttempt = failedAttempts.at(-1);
    if (firstAttempt === undefined || lastAttempt === undefined) continue;
    const firstResult = firstAttempt.resultJson ?? {};
    const lastResult = lastAttempt.resultJson ?? {};
    const reproductionRate =
      allAttempts.length === 0 ? 0 : failedAttempts.length / allAttempts.length;
    const classification =
      failedAttempts.length === allAttempts.length && allAttempts.length >= 2
        ? 'reproducible'
        : failedAttempts.length < allAttempts.length
          ? 'intermittent'
          : 'unconfirmed';
    const reproductionConfiguration = {
      caseDigest: group.caseEntry.caseDigest,
      scenario: group.caseEntry.scenario,
      boundaryId: group.caseEntry.boundaryId,
      seed: group.caseEntry.seed,
    };
    const firstObservedAt = firstAttempt.finishedAt ?? firstAttempt.startedAt;
    const mostRecentlyObservedAt = lastAttempt.finishedAt ?? lastAttempt.startedAt;
    const attemptIds = allAttempts.map((attempt) => attempt.attemptId);
    const evidenceReferences = [
      ...new Set(
        allAttempts.flatMap((attempt) => {
          const refs = attempt.resultJson?.evidenceReferences;
          return Array.isArray(refs)
            ? refs.filter((ref): ref is string => typeof ref === 'string')
            : [];
        })
      ),
    ].sort(compareCodeUnits);
    options.store.saveExperimentFailureGroup({
      fingerprint,
      campaignId: options.plan.runId,
      failureKind: 'infrastructure',
      invariantId: null,
      firstObservedAt,
      mostRecentlyObservedAt,
      attemptCount: allAttempts.length,
      violationCount: failedAttempts.length,
      reproductionRate,
      classification,
      evidenceQuality: 'partial',
      sourceRevision: options.sourceRevision,
      payload: {
        fingerprint,
        kind: 'infrastructure',
        firstObservedAt,
        mostRecentlyObservedAt,
        attemptCount: allAttempts.length,
        violationCount: failedAttempts.length,
        reproductionRate,
        classification,
        evidenceQuality: 'partial',
        errorCode: group.code,
        database: typeof firstResult.database === 'string' ? firstResult.database : null,
        operation: typeof firstResult.operation === 'string' ? firstResult.operation : null,
        sqliteErrorCode:
          typeof firstResult.sqliteErrorCode === 'number' ? firstResult.sqliteErrorCode : null,
        sqliteErrorString:
          typeof firstResult.sqliteErrorString === 'string' ? firstResult.sqliteErrorString : null,
        sourceRevision: options.sourceRevision,
        reproductionConfiguration,
        reproductionConfigurations: [reproductionConfiguration],
        attemptIds,
        firstObservation: {
          attemptId: firstAttempt.attemptId,
          errorCode: group.code,
          message: typeof firstResult.errorMessage === 'string' ? firstResult.errorMessage : null,
          database: typeof firstResult.database === 'string' ? firstResult.database : null,
          operation: typeof firstResult.operation === 'string' ? firstResult.operation : null,
          sqliteErrorCode:
            typeof firstResult.sqliteErrorCode === 'number' ? firstResult.sqliteErrorCode : null,
          sqliteErrorString:
            typeof firstResult.sqliteErrorString === 'string'
              ? firstResult.sqliteErrorString
              : null,
        },
        lastObservation: {
          attemptId: lastAttempt.attemptId,
          errorCode: group.code,
          message: typeof lastResult.errorMessage === 'string' ? lastResult.errorMessage : null,
          database: typeof lastResult.database === 'string' ? lastResult.database : null,
          operation: typeof lastResult.operation === 'string' ? lastResult.operation : null,
          sqliteErrorCode:
            typeof lastResult.sqliteErrorCode === 'number' ? lastResult.sqliteErrorCode : null,
          sqliteErrorString:
            typeof lastResult.sqliteErrorString === 'string' ? lastResult.sqliteErrorString : null,
        },
        evidenceReferences,
      },
    });
  }
  return options.store
    .listExperimentFailureGroups(options.plan.runId)
    .map((record) => record.payload as unknown as FailureGroupSummary);
}

export function buildCheckoutCampaignReport(
  options: RunCheckoutCampaignOptions,
  plan: CheckoutExperimentPlan = options.plan
): CheckoutCampaignReport {
  const persistedCases = options.store.listExperimentCases(options.plan.runId);
  const persistedAttempts = persistedCases.flatMap((experimentCase) =>
    options.store.listExperimentCaseAttempts(experimentCase.experimentId)
  );
  const evaluations = options.store.listExperimentInvariantEvaluations(options.plan.runId);
  const planCasesById = new Map(plan.cases.map((entry) => [entry.experimentId, entry]));
  const attemptsForCoverage: CoverageAttempt[] = persistedAttempts.map((attempt) => {
    const result = attempt.resultJson ?? {};
    const plannedCase = planCasesById.get(attempt.experimentId);
    if (plannedCase === undefined) {
      throw new Error(`Persisted attempt is not part of the pinned plan: ${attempt.experimentId}`);
    }
    const observed = Array.isArray(result.observedBoundaryIds)
      ? result.observedBoundaryIds.filter(
          (boundary): boundary is string => typeof boundary === 'string'
        )
      : [];
    const invariantOutcomes = evaluations
      .filter((evaluation) => evaluation.attemptId === attempt.attemptId)
      .map((evaluation) => evaluation.outcome);
    return {
      experimentId: attempt.experimentId,
      caseClass: plannedCase.caseClass,
      status:
        attempt.status === 'completed'
          ? 'completed'
          : attempt.status === 'interrupted'
            ? 'interrupted'
            : attempt.status === 'infrastructure_error'
              ? 'infrastructure_error'
              : 'inconclusive',
      outcome: attempt.outcome ?? 'inconclusive',
      recoveryCompleted: result.recoveryCompleted === true,
      observedBoundaryIds: observed,
      invariantOutcomes,
    };
  });
  const matrix = buildCoverageMatrix({
    declaredBoundaries: CHECKOUT_CONTRACT.boundaries,
    cases: plan.cases,
    caseStatuses: persistedCases.map(({ experimentId, status }) => ({ experimentId, status })),
    attempts: attemptsForCoverage,
  });
  const attemptResultById = new Map(
    persistedAttempts.map((attempt) => [attempt.attemptId, attemptResultFromRecord(attempt)])
  );
  const caseResults = persistedCases.map((experimentCase) => {
    const attempts = options.store.listExperimentCaseAttempts(experimentCase.experimentId);
    const resultOutcomes = attempts
      .filter((attempt) => attempt.status !== 'interrupted')
      .map((attempt) => attempt.outcome)
      .filter(
        (outcome): outcome is Exclude<ExperimentOutcome, 'not_applicable'> => outcome !== null
      );
    const outcome: ExperimentOutcome | null = resultOutcomes.includes('violated')
      ? 'violated'
      : resultOutcomes.includes('inconclusive')
        ? 'inconclusive'
        : resultOutcomes.length > 0
          ? 'passed'
          : null;
    return {
      experimentId: experimentCase.experimentId,
      caseDigest: experimentCase.caseDigest,
      caseClass: experimentCase.caseClass,
      boundaryId: experimentCase.boundaryId as CheckoutBoundaryId | null,
      status: experimentCase.status,
      outcome,
      attempts: attempts.map((attempt) => {
        const attemptResult = attemptResultById.get(attempt.attemptId);
        return {
          attemptId: attempt.attemptId,
          attemptNumber: attempt.attemptNumber,
          status: attempt.status,
          outcome: attempt.outcome,
          artifactId: attempt.artifactId,
          artifactDigest: attempt.artifactDigest,
          observedBoundaryIds: attemptResult?.observedBoundaryIds ?? [],
        };
      }),
    };
  });
  const failures = options.store
    .listExperimentFailureGroups(options.plan.runId)
    .map((record) => record.payload as unknown as FailureGroupSummary);
  const caseOutcomes = caseResults.map((entry) => entry.outcome);
  const persistedStatus = options.store.getExperimentCampaign(options.plan.runId)?.status;
  const status =
    persistedStatus === undefined || persistedStatus === 'planned' ? 'running' : persistedStatus;
  return {
    schemaVersion: 1,
    campaignId: options.plan.runId,
    runId: options.plan.runId,
    variant: checkoutVariantSchema.parse(options.plan.variant),
    contractVersion: options.plan.contractVersion,
    fixtureRevision: options.plan.fixtureRevision,
    sourceRevision: options.sourceRevision,
    planId: options.plan.planId,
    planDigest: options.plan.planDigest,
    status,
    matrix,
    cases: caseResults,
    failures,
    totals: {
      experiments: plan.cases.length,
      completedExperiments: caseResults.filter((entry) => entry.status === 'completed').length,
      violatedExperiments: caseOutcomes.filter((outcome) => outcome === 'violated').length,
      inconclusiveExperiments: caseOutcomes.filter((outcome) => outcome === 'inconclusive').length,
      unreachableExperiments: caseResults.filter((entry) => entry.status === 'unreachable').length,
      attempts: persistedAttempts.length,
      invariantViolations: evaluations.filter((entry) => entry.outcome === 'violated').length,
      distinctFailureGroups: failures.filter((entry) => entry.kind === 'application').length,
      infrastructureFailureGroups: failures.filter((entry) => entry.kind === 'infrastructure')
        .length,
    },
  };
}

export async function runCheckoutExperimentCampaign(
  input: RunCheckoutCampaignOptions
): Promise<CheckoutCampaignReport> {
  const plan = checkoutExperimentPlanSchema.parse(input.plan);
  const manifest = loadCheckoutFixtureManifest(input.fixtureRoot);
  if (
    plan.fixtureId !== manifest.fixtureId ||
    plan.fixtureRevision !== checkoutFixtureRevision(input.fixtureRoot)
  ) {
    throw new Error('Fixture revision does not match the pinned campaign configuration.');
  }
  if (plan.contractVersion !== CHECKOUT_CONTRACT.version) {
    throw new Error('Behavioral contract version does not match the campaign plan.');
  }
  if (plan.variant !== 'reference' && plan.variant !== 'seeded_teaching') {
    throw new Error('Unregistered fixture variant.');
  }
  const canonicalPlan = createCheckoutExperimentPlan({
    runId: plan.runId,
    variant: plan.variant,
    fixtureRevision: plan.fixtureRevision,
    seed: plan.seed,
    contract: CHECKOUT_CONTRACT,
    budget: plan.budget,
  });
  if (canonicalPlan.planDigest !== plan.planDigest) {
    throw new Error('Campaign plan does not include all mandatory registered experiment cases.');
  }
  if (!isAbsolute(input.workspaceRoot)) {
    throw new Error('Experiment workspace root must be absolute.');
  }
  const workspaceRoot = resolve(input.workspaceRoot);
  mkdirSync(workspaceRoot, { recursive: true, mode: 0o700 });
  storePlan(input);
  input.store.updateExperimentCampaignStatus(plan.runId, 'running', timestamp(input));
  await reconcileOrphanedFixtureProcesses(input.store, plan.runId);

  const orderedCases = orderPlanForChaos(plan, input.preferredCaseIds);
  const campaign = input.store.getExperimentCampaign(plan.runId);
  if (campaign === null) {
    throw new Error('Persisted campaign is unavailable after plan registration.');
  }
  const campaignStartedAt = Date.parse(campaign.createdAt);
  if (!Number.isFinite(campaignStartedAt)) {
    throw new Error('Persisted campaign creation time is invalid.');
  }
  const campaignDeadlineAt = campaignStartedAt + plan.budget.maxTotalRunDurationMs;
  let budgetExhausted = false;
  for (const experiment of orderedCases) {
    const persistedCase = input.store.getExperimentCase(experiment.experimentId);
    if (persistedCase === null) {
      throw new Error(`Validated experiment case disappeared: ${experiment.experimentId}`);
    }
    if (
      persistedCase.status === 'completed' ||
      persistedCase.status === 'inconclusive' ||
      persistedCase.status === 'unreachable' ||
      persistedCase.status === 'infrastructure_error'
    ) {
      continue;
    }
    const existingAttempts = input.store.listExperimentCaseAttempts(experiment.experimentId);
    const attemptBudget = calculateExperimentCaseAttemptBudget(
      existingAttempts,
      plan.budget.maxRepetitions
    );
    if (attemptBudget.workerLossRecoveryLimitExceeded) {
      budgetExhausted = true;
      break;
    }
    if (attemptBudget.consumedRepetitions >= plan.budget.maxRepetitions) {
      budgetExhausted = true;
      break;
    }
    for (
      let repetition = attemptBudget.consumedRepetitions;
      repetition < plan.budget.maxRepetitions;
      repetition += 1
    ) {
      if (Date.now() >= campaignDeadlineAt) {
        budgetExhausted = true;
        break;
      }
      const availableArtifacts =
        plan.budget.maxRetainedArtifacts - input.store.listArtifacts(plan.runId).length;
      if (availableArtifacts < minimumArtifactsForExperimentCase(experiment, plan.variant)) {
        budgetExhausted = true;
        break;
      }
      const attempt = input.store.beginExperimentCaseAttempt({
        experimentId: experiment.experimentId,
        ownerId: input.ownerId,
        attemptId: randomUUID(),
        startedAt: timestamp(input),
      });
      if (attempt === null) {
        break;
      }
      const activeCase = input.store.getExperimentCase(experiment.experimentId);
      if (activeCase === null) {
        throw new Error(`Experiment case disappeared after claim: ${experiment.experimentId}`);
      }
      const result = await executeAttempt(
        { ...input, deadlineAt: campaignDeadlineAt },
        experiment,
        attempt
      );
      persistAttemptResult(input, experiment, attempt, result, repetition);
      if (result.status === 'infrastructure_error' || result.unreachableBoundary !== undefined) {
        break;
      }
    }
    if (budgetExhausted) break;
  }

  const cases = input.store.listExperimentCases(plan.runId);
  const attempts = cases.flatMap((experimentCase) =>
    input.store.listExperimentCaseAttempts(experimentCase.experimentId)
  );
  aggregateFailures(input, plan.cases, attempts);
  const caseStatuses = cases.map((experimentCase) => experimentCase.status);
  const terminalCampaignStatus =
    budgetExhausted || caseStatuses.some((status) => status === 'infrastructure_error')
      ? 'failed'
      : caseStatuses.every(
            (status) =>
              status === 'completed' || status === 'inconclusive' || status === 'unreachable'
          )
        ? 'completed'
        : 'running';
  input.store.updateExperimentCampaignStatus(plan.runId, terminalCampaignStatus, timestamp(input));
  return buildCheckoutCampaignReport(input);
}

export function checkoutCampaignPlanFromJson(value: unknown): CheckoutExperimentPlan {
  return checkoutExperimentPlanSchema.parse(value);
}

export function caseOutcomeFromEvaluations(
  evaluations: readonly InvariantEvaluationRecord[]
): ExperimentOutcome {
  if (evaluations.some((evaluation) => evaluation.outcome === 'violated')) return 'violated';
  if (evaluations.some((evaluation) => evaluation.outcome === 'inconclusive'))
    return 'inconclusive';
  return 'passed';
}

export async function executeExperimentReplayAttempt(
  input: RunCheckoutCampaignOptions,
  experimentId: string
): Promise<{ readonly attemptId: string; readonly report: CheckoutCampaignReport }> {
  const plan = checkoutExperimentPlanSchema.parse(input.plan);
  const experiment = plan.cases.find((entry) => entry.experimentId === experimentId);
  const experimentCase = input.store.getExperimentCase(experimentId);
  if (experiment === undefined || experimentCase === null) {
    throw new Error(`Experiment case was not found in the pinned plan: ${experimentId}`);
  }
  const campaign = input.store.getExperimentCampaign(plan.runId);
  const run = input.store.getRun(plan.runId);
  const canonicalPlan = createCheckoutExperimentPlan({
    runId: plan.runId,
    variant: plan.variant,
    fixtureRevision: plan.fixtureRevision,
    seed: plan.seed,
    contract: CHECKOUT_CONTRACT,
    budget: plan.budget,
  });
  if (
    campaign === null ||
    run === null ||
    experimentCase.runId !== plan.runId ||
    experimentCase.caseDigest !== experiment.caseDigest ||
    campaign.planDigest !== plan.planDigest ||
    campaign.fixtureRevision !== plan.fixtureRevision ||
    campaign.contractVersion !== plan.contractVersion ||
    checkoutFixtureRevision() !== campaign.fixtureRevision ||
    canonicalPlan.planDigest !== plan.planDigest ||
    input.sourceRevision !== run.sourceRevision ||
    input.configurationHash !== run.configurationHash
  ) {
    throw new Error('Experimental replay does not match the original campaign configuration.');
  }
  const persistedPlan = checkoutExperimentPlanSchema.parse(campaign.planJson);
  if (persistedPlan.planDigest !== plan.planDigest) {
    throw new Error('Persisted campaign plan does not match the requested replay.');
  }
  if (
    input.store.listArtifacts(plan.runId).length +
      minimumArtifactsForExperimentCase(experiment, plan.variant) >
    plan.budget.maxRetainedArtifacts
  ) {
    throw new Error('Experimental replay exceeds the original retained-artifact budget.');
  }
  await reconcileOrphanedFixtureProcesses(input.store, plan.runId);
  const attempt = input.store.beginExperimentCaseAttempt({
    experimentId,
    ownerId: input.ownerId,
    attemptId: randomUUID(),
    startedAt: timestamp(input),
    forceTerminal: true,
  });
  if (attempt === null) {
    throw new Error('The persisted experiment case cannot be claimed for replay.');
  }
  input.store.updateExperimentCampaignStatus(plan.runId, 'running', timestamp(input));
  const result = await executeAttempt(input, experiment, attempt);
  persistAttemptResult(input, experiment, attempt, result, plan.budget.maxRepetitions - 1);
  const cases = input.store.listExperimentCases(plan.runId);
  const attempts = cases.flatMap((entry) =>
    input.store.listExperimentCaseAttempts(entry.experimentId)
  );
  aggregateFailures(input, plan.cases, attempts);
  const finalCases = input.store.listExperimentCases(plan.runId);
  const allCasesSettled = finalCases.every((entry) =>
    ['completed', 'inconclusive', 'unreachable', 'infrastructure_error'].includes(entry.status)
  );
  const finalStatus = finalCases.some((entry) => entry.status === 'infrastructure_error')
    ? 'failed'
    : allCasesSettled
      ? 'completed'
      : 'running';
  input.store.updateExperimentCampaignStatus(plan.runId, finalStatus, timestamp(input));
  return {
    attemptId: attempt.attemptId,
    report: buildCheckoutCampaignReport(input),
  };
}
