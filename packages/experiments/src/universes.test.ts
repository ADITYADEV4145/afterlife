import { describe, expect, it } from 'vitest';
import {
  universeReplayBundleSchema,
  type UniverseObservation,
} from '@afterlife/dashboard-contract';
import { checkoutSnapshotSchema, type CheckoutSnapshot } from './evaluation.js';
import {
  buildUniverseComparisonTable,
  notRunUniverseObservation,
  renderUniverseComparisonTable,
  type UniverseComparisonEntry,
} from './universes.js';

const capturedAt = '2026-12-20T12:00:00.000Z';

function snapshot(availableUnits: number, committedUnits: number): CheckoutSnapshot {
  return checkoutSnapshotSchema.parse({
    snapshotVersion: 1,
    fixtureId: 'checkout',
    variant: 'reference',
    fixtureRevision: 'a'.repeat(64),
    experimentId: 'experiment-1',
    attemptId: 'attempt-1',
    seed: 7,
    logicalIntentIds: [],
    requests: [],
    payments: [],
    orders: [],
    inventory: [
      {
        sku: 'synthetic-widget',
        initialUnits: 20,
        availableUnits,
        committedUnits,
        discardedUnits: 0,
        restockedUnits: 0,
      },
    ],
    confirmations: [],
    compensations: [],
    operationSequence: [],
    currentBoundary: null,
    capturedAt,
    complete: true,
  });
}

function observation(
  inventoryChange: number | null,
  committedUnits: number | null
): UniverseObservation {
  return {
    status: 'completed',
    reason: null,
    measurements: {
      successfulPayments: 1,
      committedOrders: 1,
      inventoryChange,
      committedUnits,
      confirmations: 1,
    },
    persistedRequestStates: [{ intentId: 'intent-1', status: 'completed' }],
    invariantResults: { I1: 'passed' },
    businessEquivalent: null,
  };
}

