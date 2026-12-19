import { z } from 'zod';
import { compareCodeUnits } from '@afterlife/domain';
import type { CheckoutVariant } from './contract.js';
import { canonicalJson, digestJson } from './canonical.js';
import type { PlannedCheckoutCase } from './planner.js';

export const experimentOutcomeSchema = z.enum([
  'passed',
  'violated',
  'inconclusive',
  'not_applicable',
]);
export type ExperimentOutcome = z.infer<typeof experimentOutcomeSchema>;

const checkoutRequestSchema = z
  .object({
    requestId: z.string().min(1),
    intentId: z.string().min(1),
    customerId: z.string().min(1),
    sku: z.string().min(1),
    quantity: z.number().int().positive(),
    status: z.enum(['started', 'completed', 'rejected', 'cancelled', 'failed']),
    createdAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    response: z
      .object({
        status: z.enum(['completed', 'rejected', 'cancelled', 'failed']),
        orderId: z.string().nullable(),
        paymentOperationId: z.string().nullable(),
        reason: z.string().nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();

const checkoutPaymentSchema = z
  .object({
    paymentOperationId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    intentId: z.string().min(1),
    requestId: z.string().min(1),
    customerId: z.string().min(1),
    amountMinor: z.number().int().nonnegative(),
    currency: z.literal('USD'),
    status: z.enum(['succeeded', 'failed']),
    createdAt: z.string().datetime(),
  })
  .strict();

const checkoutOrderSchema = z
  .object({
    orderId: z.string().min(1),
    intentId: z.string().min(1),
    requestId: z.string().min(1),
    customerId: z.string().min(1),
    sku: z.string().min(1),
    quantity: z.number().int().positive(),
    amountMinor: z.number().int().nonnegative(),
    status: z.enum(['committed', 'cancelled']),
    createdAt: z.string().datetime(),
  })
  .strict();

const checkoutInventorySchema = z
  .object({
    sku: z.string().min(1),
    initialUnits: z.number().int().nonnegative(),
    availableUnits: z.number().int().nonnegative(),
    committedUnits: z.number().int().nonnegative(),
    discardedUnits: z.number().int().nonnegative(),
    restockedUnits: z.number().int().nonnegative(),
  })
  .strict();

const checkoutConfirmationSchema = z
  .object({
    confirmationId: z.string().min(1),
    intentId: z.string().min(1),
    orderId: z.string().min(1),
    requestId: z.string().min(1),
    status: z.enum(['queued', 'sent', 'cancelled']),
    createdAt: z.string().datetime(),
  })
  .strict();

const checkoutCompensationSchema = z
  .object({
    compensationId: z.string().min(1),
    intentId: z.string().min(1),
    paymentOperationId: z.string().min(1),
    amountMinor: z.number().int().nonnegative(),
    status: z.literal('succeeded'),
    reason: z.string().min(1),
    createdAt: z.string().datetime(),
  })
  .strict();

const checkoutOperationEventSchema = z
  .object({
    sequence: z.number().int().nonnegative(),
    intentId: z.string().min(1),
    requestId: z.string().min(1),
    kind: z.string().min(1),
    boundaryId: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

export const checkoutSnapshotSchema = z
  .object({
    snapshotVersion: z.literal(1),
    fixtureId: z.literal('checkout'),
    variant: z.enum(['reference', 'seeded_teaching']),
    fixtureRevision: z.string().regex(/^[a-f0-9]{64}$/),
    experimentId: z.string().min(1),
    attemptId: z.string().min(1),
    seed: z.number().int().nonnegative(),
    logicalIntentIds: z.array(z.string().min(1)),
    requests: z.array(checkoutRequestSchema),
    payments: z.array(checkoutPaymentSchema),
    orders: z.array(checkoutOrderSchema),
    inventory: z.array(checkoutInventorySchema),
    confirmations: z.array(checkoutConfirmationSchema),
    compensations: z.array(checkoutCompensationSchema),
    operationSequence: z.array(checkoutOperationEventSchema),
    currentBoundary: z.string().nullable(),
    capturedAt: z.string().datetime(),
    complete: z.boolean(),
  })
  .strict()
  .superRefine((snapshot, context) => {
    if (new Set(snapshot.logicalIntentIds).size !== snapshot.logicalIntentIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Logical intent identifiers in a snapshot must be unique.',
        path: ['logicalIntentIds'],
      });
    }
  });
export type CheckoutSnapshot = z.infer<typeof checkoutSnapshotSchema>;

export interface CheckoutEvaluationInput {
  readonly contractVersion: string;
  readonly experiment: PlannedCheckoutCase;
  readonly attemptId: string;
  readonly snapshot: CheckoutSnapshot;
  readonly terminalOutcome: 'completed' | 'rejected' | 'cancelled' | 'compensated' | 'incomplete';
  readonly deadlineElapsed: boolean;
  readonly infrastructureError?: string;
  readonly evidenceReferences: readonly string[];
}

export interface InvariantEvaluationRecord {
  readonly invariantId: `I${1 | 2 | 3 | 4 | 5 | 6 | 7}`;
  readonly contractVersion: string;
  readonly experimentId: string;
  readonly attemptId: string;
  readonly expected: Readonly<Record<string, unknown>>;
  readonly observed: Readonly<Record<string, unknown>>;
  readonly outcome: ExperimentOutcome;
  readonly explanation: string;
  readonly evidenceReferences: readonly string[];
}

function targetIntentIds(snapshot: CheckoutSnapshot): string[] {
  return [...snapshot.logicalIntentIds].sort(compareCodeUnits);
}

function evaluation(
  input: CheckoutEvaluationInput,
  invariantId: InvariantEvaluationRecord['invariantId'],
  expected: Readonly<Record<string, unknown>>,
  observed: Readonly<Record<string, unknown>>,
  outcome: ExperimentOutcome,
  explanation: string
): InvariantEvaluationRecord {
  return {
    invariantId,
    contractVersion: input.contractVersion,
    experimentId: input.experiment.experimentId,
    attemptId: input.attemptId,
    expected,
    observed,
    outcome,
    explanation,
    evidenceReferences: [...input.evidenceReferences],
  };
}

function incompleteOutcome(input: CheckoutEvaluationInput): ExperimentOutcome | undefined {
  if (
    input.infrastructureError !== undefined ||
    (!input.deadlineElapsed && (!input.snapshot.complete || input.terminalOutcome === 'incomplete'))
  ) {
    return 'inconclusive';
  }
  return undefined;
}

function expectedTerminal(input: CheckoutEvaluationInput): string {
  return input.terminalOutcome;
}

export function evaluateCheckoutInvariants(
  input: CheckoutEvaluationInput
): InvariantEvaluationRecord[] {
  const snapshot = checkoutSnapshotSchema.parse(input.snapshot);
  const ids = targetIntentIds(snapshot);
  const successfulPayments = snapshot.payments.filter((payment) => payment.status === 'succeeded');
  const committedOrders = snapshot.orders.filter((order) => order.status === 'committed');
  const completeOutcome = incompleteOutcome({ ...input, snapshot });
  const terminal = expectedTerminal(input);

  const byIntent = <T extends { intentId: string }>(entries: readonly T[], intentId: string) =>
    entries.filter((entry) => entry.intentId === intentId);

  const paymentCountsByIntent = ids.map((intentId) => ({
    intentId,
    count: byIntent(successfulPayments, intentId).length,
  }));
  const unexpectedPaymentIds = successfulPayments
    .filter((payment) => !ids.includes(payment.intentId))
    .map((payment) => payment.paymentOperationId);
  const i1Outcome =
    completeOutcome ??
    (unexpectedPaymentIds.length > 0 || paymentCountsByIntent.some(({ count }) => count > 1)
      ? 'violated'
      : (input.terminalOutcome === 'rejected' || input.terminalOutcome === 'cancelled') &&
          paymentCountsByIntent.some(({ count }) => count > 0)
        ? 'violated'
        : 'passed');

  const expectedOrders = ids.map((intentId) => ({
    intentId,
    count: terminal === 'completed' ? 1 : terminal === 'incomplete' ? null : 0,
    maximumCount: 1,
  }));
  const observedOrders = ids.map((intentId) => ({
    intentId,
    count: byIntent(committedOrders, intentId).length,
  }));
  const i2Outcome =
    completeOutcome ??
    (expectedOrders.some((expected) => {
      const actual = observedOrders.find((entry) => entry.intentId === expected.intentId);
      return expected.count === null
        ? (actual?.count ?? 0) > expected.maximumCount
        : actual?.count !== expected.count;
    }) || committedOrders.some((order) => !ids.includes(order.intentId))
      ? 'violated'
      : 'passed');

  const inconsistentPayments = successfulPayments.filter((payment) => {
    const matchingOrders = committedOrders.filter(
      (order) =>
        order.intentId === payment.intentId &&
        order.amountMinor === payment.amountMinor &&
        order.customerId === payment.customerId
    );
    const compensated = snapshot.compensations.some(
      (entry) =>
        entry.intentId === payment.intentId &&
        entry.paymentOperationId === payment.paymentOperationId &&
        entry.amountMinor === payment.amountMinor &&
        entry.status === 'succeeded'
    );
    return matchingOrders.length === 0 && !compensated;
  });
  const unmatchedOrders = committedOrders.filter(
    (order) =>
      !successfulPayments.some(
        (payment) =>
          payment.intentId === order.intentId &&
          payment.amountMinor === order.amountMinor &&
          payment.customerId === order.customerId
      )
  );
  const inconsistentEffects = [
    ...inconsistentPayments.map((payment) => payment.paymentOperationId),
    ...unmatchedOrders.map((order) => order.orderId),
  ];
  const i3Outcome =
    completeOutcome ??
    (inconsistentEffects.length > 0
      ? input.deadlineElapsed
        ? 'violated'
        : 'inconclusive'
      : 'passed');

  const conservationFailures = snapshot.inventory.filter(
    (inventory) =>
      inventory.initialUnits + inventory.restockedUnits !==
      inventory.availableUnits + inventory.committedUnits + inventory.discardedUnits
  );
  const i4Outcome = completeOutcome ?? (conservationFailures.length > 0 ? 'violated' : 'passed');

  const confirmationFailures: string[] = [];
  for (const intentId of ids) {
    const ordersForIntent = byIntent(committedOrders, intentId);
    const activeConfirmations = byIntent(snapshot.confirmations, intentId).filter(
      (confirmation) => confirmation.status !== 'cancelled'
    );
    if (terminal === 'rejected' || terminal === 'cancelled' || terminal === 'compensated') {
      confirmationFailures.push(...activeConfirmations.map(({ confirmationId }) => confirmationId));
      continue;
    }
    if (terminal === 'incomplete') {
      confirmationFailures.push(
        ...activeConfirmations.slice(1).map(({ confirmationId }) => confirmationId)
      );
      continue;
    }
    confirmationFailures.push(
      ...ordersForIntent
        .filter(
          (order) =>
            activeConfirmations.filter((confirmation) => confirmation.orderId === order.orderId)
              .length !== 1
        )
        .map(({ orderId }) => orderId)
    );
  }
  const duplicateConfirmations = ids.some(
    (intentId) =>
      byIntent(snapshot.confirmations, intentId).filter(
        (confirmation) => confirmation.status !== 'cancelled'
      ).length > 1
  );
  const orphanConfirmations = snapshot.confirmations.filter(
    (confirmation) =>
      confirmation.status !== 'cancelled' &&
      !committedOrders.some(
        (order) =>
          order.intentId === confirmation.intentId && order.orderId === confirmation.orderId
      )
  );
  const i5Outcome =
    completeOutcome ??
    (confirmationFailures.length > 0 || duplicateConfirmations || orphanConfirmations.length > 0
      ? 'violated'
      : 'passed');

  const terminalResponses = snapshot.requests
    .filter((request) => ids.includes(request.intentId) && request.response !== null)
    .map((request) => ({
      intentId: request.intentId,
      status: request.response?.status ?? null,
      orderId: request.response?.orderId ?? null,
      paymentOperationId: request.response?.paymentOperationId ?? null,
      reason: request.response?.reason ?? null,
    }));
  const responseSignaturesByIntent = new Map<string, Set<string>>();
  for (const response of terminalResponses) {
    const signatures = responseSignaturesByIntent.get(response.intentId) ?? new Set<string>();
    signatures.add(
      JSON.stringify([
        response.status,
        response.orderId,
        response.paymentOperationId,
        response.reason,
      ])
    );
    responseSignaturesByIntent.set(response.intentId, signatures);
  }
  const repeatedIntentResponses = [...responseSignaturesByIntent.entries()].filter(
    ([intentId]) =>
      terminalResponses.filter((response) => response.intentId === intentId).length > 1
  );
  const unstableIntents = repeatedIntentResponses
    .filter(([, signatures]) => signatures.size > 1)
    .map(([intentId]) => intentId);
  const i6Outcome =
    completeOutcome ??
    (repeatedIntentResponses.length === 0
      ? 'not_applicable'
      : unstableIntents.length > 0
        ? 'violated'
        : 'passed');

  let i7Outcome: ExperimentOutcome;
  let customerMismatchCount = 0;
  let customerIntentCardinalityFailures = 0;
  const independentCustomerCount = new Set(
    snapshot.requests
      .filter((request) => ids.includes(request.intentId))
      .map((request) => request.customerId)
  ).size;
  if (input.experiment.scenario !== 'independent_intents') {
    i7Outcome = 'not_applicable';
  } else if (completeOutcome !== undefined) {
    i7Outcome = completeOutcome;
  } else {
    const intentCount = new Set(ids).size;
    const paymentIntentCount = new Set(
      successfulPayments.filter((payment) => ids.includes(payment.intentId)).map((p) => p.intentId)
    ).size;
    const orderIntentCount = new Set(
      committedOrders.filter((order) => ids.includes(order.intentId)).map((o) => o.intentId)
    ).size;
    const paymentIds = new Set(
      successfulPayments
        .filter((payment) => ids.includes(payment.intentId))
        .map((p) => p.paymentOperationId)
    );
    const orderIds = new Set(
      committedOrders.filter((order) => ids.includes(order.intentId)).map((o) => o.orderId)
    );
    const expectedCustomersByIntent = new Map<string, Set<string>>();
    for (const request of snapshot.requests.filter((entry) => ids.includes(entry.intentId))) {
      const customers = expectedCustomersByIntent.get(request.intentId) ?? new Set<string>();
      customers.add(request.customerId);
      expectedCustomersByIntent.set(request.intentId, customers);
    }
    const customerMismatchIds = [
      ...successfulPayments
        .filter(
          (payment) =>
            ids.includes(payment.intentId) &&
            !expectedCustomersByIntent.get(payment.intentId)?.has(payment.customerId)
        )
        .map((payment) => payment.paymentOperationId),
      ...committedOrders
        .filter(
          (order) =>
            ids.includes(order.intentId) &&
            !expectedCustomersByIntent.get(order.intentId)?.has(order.customerId)
        )
        .map((order) => order.orderId),
    ];
    customerMismatchCount = customerMismatchIds.length;
    customerIntentCardinalityFailures = [...expectedCustomersByIntent.values()].filter(
      (customers) => customers.size !== 1
    ).length;
    const independentCustomersByIntent = new Set(
      [...expectedCustomersByIntent.values()].flatMap((customers) => [...customers])
    ).size;
    i7Outcome =
      intentCount < 2 ||
      paymentIntentCount !== intentCount ||
      orderIntentCount !== intentCount ||
      paymentIds.size !== paymentIntentCount ||
      orderIds.size !== orderIntentCount ||
      independentCustomersByIntent < intentCount ||
      customerIntentCardinalityFailures > 0 ||
      customerMismatchIds.length > 0
        ? 'violated'
        : 'passed';
  }

  return [
    evaluation(
      input,
      'I1',
      {
        rule: 'successful payments per logical intent <= 1',
        maximumPerLogicalIntent: 1,
        rejectedOrCancelledRequiresZero: true,
      },
      { paymentCountsByIntent, unexpectedPaymentIds },
      i1Outcome,
      i1Outcome === 'violated'
        ? 'The observed ledger contains multiple successful payment effects for one logical intent or a rejected checkout.'
        : 'Payment effect cardinality matches the declared logical-intent limit.'
    ),
    evaluation(
      input,
      'I2',
      {
        terminalOutcome: terminal,
        ordersPerIntent:
          terminal === 'completed'
            ? 'exactly_one'
            : terminal === 'incomplete'
              ? 'at_most_one'
              : 'zero',
      },
      {
        orderCounts: observedOrders.map((order) => order.count).sort((left, right) => left - right),
        extraOrderCount: committedOrders.filter((order) => !ids.includes(order.intentId)).length,
      },
      i2Outcome,
      i2Outcome === 'violated'
        ? 'The final order count does not match the terminal outcome declared by the contract.'
        : 'Order cardinality matches the contract for the observed intent set.'
    ),
    evaluation(
      input,
      'I3',
      {
        paymentRequiresMatchingOrderOrCompensation: true,
        matchingFields: ['intentId', 'customerId', 'amountMinor'],
      },
      {
        inconsistentPaymentIds: inconsistentEffects,
      },
      i3Outcome,
      i3Outcome === 'violated'
        ? 'A payment or committed order lacks a matching customer, amount, order, or successful compensation.'
        : 'Payments and committed orders agree on logical intent, customer, and amount or are explicitly compensated.'
    ),
    evaluation(
      input,
      'I4',
      { formula: 'initial + restocked = available + committed + discarded' },
      {
        failures: conservationFailures.map((inventory) => ({
          sku: inventory.sku,
          initialUnits: inventory.initialUnits,
          restockedUnits: inventory.restockedUnits,
          availableUnits: inventory.availableUnits,
          committedUnits: inventory.committedUnits,
          discardedUnits: inventory.discardedUnits,
        })),
      },
      i4Outcome,
      i4Outcome === 'violated'
        ? 'Observed inventory quantities do not conserve the declared synthetic stock.'
        : 'Observed inventory quantities satisfy the conservation equation.'
    ),
    evaluation(
      input,
      'I5',
      {
        terminalOutcome: terminal,
        confirmations:
          terminal === 'completed'
            ? 'exactly_one_per_order'
            : terminal === 'incomplete'
              ? 'at_most_one_per_intent'
              : 'none',
      },
      {
        missingOrDuplicatedOrderCount: confirmationFailures.length,
        duplicateIntentCount: duplicateConfirmations,
        orphanConfirmationCount: orphanConfirmations.length,
      },
      i5Outcome,
      i5Outcome === 'violated'
        ? 'Confirmation cardinality or order association does not match the terminal business outcome.'
        : 'Confirmation cardinality and order association match the terminal business outcome.'
    ),
    evaluation(
      input,
      'I6',
      { repeatedIntentResponses: 'identical terminal projection per logical intent' },
      {
        terminalResponseCount: terminalResponses.length,
        repeatedIntentCount: repeatedIntentResponses.length,
        unstableIntentIds: unstableIntents,
      },
      i6Outcome,
      i6Outcome === 'violated'
        ? 'Repeated transport requests for the same intent returned incompatible terminal outcomes.'
        : i6Outcome === 'not_applicable'
          ? 'Only one terminal response was observed for this intent.'
          : 'Repeated transport requests returned a stable terminal business outcome.'
    ),
    evaluation(
      input,
      'I7',
      {
        independentIntentsHaveDistinctPaymentAndOrderIds: true,
        customersAreDistinctPerIntent: true,
      },
      {
        intentCount: new Set(ids).size,
        paymentIntentCount: new Set(
          successfulPayments
            .filter((payment) => ids.includes(payment.intentId))
            .map((p) => p.intentId)
        ).size,
        orderIntentCount: new Set(
          committedOrders.filter((order) => ids.includes(order.intentId)).map((o) => o.intentId)
        ).size,
        independentCustomerCount,
        customerMismatchCount,
        customerIntentCardinalityFailures,
      },
      i7Outcome,
      i7Outcome === 'violated'
        ? 'Independent customer intents did not produce independent business outcomes.'
        : i7Outcome === 'not_applicable'
          ? 'The experiment did not contain independent checkout intents.'
          : 'Independent intents retained distinct payment and order effects.'
    ),
  ];
}

export function summarizeEvaluationOutcomes(evaluations: readonly InvariantEvaluationRecord[]): {
  readonly passed: number;
  readonly violated: number;
  readonly inconclusive: number;
  readonly notApplicable: number;
} {
  return evaluations.reduce(
    (summary, result) => {
      if (result.outcome === 'passed') summary.passed += 1;
      else if (result.outcome === 'violated') summary.violated += 1;
      else if (result.outcome === 'inconclusive') summary.inconclusive += 1;
      else summary.notApplicable += 1;
      return summary;
    },
    { passed: 0, violated: 0, inconclusive: 0, notApplicable: 0 }
  );
}

export function checkoutStateProjection(snapshot: CheckoutSnapshot): unknown {
  return {
    fixtureId: snapshot.fixtureId,
    variant: snapshot.variant satisfies CheckoutVariant,
    fixtureRevision: snapshot.fixtureRevision,
    logicalIntentIds: [...snapshot.logicalIntentIds].sort(compareCodeUnits),
    requests: snapshot.requests
      .map(({ response, intentId, status }) => ({ intentId, status, response }))
      .sort((a, b) => compareCodeUnits(canonicalJson(a), canonicalJson(b))),
    payments: snapshot.payments
      .map(({ paymentOperationId, intentId, customerId, amountMinor, currency, status }) => ({
        paymentOperationId,
        intentId,
        customerId,
        amountMinor,
        currency,
        status,
      }))
      .sort((a, b) => compareCodeUnits(a.paymentOperationId, b.paymentOperationId)),
    orders: snapshot.orders
      .map(({ orderId, intentId, customerId, sku, quantity, amountMinor, status }) => ({
        orderId,
        intentId,
        customerId,
        sku,
        quantity,
        amountMinor,
        status,
      }))
      .sort((a, b) => compareCodeUnits(a.orderId, b.orderId)),
    inventory: [...snapshot.inventory].sort((a, b) => compareCodeUnits(a.sku, b.sku)),
    confirmations: snapshot.confirmations
      .map(({ confirmationId, intentId, orderId, status }) => ({
        confirmationId,
        intentId,
        orderId,
        status,
      }))
      .sort((a, b) => compareCodeUnits(a.confirmationId, b.confirmationId)),
    compensations: snapshot.compensations
      .map(({ compensationId, intentId, paymentOperationId, amountMinor, status, reason }) => ({
        compensationId,
        intentId,
        paymentOperationId,
        amountMinor,
        status,
        reason,
      }))
      .sort((a, b) => compareCodeUnits(a.compensationId, b.compensationId)),
    operationSequence: snapshot.operationSequence.map(({ intentId, kind, boundaryId }) => ({
      intentId,
      kind,
      boundaryId,
    })),
  };
}

export function compareCheckoutSnapshots(
  before: CheckoutSnapshot,
  after: CheckoutSnapshot
): {
  readonly businessEquivalent: boolean;
  readonly beforeDigest: string;
  readonly afterDigest: string;
  readonly ignoredFields: readonly string[];
} {
  const beforeDigest = digestJson(checkoutStateProjection(checkoutSnapshotSchema.parse(before)));
  const afterDigest = digestJson(checkoutStateProjection(checkoutSnapshotSchema.parse(after)));
  return {
    businessEquivalent: beforeDigest === afterDigest,
    beforeDigest,
    afterDigest,
    ignoredFields: [
      'capturedAt',
      'requests.createdAt',
      'requests.completedAt',
      'payments.createdAt',
      'orders.createdAt',
      'confirmations.createdAt',
      'compensations.createdAt',
      'operationSequence.createdAt',
    ],
  };
}
