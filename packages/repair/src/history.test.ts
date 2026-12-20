import { randomUUID } from 'node:crypto';
import { AfterlifeStore } from '@afterlife/storage';
import { describe, expect, it } from 'vitest';
import { buildRepairHistory } from './history.js';

describe('repair history projection', () => {
  it('returns ordered lifecycle, checks, PHOENIX review, and bounded Tirion evidence', () => {
    const store = new AfterlifeStore(':memory:');
    const runId = randomUUID();
    const projectId = randomUUID();
    const taskId = randomUUID();
    const candidateId = randomUUID();
    const noRetryCandidateId = randomUUID();
    const now = '2026-12-20T12:00:00.000Z';
    try {
      store.saveProject({
        id: projectId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: runId,
        name: 'History fixture',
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
        metadata: {},
      });
      store.createRepairWorkflow({
        taskId,
        runId,
        failureFingerprint: 'c'.repeat(64),
        status: 'planned',
        payload: {
          task: { executionMode: 'fixture_test' },
          finalResult: {
            candidates: [
              {
                candidateId,
                candidateRegression: { outcome: 'passed' },
                verdict: { blockingReasons: ['sonarqube_unavailable'] },
              },
              { candidateId: noRetryCandidateId, verdict: { blockingReasons: [] } },
            ],
          },
        },
        createdAt: now,
        updatedAt: now,
      });
      store.appendRepairWorkflowEvent({
        taskId,
        sequenceNumber: 0,
        occurredAt: now,
        eventType: 'repair.candidate.state_changed',
        payload: {
          candidateId,
          from: null,
          to: 'PROPOSED',
          reasonCodes: [],
        },
      });
      store.appendRepairWorkflowEvent({
        taskId,
        sequenceNumber: 1,
        occurredAt: '2026-12-20T12:00:01.000Z',
        eventType: 'repair.candidate.state_changed',
        payload: {
          candidateId: noRetryCandidateId,
          from: null,
          to: 'PROPOSED',
          reasonCodes: [],
        },
      });
      store.appendRepairWorkflowEvent({
        taskId,
        sequenceNumber: 2,
        occurredAt: '2026-12-20T12:00:02.000Z',
        eventType: 'repair.candidate.state_changed',
        payload: {
          candidateId,
          from: 'PROPOSED',
          to: 'BLOCKED',
          reasonCodes: ['sonarqube_unavailable'],
        },
      });
      store.beginRepairWorkflowStep({ taskId, stepKey: 'phoenix.analysis', now });
      store.completeRepairWorkflowStep(taskId, 'phoenix.analysis', {
        citationReview: {
          droppedSourceReferences: [{ index: 1, code: 'phoenix_symbol_not_in_range' }],
          droppedFacts: [],
        },
      });
      store.saveExternalOperation({
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: now,
        correlationId: taskId,
        runId,
        logicalKey: 'tirion-candidate-operation',
        serviceName: 'tirion',
        operationName: 'repair_candidate_generation',
        status: 'completed',
        attemptNumber: 1,
        executionMode: 'fixture_test',
        payload: {
          candidateId,
          evidenceReturnedToTirion: [{ name: 'repair_context', digestSha256: 'd'.repeat(64) }],
          tirionResult: { classification: 'success', durationMs: 125, modelRequests: 2 },
        },
        evidenceReferences: ['tirion-session:session-1'],
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
      });

      const history = buildRepairHistory(store, runId);

      expect(history?.workflows[0]?.candidates[0]).toMatchObject({
        candidateId,
        origin: 'fixture_test',
        lifecycleTransitions: [
          { from: null, to: 'PROPOSED', occurredAt: now },
          { from: 'PROPOSED', to: 'BLOCKED' },
        ],
        checks: [
          { name: 'scopeAudit', status: 'not_run' },
          { name: 'baselineRegression', status: 'not_run' },
          { name: 'build', status: 'not_run' },
          { name: 'candidateRegression', status: 'passed' },
          { name: 'existingTests', status: 'not_run' },
          { name: 'replay', status: 'not_run' },
          { name: 'sonar', status: 'not_run' },
          { name: 'vortex', status: 'not_run' },
          { name: 'evidenceIntegrity', status: 'not_run' },
        ],
        blockingReasons: ['sonarqube_unavailable'],
        phoenixCitationReview: {
          droppedSourceReferences: [{ index: 1, code: 'phoenix_symbol_not_in_range' }],
          droppedFacts: [],
        },
        tirionOperations: [
          {
            operationName: 'repair_candidate_generation',
            status: 'completed',
            classification: 'success',
            durationMs: 125,
          },
        ],
        evidenceReturnedToTirion: [{ name: 'repair_context', digestSha256: 'd'.repeat(64) }],
      });
      expect(JSON.stringify(history)).not.toContain('session-1');
      expect(history?.workflows[0]?.candidates[1]?.evidenceReturnedToTirion).toBe('none');
    } finally {
      store.close();
    }
  });
});