describe('parallel universe comparison', () => {
  it('treats an idempotent successful retry as the same business outcome', () => {
    const normalSnapshot = checkoutSnapshotSchema.parse({
      ...snapshot(19, 1),
      logicalIntentIds: ['intent-1'],
      requests: [
        {
          requestId: 'request-1',
          intentId: 'intent-1',
          customerId: 'customer-1',
          sku: 'synthetic-widget',
          quantity: 1,
          status: 'completed',
          createdAt: capturedAt,
          completedAt: capturedAt,
          response: {
            status: 'completed',
            orderId: 'order-1',
            paymentOperationId: 'payment-1',
            reason: null,
          },
        },
      ],
      payments: [
        {
          paymentOperationId: 'payment-1',
          idempotencyKey: 'intent-1',
          intentId: 'intent-1',
          requestId: 'request-1',
          customerId: 'customer-1',
          amountMinor: 1250,
          currency: 'USD',
          status: 'succeeded',
          createdAt: capturedAt,
        },
      ],
      orders: [
        {
          orderId: 'order-1',
          intentId: 'intent-1',
          requestId: 'request-1',
          customerId: 'customer-1',
          sku: 'synthetic-widget',
          quantity: 1,
          amountMinor: 1250,
          status: 'committed',
          createdAt: capturedAt,
        },
      ],
      confirmations: [
        {
          confirmationId: 'confirmation-1',
          intentId: 'intent-1',
          orderId: 'order-1',
          requestId: 'request-1',
          status: 'sent',
          createdAt: capturedAt,
        },
      ],
      operationSequence: [
        {
          sequence: 0,
          intentId: 'intent-1',
          requestId: 'request-1',
          kind: 'checkout_completed',
          boundaryId: null,
          createdAt: capturedAt,
        },
      ],
    });
    const retrySnapshot = checkoutSnapshotSchema.parse({
      ...normalSnapshot,
      variant: 'seeded_teaching',
      fixtureRevision: 'b'.repeat(64),
      attemptId: 'attempt-2',
      requests: [
        ...normalSnapshot.requests,
        {
          requestId: 'request-2',
          intentId: 'intent-1',
          customerId: 'customer-1',
          sku: 'synthetic-widget',
          quantity: 1,
          status: 'completed',
          createdAt: '2026-12-20T12:01:00.000Z',
          completedAt: '2026-12-20T12:01:00.000Z',
          response: {
            status: 'completed',
            orderId: 'order-1',
            paymentOperationId: 'payment-1',
            reason: null,
          },
        },
      ],
      operationSequence: [
        ...normalSnapshot.operationSequence,
        {
          sequence: 1,
          intentId: 'intent-1',
          requestId: 'request-2',
          kind: 'checkout_retry_returned_existing',
          boundaryId: null,
          createdAt: '2026-12-20T12:01:00.000Z',
        },
      ],
    });

    const rows = buildUniverseComparisonTable([
      {
        universe: 'normal',
        boundaryId: null,
        status: 'completed',
        reason: null,
        expected: observation(1, 1),
        observed: observation(1, 1),
        observedSnapshot: normalSnapshot,
      },
      {
        universe: 'interrupted_retry',
        boundaryId: 'after_payment_commit',
        status: 'completed',
        reason: null,
        expected: observation(1, 1),
        observed: observation(1, 1),
        observedSnapshot: retrySnapshot,
      },
    ]);

    expect(rows[1]?.businessEquivalent).toBe(true);
  });

  it('compares measured business state with the normal universe snapshot', () => {
    const normalSnapshot = snapshot(19, 1);
    const equivalentSnapshot = checkoutSnapshotSchema.parse({
      ...normalSnapshot,
      capturedAt: '2026-12-20T12:01:00.000Z',
    });
    const changedSnapshot = snapshot(18, 2);
    const entries: UniverseComparisonEntry[] = [
      {
        universe: 'normal',
        boundaryId: null,
        status: 'completed',
        reason: null,
        expected: observation(1, 1),
        observed: observation(1, 1),
        observedSnapshot: normalSnapshot,
      },
      {
        universe: 'interrupted_retry',
        boundaryId: 'after_payment_commit',
        status: 'completed',
        reason: null,
        expected: observation(1, 1),
        observed: observation(2, 2),
        observedSnapshot: changedSnapshot,
      },
      {
        universe: 'repaired',
        boundaryId: 'after_payment_commit',
        status: 'not_run',
        reason: 'no_repaired_candidate',
        expected: observation(1, 1),
        observed: notRunUniverseObservation('no_repaired_candidate'),
        observedSnapshot: null,
      },
    ];

    const rows = buildUniverseComparisonTable(entries);

    expect(rows.map((row) => row.businessEquivalent)).toEqual([true, false, null]);
    const rendered = renderUniverseComparisonTable(rows);
    expect(rendered).toContain('Universe');
    expect(rendered).toContain('interrupted_retry');
    expect(rendered).toContain('not_run: no_repaired_candidate');
    expect(rows[2]).toMatchObject({
      universe: 'repaired',
      status: 'not_run',
      reason: 'no_repaired_candidate',
      observed: { status: 'not_run', reason: 'no_repaired_candidate' },
    });
    expect(
      buildUniverseComparisonTable([
        entries[0]!,
        { ...entries[1]!, observedSnapshot: equivalentSnapshot },
      ])[1]?.businessEquivalent
    ).toBe(true);
  });

  it('round-trips a fixture-only replay bundle through its schema', () => {
    const result = observation(1, 1);
    const bundle = {
      schemaVersion: 1,
      mode: 'fixture_test',
      universe: 'normal',
      sourceRunId: 'source-run-1',
      sourceRevision: 'c'.repeat(40),
      seed: 7,
      fixtureRevision: 'a'.repeat(64),
      variant: 'seeded_teaching',
      expectedVariant: 'reference',
      initialState: { inventory: [] },
      events: [],
      interruptionSchedule: [],
      expectedOutcome: [{ boundaryId: null, outcome: result }],
      observedOutcome: [{ boundaryId: null, outcome: result }],
      verificationDecisions: [{ invariantId: 'I1', outcome: 'passed' }],
      repairId: null,
    };

    expect(universeReplayBundleSchema.parse(bundle)).toEqual(bundle);
  });

  it('keeps a missing repaired candidate explicitly not run', () => {
    expect(notRunUniverseObservation('no_repaired_candidate')).toMatchObject({
      status: 'not_run',
      reason: 'no_repaired_candidate',
      measurements: {
        successfulPayments: null,
        committedOrders: null,
        inventoryChange: null,
        committedUnits: null,
        confirmations: null,
      },
    });
  });

  it('preserves missing candidate diff evidence as a not-run reason', () => {
    const missingDiff = notRunUniverseObservation('candidate_diff_missing');
    expect(missingDiff).toMatchObject({
      status: 'not_run',
      reason: 'candidate_diff_missing',
      measurements: {
        successfulPayments: null,
        committedOrders: null,
        inventoryChange: null,
        committedUnits: null,
        confirmations: null,
      },
    });
  });
});
