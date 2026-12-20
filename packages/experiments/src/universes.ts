import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  universeComparisonResponseSchema,
  universeObservationSchema,
  universeReplayBundleSchema,
  type UniverseComparison,
  type UniverseComparisonResponse,
  type UniverseComparisonRow,
  type UniverseName,
  type UniverseObservation,
} from '@afterlife/dashboard-contract';
import { compareCodeUnits } from '@afterlife/domain';
import type {
  AfterlifeStore,
  ExperimentInvariantEvaluationRecord,
  RunArtifactStore,
} from '@afterlife/storage';
import { initializeCheckoutDatabases, readCheckoutState } from '@afterlife/fixture-checkout';
import {
  CHECKOUT_CONTRACT,
  checkoutBoundaryIdSchema,
  checkoutVariantSchema,
  type CheckoutBoundaryId,
  type CheckoutVariant,
} from './contract.js';
import { canonicalJson, digestJson } from './canonical.js';
import {
  checkoutSnapshotSchema,
  checkoutStateProjection,
  evaluateCheckoutInvariants,
  type CheckoutSnapshot,
  type InvariantEvaluationRecord,
} from './evaluation.js';
import { checkoutFixtureRevision, loadCheckoutFixtureManifest } from './fixture-manifest.js';
import { runFixtureRequest } from './process-supervisor.js';

interface UniverseWorkspace {
  readonly workspaceRoot: string;
  readonly sourceRevision: string;
}

export interface RunUniverseComparisonOptions {
  readonly store: AfterlifeStore;
  readonly artifactStore: RunArtifactStore;
  readonly runId: string;
  readonly sourceRunId: string;
  readonly sourceRevision: string;
  readonly configurationHash: string;
  readonly workspaceRoot: string;
  readonly variant: CheckoutVariant;
  readonly seed: number;
  readonly boundary: CheckoutBoundaryId;
  readonly candidateUnavailableReason?: 'candidate_diff_missing' | 'candidate_build_failed';
  readonly candidateWorkspace?: UniverseWorkspace & {
    readonly repairId: { readonly runId: string; readonly candidateId: string };
  };
}

interface ScenarioResult {
  readonly status: 'completed' | 'interrupted';
  readonly reason: string | null;
  readonly snapshot: CheckoutSnapshot;
  readonly initialState: Record<string, unknown>;
  readonly evaluations: readonly InvariantEvaluationRecord[];
  readonly schedule: readonly {
    readonly boundaryId: CheckoutBoundaryId;
    readonly requestIndex: number;
  }[];
}

export interface UniverseComparisonEntry {
  readonly universe: UniverseName;
  readonly boundaryId: CheckoutBoundaryId | null;
  readonly status: 'completed' | 'interrupted' | 'not_run';
  readonly reason: string | null;
  readonly expected: UniverseObservation;
  readonly observed: UniverseObservation;
  readonly observedSnapshot: CheckoutSnapshot | null;
}

interface BundleInput {
  readonly universe: UniverseName;
  readonly workspace: UniverseWorkspace;
  readonly fixtureRevision: string;
  readonly initialState: Record<string, unknown>;
  readonly events: readonly Record<string, unknown>[];
  readonly interruptionSchedule: readonly {
    readonly boundaryId: CheckoutBoundaryId;
    readonly requestIndex: number;
  }[];
  readonly expectedOutcome: readonly {
    readonly boundaryId: CheckoutBoundaryId | null;
    readonly outcome: UniverseObservation;
  }[];
  readonly observedOutcome: readonly {
    readonly boundaryId: CheckoutBoundaryId | null;
    readonly outcome: UniverseObservation;
  }[];
  readonly verificationDecisions: readonly Record<string, unknown>[];
  readonly repairId: { readonly runId: string; readonly candidateId: string } | null;
}

function stringValue(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') throw new Error(`Checkout state field ${key} is not a string.`);
  return value;
}

