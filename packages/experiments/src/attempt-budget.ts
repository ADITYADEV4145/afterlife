import type { ExperimentCaseAttemptRecord } from '@afterlife/storage';

export interface ExperimentCaseAttemptBudget {
  readonly abandonedWorkerLosses: number;
  readonly consumedRepetitions: number;
  readonly workerLossRecoveryLimitExceeded: boolean;
}

export function calculateExperimentCaseAttemptBudget(
  attempts: readonly ExperimentCaseAttemptRecord[],
  maxWorkerLossRecoveries: number
): ExperimentCaseAttemptBudget {
  const isAbandonedWorkerLoss = (attempt: ExperimentCaseAttemptRecord) =>
    attempt.status === 'interrupted' && attempt.resultJson?.reason === 'abandoned_worker_loss';
  const abandonedWorkerLosses = attempts.filter(isAbandonedWorkerLoss).length;

  return {
    abandonedWorkerLosses,
    consumedRepetitions: attempts.filter(
      (attempt) => attempt.status !== 'claimed' && !isAbandonedWorkerLoss(attempt)
    ).length,
    workerLossRecoveryLimitExceeded: abandonedWorkerLosses > maxWorkerLossRecoveries,
  };
}
