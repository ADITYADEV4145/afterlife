import type { AfterlifeStore } from '@afterlife/storage';

export function nextRunEventSequence(
  store: AfterlifeStore,
  runId: string,
  sequence: { value: number }
): number {
  const persistedNext = (store.listRunEvents(runId).at(-1)?.sequenceNumber ?? -1) + 1;
  const next = Math.max(sequence.value, persistedNext);
  sequence.value = next + 1;
  return next;
}