function numberValue(row: Record<string, unknown>, key: string): number {
  const value = Number(row[key]);
  if (!Number.isSafeInteger(value))
    throw new Error(`Checkout state field ${key} is not an integer.`);
  return value;
}

function fixtureSnapshot(input: {
  readonly appDatabasePath: string;
  readonly ledgerDatabasePath: string;
  readonly variant: CheckoutVariant;
  readonly fixtureRevision: string;
  readonly experimentId: string;
  readonly attemptId: string;
  readonly seed: number;
  readonly currentBoundary: CheckoutBoundaryId | null;
  readonly complete: boolean;
}): CheckoutSnapshot {
  const raw = readCheckoutState({
    appDatabasePath: input.appDatabasePath,
    ledgerDatabasePath: input.ledgerDatabasePath,
  });
  return checkoutSnapshotSchema.parse({
    snapshotVersion: 1,
    fixtureId: 'checkout',
    variant: input.variant,
    fixtureRevision: input.fixtureRevision,
    experimentId: input.experimentId,
    attemptId: input.attemptId,
    seed: input.seed,
    logicalIntentIds: raw.logicalIntentIds,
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

function outcomeFor(
  snapshot: CheckoutSnapshot,
  evaluations: readonly InvariantEvaluationRecord[],
  status: UniverseObservation['status'],
  reason: string | null
): UniverseObservation {
  const raw = snapshot;
  return universeObservationSchema.parse({
    status,
    reason,
    measurements: {
      successfulPayments: raw.payments.filter((payment) => payment.status === 'succeeded').length,
      committedOrders: raw.orders.filter((order) => order.status === 'committed').length,
      inventoryChange: raw.inventory.reduce(
        (total, inventory) => total + inventory.initialUnits - inventory.availableUnits,
        0
      ),
      committedUnits: raw.inventory.reduce(
        (total, inventory) => total + inventory.committedUnits,
        0
      ),
      confirmations: raw.confirmations.filter(
        (confirmation) => confirmation.status === 'queued' || confirmation.status === 'sent'
      ).length,
    },
    persistedRequestStates: raw.requests.map(({ intentId, status: requestStatus }) => ({
      intentId,
      status: requestStatus,
    })),
    invariantResults: Object.fromEntries(
      evaluations.map((evaluation) => [evaluation.invariantId, evaluation.outcome])
    ),
    businessEquivalent: null,
  });
}

export function notRunUniverseObservation(reason: string): UniverseObservation {
  return universeObservationSchema.parse({
    status: 'not_run',
    reason,
    measurements: {
      successfulPayments: null,
      committedOrders: null,
      inventoryChange: null,
      committedUnits: null,
      confirmations: null,
    },
    persistedRequestStates: [],
    invariantResults: {},
    businessEquivalent: null,
  });
}

function experimentIdentity(input: {
  readonly runId: string;
  readonly universe: UniverseName;
  readonly boundaryId: CheckoutBoundaryId | null;
  readonly variant: CheckoutVariant;
  readonly seed: number;
  readonly executionRole: 'expected' | 'observed';
}): { readonly experimentId: string; readonly caseDigest: string } {
  const identity = {
    runId: input.runId,
    universe: input.universe,
    boundaryId: input.boundaryId,
    variant: input.variant,
    seed: input.seed,
    executionRole: input.executionRole,
  };
  const caseDigest = digestJson(identity);
  return {
    experimentId: digestJson({ caseDigest, runId: input.runId }),
    caseDigest,
  };
}

function ensureExperimentCampaign(
  input: RunUniverseComparisonOptions,
  fixtureRevision: string
): void {
  if (input.store.getExperimentCampaignForRun(input.runId) !== null) return;
  const now = new Date().toISOString();
  const plan = {
    workflowType: 'universe-comparison',
    sourceRunId: input.sourceRunId,
    seed: input.seed,
    variant: input.variant,
    boundary: input.boundary,
  };
  input.store.saveExperimentCampaign({
    id: input.runId,
    runId: input.runId,
    fixtureId: 'checkout',
    variant: input.variant,
    contractVersion: CHECKOUT_CONTRACT.version,
    fixtureRevision,
    planDigest: digestJson(plan),
    planJson: plan,
    status: 'running',
    createdAt: now,
    updatedAt: now,
  });
}

function createExperiment(input: {
  readonly store: AfterlifeStore;
  readonly runId: string;
  readonly ownerId: string;
  readonly universe: UniverseName;
  readonly variant: CheckoutVariant;
  readonly seed: number;
  readonly boundaryId: CheckoutBoundaryId | null;
  readonly executionRole: 'expected' | 'observed';
}): { readonly experimentId: string; readonly attemptId: string } {
  const { experimentId, caseDigest } = experimentIdentity(input);
  const now = new Date().toISOString();
  input.store.saveExperimentCase({
    experimentId,
    campaignId: input.runId,
    runId: input.runId,
    caseDigest,
    caseClass: input.boundaryId === null ? 'control' : 'controlled_interruption',
    boundaryId: input.boundaryId,
    status: 'planned',
    planJson: {
      universe: input.universe,
      variant: input.variant,
      boundaryId: input.boundaryId,
      seed: input.seed,
    },
    activeAttemptId: null,
    createdAt: now,
    updatedAt: now,
  });
  const attempt = input.store.beginExperimentCaseAttempt({
    experimentId,
    ownerId: input.ownerId,
    attemptId: randomUUID(),
    startedAt: now,
  });
  if (attempt === null) throw new Error(`Could not claim universe attempt ${experimentId}.`);
  return { experimentId, attemptId: attempt.attemptId };
}

function stableId(value: unknown, prefix: string): string {
  return `${prefix}-${digestJson(value).slice(0, 32)}`;
}

async function executeScenario(input: {
  readonly options: RunUniverseComparisonOptions;
  readonly universe: UniverseName;
  readonly workspace: UniverseWorkspace;
  readonly variant: CheckoutVariant;
  readonly executionRole: 'expected' | 'observed';
  readonly boundaryId: CheckoutBoundaryId | null;
  readonly retry: boolean;
}): Promise<ScenarioResult> {
  const fixtureRoot = resolve(input.workspace.workspaceRoot, 'fixtures/checkout');
  const fixtureRevision = checkoutFixtureRevision(fixtureRoot);
  loadCheckoutFixtureManifest(fixtureRoot);
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'afterlife-universe-'));
  const appDatabasePath = join(temporaryDirectory, 'app.sqlite');
  const ledgerDatabasePath = join(temporaryDirectory, 'ledger.sqlite');
  const ownerId = `universes-${input.options.runId}`;
  const setup = (() => {
    try {
      initializeCheckoutDatabases({ appDatabasePath, ledgerDatabasePath });
      const experiment = createExperiment({
        store: input.options.store,
        runId: input.options.runId,
        ownerId,
        universe: input.universe,
        variant: input.variant,
        seed: input.options.seed,
        boundaryId: input.boundaryId,
        executionRole: input.executionRole,
      });
      const initialSnapshot = fixtureSnapshot({
        appDatabasePath,
        ledgerDatabasePath,
        variant: input.variant,
        fixtureRevision,
        experimentId: experiment.experimentId,
        attemptId: experiment.attemptId,
        seed: input.options.seed,
        currentBoundary: null,
        complete: false,
      });
      return {
        ...experiment,
        initialState: checkoutStateProjection(initialSnapshot) as Record<string, unknown>,
      };
    } catch (error) {
      rmSync(temporaryDirectory, { recursive: true, force: true });
      throw error;
    }
  })();
  const { experimentId, attemptId, initialState } = setup;
  const intentId = stableId(
    { sourceRunId: input.options.sourceRunId, seed: input.options.seed },
    'intent'
  );
  const customerId = stableId(
    { sourceRunId: input.options.sourceRunId, seed: input.options.seed },
    'customer'
  );
  const requestIds = [0, 1].map((requestIndex) =>
    stableId(
      { sourceRunId: input.options.sourceRunId, seed: input.options.seed, requestIndex },
      'request'
    )
  );
  let currentBoundary: CheckoutBoundaryId | null = null;
  const request = (requestIndex: number) => ({
    variant: input.variant,
    experimentId,
    attemptId,
    attemptDirectory: temporaryDirectory,
    appDatabasePath,
    ledgerDatabasePath,
    intentId,
    requestId: requestIds[requestIndex]!,
    customerId,
    sku: 'synthetic-widget' as const,
    quantity: 1,
    scenario: 'normal_success' as const,
  });
  const runRequest = async (requestIndex: number, canInterrupt: boolean) =>
    runFixtureRequest({
      store: input.options.store,
      runId: input.options.runId,
      attempt: input.options.store.getExperimentCaseAttempt(attemptId)!,
      ownerId,
      request: request(requestIndex),
      fixtureRoot,
      maxDurationMs: 15_000,
      onBoundary: async (boundary, observedAt, pid) => {
        currentBoundary = boundary;
        if (canInterrupt && boundary === input.boundaryId) {
          return 'interrupt';
        }
        input.options.store.appendExperimentCaseEvent({
          eventId: randomUUID(),
          attemptId,
          occurredAt: observedAt,
          eventType: 'supervisor_continued_fixture',
          payload: { boundaryId: boundary, pid },
        });
        return 'continue';
      },
    });

  try {
    const first = await runRequest(0, input.boundaryId !== null);
    if (input.boundaryId !== null && first.interruptedAt !== input.boundaryId) {
      throw new Error(`Interruption boundary was not reached: ${input.boundaryId}`);
    }
    if (input.boundaryId === null && first.response === null) {
      throw new Error('Normal universe request did not complete.');
    }
    if (input.retry && first.interruptedAt !== input.boundaryId) {
      throw new Error('Interrupted retry universe did not observe its interruption.');
    }
    let finalResponse = first.response;
    if (input.retry) {
      const retry = await runRequest(1, false);
      if (retry.response === null) throw new Error('Universe retry request did not complete.');
      finalResponse = retry.response;
    }
    const wasInterruptedWithoutRetry = first.interruptedAt !== null && !input.retry;
    const terminalOutcome =
      wasInterruptedWithoutRetry || finalResponse === null
        ? 'incomplete'
        : finalResponse.status === 'completed'
          ? 'completed'
          : finalResponse.status === 'rejected'
            ? 'rejected'
            : finalResponse.status === 'cancelled'
              ? 'cancelled'
              : 'incomplete';
    const snapshot = fixtureSnapshot({
      appDatabasePath,
      ledgerDatabasePath,
      variant: input.variant,
      fixtureRevision,
      experimentId,
      attemptId,
      seed: input.options.seed,
      currentBoundary,
      complete: !wasInterruptedWithoutRetry,
    });
    const experiment = {
      experimentId,
      caseDigest: experimentIdentity({
        runId: input.options.runId,
        universe: input.universe,
        boundaryId: input.boundaryId,
        variant: input.variant,
        seed: input.options.seed,
        executionRole: input.executionRole,
      }).caseDigest,
      caseClass:
        input.boundaryId === null ? ('control' as const) : ('controlled_interruption' as const),
      boundaryId: input.boundaryId,
      scenario: 'normal_success' as const,
      schedulingVariant: 'deterministic_sequential' as const,
      seed: input.options.seed,
      retryPolicy: { maxRecoveryRequests: 1, sameIntentAllowed: true as const },
      requestedConcurrency: 1,
      rationale: 'Deterministic parallel-universe comparison.',
    };
    const evaluations = evaluateCheckoutInvariants({
      contractVersion: CHECKOUT_CONTRACT.version,
      experiment,
      attemptId,
      snapshot,
      terminalOutcome,
      deadlineElapsed: !wasInterruptedWithoutRetry,
      evidenceReferences: [],
    });
    const outcome = outcomeFor(
      snapshot,
      evaluations,
      wasInterruptedWithoutRetry ? 'interrupted' : 'completed',
      null
    );
    const persistedEvaluations: ExperimentInvariantEvaluationRecord[] = evaluations.map(
      (evaluation) => ({
        evaluationId: randomUUID(),
        attemptId,
        invariantId: evaluation.invariantId,
        outcome: evaluation.outcome,
        payload: evaluation as unknown as Record<string, unknown>,
      })
    );
    const attemptOutcome =
      wasInterruptedWithoutRetry ||
      evaluations.some((evaluation) => evaluation.outcome === 'inconclusive')
        ? 'inconclusive'
        : evaluations.some((evaluation) => evaluation.outcome === 'violated')
          ? 'violated'
          : 'passed';
    input.options.store.completeExperimentCaseAttempt({
      attemptId,
      experimentId,
      ownerId,
      status: wasInterruptedWithoutRetry ? 'inconclusive' : 'completed',
      outcome: attemptOutcome,
      finishedAt: new Date().toISOString(),
      resultJson: {
        universe: input.universe,
        variant: input.variant,
        boundaryId: input.boundaryId,
        status: outcome.status,
        invariantResults: outcome.invariantResults,
      },
      artifactId: null,
      artifactDigest: null,
      evaluations: persistedEvaluations,
      finalCaseStatus: wasInterruptedWithoutRetry ? 'inconclusive' : 'completed',
    });
    return {
      status: wasInterruptedWithoutRetry ? 'interrupted' : 'completed',
      reason: null,
      snapshot,
      initialState,
      evaluations,
      schedule:
        input.boundaryId === null ? [] : [{ boundaryId: input.boundaryId, requestIndex: 0 }],
    };
  } catch (error) {
    const attempt = input.options.store.getExperimentCaseAttempt(attemptId);
    if (attempt?.status === 'claimed') {
      input.options.store.completeExperimentCaseAttempt({
        attemptId,
        experimentId,
        ownerId,
        status: 'infrastructure_error',
        outcome: 'inconclusive',
        finishedAt: new Date().toISOString(),
        resultJson: { error: error instanceof Error ? error.message : 'fixture_execution_failed' },
        artifactId: null,
        artifactDigest: null,
        evaluations: [],
        finalCaseStatus: 'infrastructure_error',
      });
    }
    throw error;
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
}

function observationFromScenario(result: ScenarioResult): UniverseObservation {
  return outcomeFor(result.snapshot, result.evaluations, result.status, result.reason);
}

export function buildUniverseComparisonTable(
  entries: readonly UniverseComparisonEntry[]
): UniverseComparisonRow[] {
  const normal = entries.find((entry) => entry.universe === 'normal' && entry.boundaryId === null);
  if (normal?.observedSnapshot === null || normal === undefined) {
    throw new Error('The normal universe snapshot is required for business equivalence.');
  }
  const businessEffectsProjection = (snapshot: CheckoutSnapshot) => {
    const sorted = <T>(values: readonly T[]) =>
      [...values].sort((left, right) =>
        compareCodeUnits(canonicalJson(left), canonicalJson(right))
      );
    return {
      payments: sorted(
        snapshot.payments.map(({ intentId, customerId, amountMinor, currency, status }) => ({
          intentId,
          customerId,
          amountMinor,
          currency,
          status,
        }))
      ),
      orders: sorted(
        snapshot.orders.map(({ intentId, customerId, sku, quantity, amountMinor, status }) => ({
          intentId,
          customerId,
          sku,
          quantity,
          amountMinor,
          status,
        }))
      ),
      inventory: sorted(
        snapshot.inventory.map(
          ({
            sku,
            initialUnits,
            availableUnits,
            committedUnits,
            discardedUnits,
            restockedUnits,
          }) => ({
            sku,
            availableUnitsChange: availableUnits - initialUnits,
            committedUnits,
            discardedUnits,
            restockedUnits,
          })
        )
      ),
      confirmations: sorted(
        snapshot.confirmations.map(({ intentId, status }) => ({ intentId, status }))
      ),
    };
  };
  const normalEffects = digestJson(businessEffectsProjection(normal.observedSnapshot!));
  return entries.map((entry) => {
    const businessEquivalent =
      entry.observedSnapshot === null
        ? null
        : normalEffects ===
          digestJson(
            businessEffectsProjection(checkoutSnapshotSchema.parse(entry.observedSnapshot))
          );
    const observed = universeObservationSchema.parse({
      ...entry.observed,
      businessEquivalent,
    });
    return {
      universe: entry.universe,
      boundaryId: entry.boundaryId,
      status: entry.status,
      reason: entry.reason,
      expected: entry.expected,
      observed,
      businessEquivalent,
    };
  });
}

export function renderUniverseComparisonTable(rows: readonly UniverseComparisonRow[]): string {
  const headers = [
    'Universe',
    'Boundary',
    'Status',
    'Payments (observed/reference)',
    'Orders (observed/reference)',
    'Inventory Δ (observed/reference)',
    'Committed (observed/reference)',
    'Confirmations (observed/reference)',
    'Business equivalent',
    'Violated invariants',
  ];
  const values = rows.map((row) => {
    const metric = (key: keyof UniverseObservation['measurements']) =>
      `${row.observed.measurements[key] ?? '—'} / ${row.expected.measurements[key] ?? '—'}`;
    const violations = Object.entries(row.observed.invariantResults)
      .filter(([, outcome]) => outcome === 'violated')
      .map(([invariant]) => invariant)
      .join(', ');
    return [
      row.universe,
      row.boundaryId ?? '—',
      row.reason === null ? row.status : `${row.status}: ${row.reason}`,
      metric('successfulPayments'),
      metric('committedOrders'),
      metric('inventoryChange'),
      metric('committedUnits'),
      metric('confirmations'),
      row.businessEquivalent === null ? '—' : String(row.businessEquivalent),
      violations || 'none',
    ];
  });
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...values.map((row) => row[index]?.length ?? 0))
  );
  const line = (cells: readonly string[]) =>
    `| ${cells.map((cell, index) => cell.padEnd(widths[index] ?? 0)).join(' | ')} |`;
  return [line(headers), line(widths.map((width) => '-'.repeat(width))), ...values.map(line)].join(
    '\n'
  );
}

