import { describe, expect, it } from 'vitest';
import {
  CHECKOUT_CONTRACT,
  checkoutContractSchema,
  coverageMatrixSchema,
  checkoutFixtureManifestSchema,
  checkoutSnapshotSchema,
  compareCheckoutSnapshots,
  createCheckoutExperimentPlan,
  buildCoverageMatrix,
  buildFailureGroupSummaries,
  classifyReproduction,
  createFailureFingerprint,
  evaluateCheckoutInvariants,
  loadCheckoutFixtureManifest,
  TwoRequestBoundaryBarrier,
  validateAtlasCaseProposal,
  type CheckoutSnapshot,
  type InvariantEvaluationRecord,
} from './index.js';

const fixtureRevision = 'a'.repeat(64);
const runId = 'campaign-test';
const completedAt = '2026-12-19T12:00:00.000Z';
const validPlan = () =>
  createCheckoutExperimentPlan({
    runId,
    variant: 'reference',
    fixtureRevision,
    seed: 42,
    contract: CHECKOUT_CONTRACT,
  });

function makeSnapshot(): CheckoutSnapshot {
  return checkoutSnapshotSchema.parse({
    snapshotVersion: 1,
    fixtureId: 'checkout',
    variant: 'reference',
    fixtureRevision,
    experimentId: 'b'.repeat(64),
    attemptId: 'attempt-one',
    seed: 42,
    logicalIntentIds: ['intent-one'],
    requests: [
      {
        requestId: 'request-one',
        intentId: 'intent-one',
        customerId: 'customer-one',
        sku: 'synthetic-widget',
        quantity: 1,
        status: 'completed',
        createdAt: completedAt,
        completedAt,
        response: {
          status: 'completed',
          orderId: 'order-one',
          paymentOperationId: 'payment-one',
          reason: null,
        },
      },
    ],
    payments: [
      {
        paymentOperationId: 'payment-one',
        idempotencyKey: 'intent-one',
        intentId: 'intent-one',
        requestId: 'request-one',
        customerId: 'customer-one',
        amountMinor: 1999,
        currency: 'USD',
        status: 'succeeded',
        createdAt: completedAt,
      },
    ],
    orders: [
      {
        orderId: 'order-one',
        intentId: 'intent-one',
        requestId: 'request-one',
        customerId: 'customer-one',
        sku: 'synthetic-widget',
        quantity: 1,
        amountMinor: 1999,
        status: 'committed',
        createdAt: completedAt,
      },
    ],
    inventory: [
      {
        sku: 'synthetic-widget',
        initialUnits: 20,
        availableUnits: 19,
        committedUnits: 1,
        discardedUnits: 0,
        restockedUnits: 0,
      },
    ],
    confirmations: [
      {
        confirmationId: 'confirmation-one',
        intentId: 'intent-one',
        orderId: 'order-one',
        requestId: 'request-one',
        status: 'sent',
        createdAt: completedAt,
      },
    ],
    compensations: [],
    operationSequence: [],
    currentBoundary: null,
    capturedAt: completedAt,
    complete: true,
  });
}

function evaluate(
  snapshot: CheckoutSnapshot,
  terminalOutcome:
    'completed' | 'rejected' | 'cancelled' | 'compensated' | 'incomplete' = 'completed',
  deadlineElapsed = true,
  scenario: 'normal_success' | 'single_intent_duplicate' | 'independent_intents' = 'normal_success'
): Map<string, InvariantEvaluationRecord['outcome']> {
  const experiment = validPlan().cases.find((entry) => entry.scenario === scenario);
  if (experiment === undefined) throw new Error('Test plan case is missing.');
  return new Map(
    evaluateCheckoutInvariants({
      contractVersion: CHECKOUT_CONTRACT.version,
      experiment,
      attemptId: 'attempt-evaluation',
      snapshot,
      terminalOutcome,
      deadlineElapsed,
      evidenceReferences: ['artifact:snapshot'],
    }).map((entry) => [entry.invariantId, entry.outcome])
  );
}

