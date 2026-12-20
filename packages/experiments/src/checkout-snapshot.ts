import { readCheckoutState } from '@afterlife/fixture-checkout';
import type { CheckoutVariant } from './contract.js';
import { checkoutSnapshotSchema, type CheckoutSnapshot } from './evaluation.js';

function stringValue(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== 'string') throw new Error(`Fixture state field ${key} is not a string.`);
  return value;
}

function numberValue(row: Record<string, unknown>, key: string): number {
  const value = Number(row[key]);
  if (!Number.isSafeInteger(value))
    throw new Error(`Fixture state field ${key} is not a safe integer.`);
  return value;
}

export function checkoutSnapshotFromDatabases(input: {
  readonly appDatabasePath: string;
  readonly ledgerDatabasePath: string;
  readonly variant: CheckoutVariant;
  readonly fixtureRevision: string;
  readonly experimentId: string;
  readonly attemptId: string;
  readonly seed: number;
  readonly currentBoundary: string | null;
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