export async function runUniverseComparison(
  input: RunUniverseComparisonOptions
): Promise<UniverseComparisonResponse> {
  const boundary = checkoutBoundaryIdSchema.parse(input.boundary);
  const variant = checkoutVariantSchema.parse(input.variant);
  const rootWorkspace = {
    workspaceRoot: input.workspaceRoot,
    sourceRevision: input.sourceRevision,
  };
  const rootFixture = resolve(input.workspaceRoot, 'fixtures/checkout');
  const fixtureRevision = checkoutFixtureRevision(rootFixture);
  const manifest = loadCheckoutFixtureManifest(rootFixture);
  if (!manifest.boundaries.includes(boundary)) {
    throw new Error(`The interruption boundary is not in the checkout manifest: ${boundary}`);
  }
  ensureExperimentCampaign(input, fixtureRevision);
  const entries: UniverseComparisonEntry[] = [];
  const bundleInputs: BundleInput[] = [];

  const addUniverse = async (
    universe: UniverseName,
    schedules: readonly (CheckoutBoundaryId | null)[],
    observedWorkspace: UniverseWorkspace | null,
    repairId: { readonly runId: string; readonly candidateId: string } | null
  ) => {
    const expectedResults: ScenarioResult[] = [];
    const observedResults: ScenarioResult[] = [];
    for (const schedule of schedules) {
      expectedResults.push(
        await executeScenario({
          options: input,
          universe,
          workspace: observedWorkspace ?? rootWorkspace,
          variant: 'reference',
          executionRole: 'expected',
          boundaryId: schedule,
          retry:
            (universe === 'interrupted_retry' ||
              universe === 'repaired' ||
              universe === 'held_out') &&
            schedule !== null,
        })
      );
      if (observedWorkspace !== null) {
        observedResults.push(
          await executeScenario({
            options: input,
            universe,
            workspace: observedWorkspace,
            variant,
            executionRole: 'observed',
            boundaryId: schedule,
            retry:
              (universe === 'interrupted_retry' ||
                universe === 'repaired' ||
                universe === 'held_out') &&
              schedule !== null,
          })
        );
      }
    }
    const baseIndex = entries.length;
    const observedWorkspaceForBundle = observedWorkspace ?? rootWorkspace;
    for (const [index, schedule] of schedules.entries()) {
      const expectedResult = expectedResults[index]!;
      const observedResult = observedResults[index] ?? null;
      const expected = observationFromScenario(expectedResult);
      const unavailableReason =
        universe === 'repaired'
          ? (input.candidateUnavailableReason ?? 'no_repaired_candidate')
          : 'no_repaired_candidate';
      const observed =
        observedResult === null
          ? notRunUniverseObservation(unavailableReason)
          : observationFromScenario(observedResult);
      entries.push({
        universe,
        boundaryId: schedule,
        status: observedResult?.status ?? 'not_run',
        reason: observedResult === null ? unavailableReason : null,
        expected,
        observed,
        observedSnapshot: observedResult?.snapshot ?? null,
      });
    }
    const workspaceFixtureRevision = checkoutFixtureRevision(
      resolve(observedWorkspaceForBundle.workspaceRoot, 'fixtures/checkout')
    );
    const bundleResults = entries.slice(baseIndex);
    const events = observedResults.flatMap((result, index) =>
      result.snapshot.operationSequence.map((event) => ({
        scheduleBoundaryId: schedules[index],
        ...event,
      }))
    );
    const verificationDecisions = observedResults.flatMap((result, index) =>
      result.evaluations.map((evaluation) => ({
        scheduleBoundaryId: schedules[index],
        ...evaluation,
      }))
    );
    bundleInputs.push({
      universe,
      workspace: observedWorkspaceForBundle,
      fixtureRevision: workspaceFixtureRevision,
      initialState: observedResults[0]?.initialState ?? expectedResults[0]!.initialState,
      events,
      interruptionSchedule: schedules.flatMap((schedule) =>
        schedule === null ? [] : [{ boundaryId: schedule, requestIndex: 0 }]
      ),
      expectedOutcome: bundleResults.map((row) => ({
        boundaryId: row.boundaryId,
        outcome: row.expected,
      })),
      observedOutcome: bundleResults.map((row) => ({
        boundaryId: row.boundaryId,
        outcome: row.observed,
      })),
      verificationDecisions,
      repairId,
    });
  };

  await addUniverse('normal', [null], rootWorkspace, null);
  await addUniverse('interrupted', [boundary], rootWorkspace, null);
  await addUniverse('interrupted_retry', [boundary], rootWorkspace, null);
  await addUniverse(
    'repaired',
    [boundary],
    input.candidateWorkspace ?? null,
    input.candidateWorkspace?.repairId ?? null
  );
  await addUniverse(
    'held_out',
    manifest.boundaries.filter((entry) => entry !== boundary) as CheckoutBoundaryId[],
    rootWorkspace,
    null
  );

  const rows = buildUniverseComparisonTable(entries);
  const comparison: UniverseComparison = {
    schemaVersion: 1,
    runId: input.runId,
    sourceRunId: input.sourceRunId,
    sourceRevision: input.sourceRevision,
    generatedAt: new Date().toISOString(),
    seed: input.seed,
    variant,
    boundaryId: boundary,
    rows,
  };
  const checkedComparison = universeComparisonResponseSchema.shape.comparison.parse(comparison);
  const bundles = bundleInputs.map((bundleInput) => {
    const rowsForUniverse = rows
      .filter((row) => row.universe === bundleInput.universe)
      .slice(0, bundleInput.observedOutcome.length);
    const observedOutcome = bundleInput.observedOutcome.map((entry, index) => ({
      ...entry,
      outcome: universeObservationSchema.parse({
        ...entry.outcome,
        businessEquivalent: rowsForUniverse[index]?.businessEquivalent ?? null,
      }),
    }));
    const bundle = universeReplayBundleSchema.parse({
      schemaVersion: 1,
      mode: 'fixture_test',
      universe: bundleInput.universe,
      sourceRunId: input.sourceRunId,
      sourceRevision: bundleInput.workspace.sourceRevision,
      seed: input.seed,
      fixtureRevision: bundleInput.fixtureRevision,
      variant,
      expectedVariant: 'reference',
      initialState: bundleInput.initialState,
      events: bundleInput.events,
      interruptionSchedule: bundleInput.interruptionSchedule,
      expectedOutcome: bundleInput.expectedOutcome,
      observedOutcome,
      verificationDecisions: bundleInput.verificationDecisions,
      repairId: bundleInput.repairId,
    });
    const artifact = input.artifactStore.write({
      runId: input.runId,
      name: `universe-bundle-${bundle.universe}`,
      contentType: 'application/json',
      bytes: Buffer.from(JSON.stringify(bundle)),
      correlationId: input.runId,
      sourceRevision: bundle.sourceRevision,
      configurationHash: input.configurationHash,
      executionMode: 'fixture_test',
      attemptNumber: 1,
    });
    return {
      universe: bundle.universe,
      artifactId: artifact.id,
      logicalReference: artifact.logicalReference,
      digestSha256: artifact.digestSha256,
      name: artifact.name,
    };
  });
  const response = universeComparisonResponseSchema.parse({
    comparison: checkedComparison,
    bundles,
  });
  input.artifactStore.write({
    runId: input.runId,
    name: 'universe-comparison',
    contentType: 'application/json',
    bytes: Buffer.from(JSON.stringify(response)),
    correlationId: input.runId,
    sourceRevision: input.sourceRevision,
    configurationHash: input.configurationHash,
    executionMode: 'fixture_test',
    attemptNumber: 1,
  });
  input.store.updateExperimentCampaignStatus(input.runId, 'completed');
  return response;
}

export function readUniverseComparison(
  store: AfterlifeStore,
  artifactStore: RunArtifactStore,
  runId: string
): UniverseComparisonResponse | null {
  const artifact = store.listArtifacts(runId).find((entry) => entry.name === 'universe-comparison');
  if (artifact === undefined) return null;
  const response = universeComparisonResponseSchema.parse(
    JSON.parse(artifactStore.read(runId, artifact.id).toString('utf8')) as unknown
  );
  if (response.comparison.runId !== runId) {
    throw new Error('Universe comparison artifact belongs to a different run.');
  }
  return response;
}

export function readUniverseComparisonForRun(
  store: AfterlifeStore,
  artifactStore: RunArtifactStore,
  runId: string
): UniverseComparisonResponse | null {
  const direct = readUniverseComparison(store, artifactStore, runId);
  if (direct !== null) return direct;
  const linkedRuns = store
    .listRuns()
    .filter(
      (run) =>
        run.metadata.workflowType === 'universe-comparison' && run.metadata.sourceRunId === runId
    )
    .sort(
      (left, right) =>
        right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id)
    );
  for (const linkedRun of linkedRuns) {
    const response = readUniverseComparison(store, artifactStore, linkedRun.id);
    if (response !== null) return response;
  }
  return null;
}
