import type { ExperimentCaseAttemptRecord } from '@afterlife/storage';
import { describe, expect, it } from 'vitest';
import { calculateExperimentCaseAttemptBudget } from './attempt-budget.js';

function attempt(
  status: ExperimentCaseAttemptRecord['status'],
  resultJson: Record<string, unknown> = {}
): ExperimentCaseAttemptRecord {
  return {
    attemptId: 'attempt',
    experimentId: 'experiment',
    ownerId: 'owner',
    attemptNumber: 1,
    status,
    outcome: status === 'interrupted' ? 'inconclusive' : null,
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: null,
    resultJson,
    artifactId: null,
    artifactDigest: null,
  };
}

describe('experiment case attempt budgets', () => {
  it('retries a worker-lost attempt without consuming the case repetition limit', () => {
    expect(
      calculateExperimentCaseAttemptBudget(
        [attempt('interrupted', { reason: 'abandoned_worker_loss' })],
        1
      )
    ).toEqual({
      abandonedWorkerLosses: 1,
      consumedRepetitions: 0,
      workerLossRecoveryLimitExceeded: false,
    });
  });

  it('stops after the bounded worker-loss recovery allowance is exceeded', () => {
    expect(
      calculateExperimentCaseAttemptBudget(
        [
          attempt('interrupted', { reason: 'abandoned_worker_loss' }),
          attempt('interrupted', { reason: 'abandoned_worker_loss' }),
        ],
        1
      )
    ).toEqual({
      abandonedWorkerLosses: 2,
      consumedRepetitions: 0,
      workerLossRecoveryLimitExceeded: true,
    });
  });
});
