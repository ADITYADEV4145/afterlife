import type { AfterlifeStore } from '@afterlife/storage';
import {
  isRepairLifecycleState,
  isTerminalRepairLifecycleState,
  type RepairLifecycleState,
} from './policy.js';

const nonterminalOrder: Record<'PROPOSED' | 'GENERATING' | 'REPLAYING' | 'ANALYZING', number> = {
  PROPOSED: 0,
  GENERATING: 1,
  REPLAYING: 2,
  ANALYZING: 3,
};

export function recordRepairCandidateLifecycleState(
  store: AfterlifeStore,
  taskId: string,
  candidateId: string,
  to: RepairLifecycleState,
  reasonCodes: readonly string[] = []
): RepairLifecycleState {
  const events = store.listRepairWorkflowEvents(taskId);
  const candidateEvents = events.filter(
    (event) =>
      event.eventType === 'repair.candidate.state_changed' &&
      event.payload.candidateId === candidateId
  );
  const latest = candidateEvents.at(-1);
  const current = isRepairLifecycleState(latest?.payload.to) ? latest.payload.to : null;

  if (current === to || (current !== null && isTerminalRepairLifecycleState(current))) {
    return current ?? to;
  }
  if (
    current !== null &&
    current in nonterminalOrder &&
    to in nonterminalOrder &&
    nonterminalOrder[to as keyof typeof nonterminalOrder] <=
      nonterminalOrder[current as keyof typeof nonterminalOrder]
  ) {
    return current;
  }

  store.appendRepairWorkflowEvent({
    taskId,
    sequenceNumber: (events.at(-1)?.sequenceNumber ?? -1) + 1,
    occurredAt: new Date().toISOString(),
    eventType: 'repair.candidate.state_changed',
    payload: { candidateId, from: current, to, reasonCodes: [...reasonCodes] },
  });
  return to;
}