describe('checkout behavioral contract and fixture manifest', () => {
  it('validates the versioned contract and local-only fixture manifest', () => {
    expect(checkoutContractSchema.parse(CHECKOUT_CONTRACT)).toEqual(CHECKOUT_CONTRACT);
    const manifest = loadCheckoutFixtureManifest();
    expect(checkoutFixtureManifestSchema.parse(manifest)).toMatchObject({
      fixtureId: 'checkout',
      variants: ['reference', 'seeded_teaching'],
      paymentSimulator: 'sqlite_local_only',
      networkAccess: false,
      databaseFiles: { application: 'app.sqlite', paymentLedger: 'ledger.sqlite' },
    });
  });

  it('rejects undeclared contract fields, network access, and duplicate boundaries', () => {
    expect(
      checkoutContractSchema.safeParse({
        ...CHECKOUT_CONTRACT,
        targetUrl: 'https://example.invalid',
      }).success
    ).toBe(false);
    const manifest = loadCheckoutFixtureManifest();
    expect(
      checkoutFixtureManifestSchema.safeParse({ ...manifest, networkAccess: true }).success
    ).toBe(false);
    expect(
      checkoutFixtureManifestSchema.safeParse({
        ...manifest,
        boundaries: [...manifest.boundaries.slice(0, -1), manifest.boundaries[0]],
      }).success
    ).toBe(false);
  });
});

describe('deterministic checkout planning', () => {
  it('enumerates every mandatory control, reachable boundary, and duplicate class reproducibly', () => {
    const first = validPlan();
    const second = validPlan();
    expect(first).toEqual(second);
    expect(first.cases).toHaveLength(15);
    expect(new Set(first.cases.map((entry) => entry.caseClass))).toEqual(
      new Set([
        'control',
        'controlled_interruption',
        'sequential_duplicate',
        'concurrent_double_submit',
      ])
    );
    expect(
      first.cases.filter((entry) => entry.boundaryId !== null).map((entry) => entry.boundaryId)
    ).toEqual(CHECKOUT_CONTRACT.boundaries.map((boundary) => boundary.id));
    expect(first.cases.at(-1)).toMatchObject({
      caseClass: 'concurrent_double_submit',
      schedulingVariant: 'synchronized_before_payment',
      requestedConcurrency: 2,
    });
    expect(first.cases.find((entry) => entry.scenario === 'independent_intents')).toMatchObject({
      schedulingVariant: 'synchronized_before_payment',
      requestedConcurrency: 2,
    });
    expect(first.cases.every((entry) => /^[a-f0-9]{64}$/.test(entry.experimentId))).toBe(true);
    expect(
      createCheckoutExperimentPlan({
        runId,
        variant: 'reference',
        fixtureRevision,
        seed: 43,
        contract: CHECKOUT_CONTRACT,
      }).planDigest
    ).not.toBe(first.planDigest);
  });

  it('holds both double-submit requests at the boundary and releases the second deterministically', async () => {
    const barrier = new TwoRequestBoundaryBarrier();
    let secondContinued = false;
    const first = barrier.arrive(0);
    const second = barrier.arrive(1).then(() => {
      secondContinued = true;
    });

    await barrier.waitForBoth();
    await first;
    expect(secondContinued).toBe(false);
    barrier.releaseSecond();
    await second;
    expect(secondContinued).toBe(true);
  });

  it('rejects plans that omit mandatory cases, exceed artifact budgets, or include unknown priorities', () => {
    const plan = validPlan();
    expect(() => validateAtlasCaseProposal(plan, ['f'.repeat(64)])).toThrow(
      'outside the registered fixture plan'
    );
    expect(() =>
      createCheckoutExperimentPlan({
        runId,
        variant: 'seeded_teaching',
        fixtureRevision,
        contract: CHECKOUT_CONTRACT,
        budget: { maxRetainedArtifacts: 200 },
      })
    ).toThrow('Artifact budget');
    expect(() =>
      createCheckoutExperimentPlan({
        runId,
        variant: 'reference',
        fixtureRevision,
        contract: CHECKOUT_CONTRACT,
        budget: { maxUniqueCases: 14 },
      })
    ).toThrow('unique cases');
    expect(() =>
      createCheckoutExperimentPlan({
        runId,
        variant: 'reference',
        fixtureRevision,
        contract: CHECKOUT_CONTRACT,
        budget: { maxExperimentDurationMs: 60_000, maxTotalRunDurationMs: 300_000 },
      })
    ).toThrow('Total run duration');
  });
});

