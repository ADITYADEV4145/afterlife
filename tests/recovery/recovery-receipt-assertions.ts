import { expect } from 'vitest';
import type { AfterlifeStore } from '@afterlife/storage';

export function assertRecoveryReceipt(
  store: AfterlifeStore,
  runId: string,
  expectedSkippedSteps: readonly string[]
) {
  const receipts = store.listRecoveryReceipts(runId);
  expect(receipts).toHaveLength(1);
  const receipt = receipts[0];
  expect(receipt).toBeDefined();
  if (receipt === undefined) throw new Error('Expected a persisted recovery receipt.');

  expect(receipt.previousFencingToken).toBe(1);
  expect(receipt.newFencingToken).toBe(2);
  expect(receipt.newFencingToken).toBe((receipt.previousFencingToken ?? 0) + 1);
  expect(receipt.previousOwnerId).not.toBeNull();
  expect(receipt.previousLeaseExpiresAt).not.toBeNull();
  expect(receipt.resumedFromCheckpointId).not.toBeNull();
  expect(receipt.completedStepsSkipped.length).toBeGreaterThan(0);
  for (const step of expectedSkippedSteps) {
    expect(receipt.completedStepsSkipped).toContain(step);
  }
  expect(
    receipt.completedStepsSkipped.filter((step) => receipt.stepsExecutedAfterResume.includes(step))
  ).toEqual([]);
  expect(receipt).toMatchObject({
    completedAt: expect.any(String),
    outcome: 'completed',
  });

  const events = store.listRunEvents(runId);
  const leaseEvents = events.filter((event) => event.eventType === 'worker.lease_acquired');
  expect(leaseEvents).toHaveLength(2);
  expect(leaseEvents.at(-1)?.payload).toMatchObject({
    fencingToken: receipt.newFencingToken,
    takeover: true,
    previousFencingToken: receipt.previousFencingToken,
    previousLeaseExpired: true,
  });
  expect(events.filter((event) => event.eventType === 'worker.resume_started')).toHaveLength(1);
  const receiptEvents = events.filter((event) => event.eventType === 'worker.recovery_receipt');
  expect(receiptEvents).toHaveLength(1);
  expect(receiptEvents[0]?.payload).toMatchObject({
    receiptId: receipt.id,
    completedStepsSkippedCount: receipt.completedStepsSkipped.length,
    stepsExecutedAfterResumeCount: receipt.stepsExecutedAfterResume.length,
  });
  return receipt;
}
