import { randomUUID } from 'node:crypto';
import { AfterlifeStore } from '@afterlife/storage';
import { describe, expect, it } from 'vitest';
import { recordRepairCandidateLifecycleState } from './lifecycle.js';
import { repairLifecycleStateForDecision } from './policy.js';

function makeStore() {
  const store = new AfterlifeStore(':memory:');
  const runId = randomUUID();
  const projectId = randomUUID();
  const taskId = randomUUID();
  const now = new Date().toISOString();
  store.saveProject({
    id: projectId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    name: 'Repair lifecycle test',
    sourceRevision: 'a'.repeat(40),
    configurationHash: 'b'.repeat(64),
    evidenceReferences: [],
  });
  store.saveRun({
    id: runId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    projectId,
    status: 'created',
    executionMode: 'fixture_test',
    sequenceNumber: 0,
    sourceRevision: 'a'.repeat(40),
    configurationHash: 'b'.repeat(64),
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: { workflowType: 'repair' },
  });
  store.createRepairWorkflow({
    taskId,
    runId,
    failureFingerprint: 'c'.repeat(64),
    status: 'planned',
    payload: {},
    createdAt: now,
    updatedAt: now,
  });
  return { store, taskId };
}

describe('repair candidate lifecycle events', () => {
  it('persists the ordered candidate states and does not regress on resume', () => {
    const { store, taskId } = makeStore();
    const candidateId = randomUUID();
    try {
      recordRepairCandidateLifecycleState(store, taskId, candidateId, 'PROPOSED');
      recordRepairCandidateLifecycleState(store, taskId, candidateId, 'GENERATING');
      recordRepairCandidateLifecycleState(store, taskId, candidateId, 'PROPOSED');
      recordRepairCandidateLifecycleState(store, taskId, candidateId, 'REPLAYING');
      recordRepairCandidateLifecycleState(store, taskId, candidateId, 'ANALYZING');
      recordRepairCandidateLifecycleState(
        store,
        taskId,
        candidateId,
        repairLifecycleStateForDecision('blocked_external_verification'),
        ['sonarqube_unavailable']
      );

      const transitions = store
        .listRepairWorkflowEvents(taskId)
        .filter((event) => event.eventType === 'repair.candidate.state_changed')
        .map((event) => ({
          from: event.payload.from,
          to: event.payload.to,
          occurredAt: event.occurredAt,
        }));

      expect(transitions.map(({ from, to }) => [from, to])).toEqual([
        [null, 'PROPOSED'],
        ['PROPOSED', 'GENERATING'],
        ['GENERATING', 'REPLAYING'],
        ['REPLAYING', 'ANALYZING'],
        ['ANALYZING', 'BLOCKED'],
      ]);
      expect(transitions.every(({ occurredAt }) => Number.isFinite(Date.parse(occurredAt)))).toBe(
        true
      );
    } finally {
      store.close();
    }
  });
});