describe('deterministic checkout invariants', () => {
  it('passes the reference business state and leaves irrelevant invariants not applicable', () => {
    const outcomes = evaluate(makeSnapshot());
    expect(outcomes.get('I1')).toBe('passed');
    expect(outcomes.get('I2')).toBe('passed');
    expect(outcomes.get('I3')).toBe('passed');
    expect(outcomes.get('I4')).toBe('passed');
    expect(outcomes.get('I5')).toBe('passed');
    expect(outcomes.get('I6')).toBe('not_applicable');
    expect(outcomes.get('I7')).toBe('not_applicable');
    expect(() =>
      checkoutSnapshotSchema.parse({
        ...makeSnapshot(),
        logicalIntentIds: ['intent-one', 'intent-one'],
      })
    ).toThrow();
  });

  it('ignores timestamps when comparing business snapshots', () => {
    const before = checkoutSnapshotSchema.parse({
      ...makeSnapshot(),
      operationSequence: [
        {
          sequence: 1,
          intentId: 'intent-one',
          requestId: 'request-one',
          kind: 'payment_committed',
          boundaryId: null,
          createdAt: completedAt,
        },
      ],
    });
    const later = '2026-12-20T12:00:00.000Z';
    const after = checkoutSnapshotSchema.parse({
      ...before,
      capturedAt: later,
      requests: before.requests.map((request) => ({
        ...request,
        createdAt: later,
        completedAt: later,
      })),
      payments: before.payments.map((payment) => ({ ...payment, createdAt: later })),
      orders: before.orders.map((order) => ({ ...order, createdAt: later })),
      confirmations: before.confirmations.map((confirmation) => ({
        ...confirmation,
        createdAt: later,
      })),
      operationSequence: before.operationSequence.map((event) => ({ ...event, createdAt: later })),
    });
    const comparison = compareCheckoutSnapshots(before, after);
    expect(comparison.businessEquivalent).toBe(true);
    expect(comparison.beforeDigest).toBe(comparison.afterDigest);
  });

  it('detects repeated payments, orders, and confirmations for one logical intent', () => {
    const snapshot = makeSnapshot();
    const duplicated = {
      ...snapshot,
      payments: [
        ...snapshot.payments,
        { ...snapshot.payments[0]!, paymentOperationId: 'payment-two', requestId: 'request-two' },
      ],
      orders: [
        ...snapshot.orders,
        { ...snapshot.orders[0]!, orderId: 'order-two', requestId: 'request-two' },
      ],
      confirmations: [
        ...snapshot.confirmations,
        {
          ...snapshot.confirmations[0]!,
          confirmationId: 'confirmation-two',
          requestId: 'request-two',
        },
      ],
    };
    const outcomes = evaluate(duplicated, 'completed', true, 'single_intent_duplicate');
    expect(outcomes.get('I1')).toBe('violated');
    expect(outcomes.get('I2')).toBe('violated');
    expect(outcomes.get('I5')).toBe('violated');
  });

  it('keeps incomplete recovery inconclusive before the deadline and confirms inconsistency after it', () => {
    const snapshot = { ...makeSnapshot(), orders: [], confirmations: [], complete: false };
    expect(evaluate(snapshot, 'completed', false).get('I3')).toBe('inconclusive');
    expect(evaluate(snapshot, 'completed', false).get('I2')).toBe('inconclusive');
    expect(evaluate(snapshot, 'completed', true).get('I3')).toBe('violated');
    expect(evaluate(snapshot, 'completed', true).get('I2')).toBe('violated');
  });

  it('accepts rejected and cancelled outcomes without side effects and flags an unexpected payment', () => {
    const snapshot = makeSnapshot();
    for (const terminalOutcome of ['rejected', 'cancelled'] as const) {
      const sideEffectFree = {
        ...snapshot,
        requests: [
          {
            ...snapshot.requests[0]!,
            status: terminalOutcome,
            response: {
              status: terminalOutcome,
              orderId: null,
              paymentOperationId: null,
              reason: terminalOutcome,
            },
          },
        ],
        payments: [],
        orders: [],
        inventory: [
          {
            ...snapshot.inventory[0]!,
            availableUnits: snapshot.inventory[0]!.initialUnits,
            committedUnits: 0,
          },
        ],
        confirmations: [],
      };
      const outcomes = evaluate(sideEffectFree, terminalOutcome);
      expect(outcomes.get('I1')).toBe('passed');
      expect(outcomes.get('I2')).toBe('passed');
      expect(outcomes.get('I3')).toBe('passed');
      expect(outcomes.get('I5')).toBe('passed');
    }
    const unexpectedPayment = {
      ...snapshot,
      requests: [
        {
          ...snapshot.requests[0]!,
          status: 'rejected' as const,
          response: {
            status: 'rejected' as const,
            orderId: null,
            paymentOperationId: 'payment-one',
            reason: 'unexpected payment',
          },
        },
      ],
      orders: [],
      confirmations: [],
      inventory: [
        {
          ...snapshot.inventory[0]!,
          availableUnits: snapshot.inventory[0]!.initialUnits,
          committedUnits: 0,
        },
      ],
    };
    expect(evaluate(unexpectedPayment, 'rejected').get('I1')).toBe('violated');
  });

  it('accepts a successful compensation and rejects inventory imbalance', () => {
    const snapshot = makeSnapshot();
    const compensated = {
      ...snapshot,
      orders: [],
      confirmations: [],
      compensations: [
        {
          compensationId: 'compensation-one',
          intentId: 'intent-one',
          paymentOperationId: 'payment-one',
          amountMinor: 1999,
          status: 'succeeded' as const,
          reason: 'synthetic recovery',
          createdAt: completedAt,
        },
      ],
    };
    expect(evaluate(compensated, 'compensated').get('I3')).toBe('passed');
    expect(
      evaluate({
        ...snapshot,
        inventory: [{ ...snapshot.inventory[0]!, availableUnits: 20 }],
      }).get('I4')
    ).toBe('violated');
  });

  it('detects unstable repeated outcomes and cross-customer isolation failures', () => {
    const snapshot = makeSnapshot();
    const unstable = {
      ...snapshot,
      requests: [
        ...snapshot.requests,
        {
          ...snapshot.requests[0]!,
          requestId: 'request-two',
          status: 'failed' as const,
          response: {
            status: 'failed' as const,
            orderId: null,
            paymentOperationId: null,
            reason: 'transient failure',
          },
        },
      ],
    };
    expect(evaluate(unstable, 'completed', true, 'single_intent_duplicate').get('I6')).toBe(
      'violated'
    );

    const independent = {
      ...snapshot,
      logicalIntentIds: ['intent-one', 'intent-two'],
      requests: [
        ...snapshot.requests,
        { ...snapshot.requests[0]!, requestId: 'request-two', intentId: 'intent-two' },
      ],
      payments: [
        ...snapshot.payments,
        {
          ...snapshot.payments[0]!,
          paymentOperationId: 'payment-two',
          requestId: 'request-two',
          intentId: 'intent-two',
        },
      ],
      orders: [
        ...snapshot.orders,
        {
          ...snapshot.orders[0]!,
          orderId: 'order-two',
          requestId: 'request-two',
          intentId: 'intent-two',
        },
      ],
      confirmations: [
        ...snapshot.confirmations,
        {
          ...snapshot.confirmations[0]!,
          confirmationId: 'confirmation-two',
          requestId: 'request-two',
          orderId: 'order-two',
          intentId: 'intent-two',
        },
      ],
      inventory: [{ ...snapshot.inventory[0]!, availableUnits: 18, committedUnits: 2 }],
    };
    expect(evaluate(independent, 'completed', true, 'independent_intents').get('I7')).toBe(
      'violated'
    );
  });
});

describe('coverage and failure grouping', () => {
  it('reports declared, reachable, attempted, observed, invariant, and recovery counts separately', () => {
    const plan = validPlan();
    const cases = plan.cases.slice(0, 2);
    const matrix = buildCoverageMatrix({
      declaredBoundaries: CHECKOUT_CONTRACT.boundaries,
      cases,
      caseStatuses: cases.map((entry, index) => ({
        experimentId: entry.experimentId,
        status: index === 0 ? 'completed' : 'inconclusive',
      })),
      attempts: [
        {
          experimentId: cases[0]!.experimentId,
          caseClass: cases[0]!.caseClass,
          status: 'completed',
          outcome: 'passed',
          recoveryCompleted: false,
          observedBoundaryIds: CHECKOUT_CONTRACT.boundaries.map((boundary) => boundary.id),
          invariantOutcomes: ['passed', 'passed'],
        },
        {
          experimentId: cases[1]!.experimentId,
          caseClass: cases[1]!.caseClass,
          status: 'interrupted',
          outcome: 'inconclusive',
          recoveryCompleted: false,
          observedBoundaryIds: [],
          invariantOutcomes: ['inconclusive'],
        },
      ],
    });
    expect(matrix.boundaries.coverage).toBe(1);
    expect(matrix.experiments.uniqueCases).toBe(2);
    expect(matrix.experiments.completedCases).toBe(1);
    expect(matrix.experiments.inconclusiveCases).toBe(1);
    expect(matrix.recovery.plannedInterruptionCases).toBe(0);
    expect(matrix.recovery.workerInterruptedAttempts).toBe(1);
    expect(matrix.formula.invariantOutcomeCounts).toContain('including repetitions');
    expect(coverageMatrixSchema.parse(matrix)).toEqual(matrix);
  });

  it('marks a targeted boundary unreachable even when other cases observed it', () => {
    const plan = validPlan();
    const targetCase = plan.cases.find((entry) => entry.caseClass === 'controlled_interruption');
    expect(targetCase?.boundaryId).not.toBeNull();
    if (targetCase === undefined || targetCase.boundaryId === null) {
      throw new Error('The deterministic plan must include boundary interruptions.');
    }
    const matrix = buildCoverageMatrix({
      declaredBoundaries: CHECKOUT_CONTRACT.boundaries,
      cases: [targetCase],
      caseStatuses: [{ experimentId: targetCase.experimentId, status: 'unreachable' }],
      attempts: [
        {
          experimentId: targetCase.experimentId,
          caseClass: targetCase.caseClass,
          status: 'completed',
          outcome: 'inconclusive',
          recoveryCompleted: false,
          observedBoundaryIds: CHECKOUT_CONTRACT.boundaries
            .map((boundary) => boundary.id)
            .filter((id) => id !== targetCase.boundaryId),
          invariantOutcomes: ['inconclusive'],
        },
      ],
    });
    expect(matrix.boundaries.unreachable).toContain(targetCase.boundaryId);
  });

  it('does not count a recovered interrupted attempt as a case-level inconclusive result', () => {
    const plan = validPlan();
    const cases = plan.cases.slice(0, 2);
    const matrix = buildCoverageMatrix({
      declaredBoundaries: CHECKOUT_CONTRACT.boundaries,
      cases,
      caseStatuses: cases.map((entry) => ({
        experimentId: entry.experimentId,
        status: 'completed',
      })),
      attempts: [
        {
          experimentId: cases[0]!.experimentId,
          caseClass: cases[0]!.caseClass,
          status: 'interrupted',
          outcome: 'inconclusive',
          recoveryCompleted: false,
          observedBoundaryIds: [],
          invariantOutcomes: [],
        },
        {
          experimentId: cases[0]!.experimentId,
          caseClass: cases[0]!.caseClass,
          status: 'completed',
          outcome: 'passed',
          recoveryCompleted: false,
          observedBoundaryIds: [],
          invariantOutcomes: ['passed'],
        },
        {
          experimentId: cases[1]!.experimentId,
          caseClass: cases[1]!.caseClass,
          status: 'completed',
          outcome: 'passed',
          recoveryCompleted: false,
          observedBoundaryIds: [],
          invariantOutcomes: ['passed'],
        },
      ],
    });
    expect(matrix.experiments.passedCases).toBe(2);
    expect(matrix.experiments.inconclusiveCases).toBe(0);
    expect(matrix.recovery.workerInterruptedAttempts).toBe(1);
  });

  it('creates stable semantic fingerprints and retains grouped attempts and observations', () => {
    const plan = validPlan();
    const experiment = plan.cases[0]!;
    const fingerprint = (paymentId: string) =>
      createFailureFingerprint({
        contractId: CHECKOUT_CONTRACT.contractId,
        invariantId: 'I1',
        logicalWorkflow: experiment.scenario,
        boundaryId: experiment.boundaryId,
        caseDigest: experiment.caseDigest,
        expected: { maximumPerLogicalIntent: 1 },
        observed: { unexpectedPaymentIds: [paymentId], capturedAt: completedAt },
      });
    expect(fingerprint('payment-one')).toBe(fingerprint('payment-two'));

    const evaluation = (
      attemptId: string,
      outcome: 'passed' | 'violated'
    ): InvariantEvaluationRecord => ({
      invariantId: 'I1',
      contractVersion: CHECKOUT_CONTRACT.version,
      experimentId: experiment.experimentId,
      attemptId,
      expected: { maximumPerLogicalIntent: 1 },
      observed: { unexpectedPaymentIds: ['payment-one'] },
      outcome,
      explanation: 'One payment per intent is expected.',
      evidenceReferences: [`artifact:${attemptId}`],
    });
    const summaries = buildFailureGroupSummaries({
      evaluations: [evaluation('attempt-one', 'violated'), evaluation('attempt-two', 'violated')],
      cases: [experiment],
      attemptTimes: new Map([
        ['attempt-one', '2026-12-19T12:00:00.000Z'],
        ['attempt-two', '2026-12-19T12:01:00.000Z'],
      ]),
      sourceRevision: 'revision-one',
      evidenceQualityByAttempt: new Map([
        ['attempt-one', 'complete'],
        ['attempt-two', 'partial'],
      ]),
      evidenceReferencesByAttempt: new Map([
        ['attempt-one', ['artifact:one']],
        ['attempt-two', ['artifact:two']],
      ]),
    });
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({
      kind: 'application',
      attemptCount: 2,
      violationCount: 2,
      classification: 'reproducible',
      evidenceQuality: 'partial',
      sourceRevision: 'revision-one',
      attemptIds: ['attempt-one', 'attempt-two'],
      evidenceReferences: ['artifact:one', 'artifact:two'],
    });
    expect(summaries[0]?.firstObservation).toMatchObject({ attemptId: 'attempt-one' });
    expect(summaries[0]?.lastObservation).toMatchObject({ attemptId: 'attempt-two' });
    expect(
      classifyReproduction(['violated', 'passed'], ['attempt-one', 'attempt-two']).classification
    ).toBe('intermittent');
  });
});
