import { z } from 'zod';
import type { CheckoutBoundaryId } from './contract.js';
import type { ExperimentOutcome } from './evaluation.js';
import type { PlannedCheckoutCase } from './planner.js';

export interface CoverageAttempt {
  readonly experimentId: string;
  readonly caseClass: PlannedCheckoutCase['caseClass'];
  readonly status: 'completed' | 'inconclusive' | 'interrupted' | 'infrastructure_error';
  readonly outcome: ExperimentOutcome;
  readonly recoveryCompleted: boolean;
  readonly observedBoundaryIds: readonly string[];
  readonly invariantOutcomes: readonly ExperimentOutcome[];
}

export interface CoverageMatrix {
  readonly formula: {
    readonly boundaryCoverage: 'unique observed declared boundaries / declared reachable boundaries';
    readonly experimentCompletion: 'completed unique cases / planned unique cases';
    readonly invariantOutcomeCounts: 'evaluations across persisted attempts, including repetitions';
  };
  readonly boundaries: {
    readonly declared: readonly string[];
    readonly reachable: readonly string[];
    readonly attempted: readonly string[];
    readonly observed: readonly string[];
    readonly unreachable: readonly string[];
    readonly coverage: number;
  };
  readonly experiments: {
    readonly uniqueCases: number;
    readonly attempts: number;
    readonly completedCases: number;
    readonly passedCases: number;
    readonly violatedCases: number;
    readonly inconclusiveCases: number;
    readonly unreachableCases: number;
    readonly unattemptedCases: number;
    readonly confirmedViolations: number;
    readonly completedAttempts: number;
    readonly passedAttempts: number;
    readonly violatedAttempts: number;
    readonly inconclusiveAttempts: number;
    readonly infrastructureFailures: number;
    readonly repetitions: number;
  };
  readonly recovery: {
    readonly plannedInterruptionCases: number;
    readonly attemptedInterruptionCases: number;
    readonly recoveredAttempts: number;
    readonly unrecoveredAttempts: number;
    readonly workerInterruptedAttempts: number;
    readonly recoveryViolations: number;
  };
  readonly invariants: {
    readonly passed: number;
    readonly violated: number;
    readonly inconclusive: number;
    readonly notApplicable: number;
  };
}

const coverageCountSchema = z.number().int().nonnegative();

export const coverageMatrixSchema = z
  .object({
    formula: z
      .object({
        boundaryCoverage: z.literal(
          'unique observed declared boundaries / declared reachable boundaries'
        ),
        experimentCompletion: z.literal('completed unique cases / planned unique cases'),
        invariantOutcomeCounts: z.literal(
          'evaluations across persisted attempts, including repetitions'
        ),
      })
      .strict(),
    boundaries: z
      .object({
        declared: z.array(z.string()),
        reachable: z.array(z.string()),
        attempted: z.array(z.string()),
        observed: z.array(z.string()),
        unreachable: z.array(z.string()),
        coverage: z.number().min(0).max(1),
      })
      .strict(),
    experiments: z
      .object({
        uniqueCases: coverageCountSchema,
        attempts: coverageCountSchema,
        completedCases: coverageCountSchema,
        passedCases: coverageCountSchema,
        violatedCases: coverageCountSchema,
        inconclusiveCases: coverageCountSchema,
        unreachableCases: coverageCountSchema,
        unattemptedCases: coverageCountSchema,
        confirmedViolations: coverageCountSchema,
        completedAttempts: coverageCountSchema,
        passedAttempts: coverageCountSchema,
        violatedAttempts: coverageCountSchema,
        inconclusiveAttempts: coverageCountSchema,
        infrastructureFailures: coverageCountSchema,
        repetitions: coverageCountSchema,
      })
      .strict(),
    recovery: z
      .object({
        plannedInterruptionCases: coverageCountSchema,
        attemptedInterruptionCases: coverageCountSchema,
        recoveredAttempts: coverageCountSchema,
        unrecoveredAttempts: coverageCountSchema,
        workerInterruptedAttempts: coverageCountSchema,
        recoveryViolations: coverageCountSchema,
      })
      .strict(),
    invariants: z
      .object({
        passed: coverageCountSchema,
        violated: coverageCountSchema,
        inconclusive: coverageCountSchema,
        notApplicable: coverageCountSchema,
      })
      .strict(),
  })
  .strict();

export function buildCoverageMatrix(input: {
  readonly declaredBoundaries: readonly { id: CheckoutBoundaryId; reachable: boolean }[];
  readonly cases: readonly PlannedCheckoutCase[];
  readonly caseStatuses?: readonly {
    readonly experimentId: string;
    readonly status:
      'planned' | 'running' | 'completed' | 'inconclusive' | 'unreachable' | 'infrastructure_error';
  }[];
  readonly attempts: readonly CoverageAttempt[];
}): CoverageMatrix {
  const reachable = input.declaredBoundaries
    .filter((boundary) => boundary.reachable)
    .map(({ id }) => id);
  const attemptedCaseIds = new Set(input.attempts.map((attempt) => attempt.experimentId));
  const observed = new Set(input.attempts.flatMap((attempt) => attempt.observedBoundaryIds));
  const caseById = new Map(input.cases.map((entry) => [entry.experimentId, entry]));
  const observedTargetBoundaries = new Set(
    input.attempts.flatMap((attempt) => {
      const target = caseById.get(attempt.experimentId)?.boundaryId;
      return target !== null && target !== undefined && attempt.observedBoundaryIds.includes(target)
        ? [target]
        : [];
    })
  );
  const attempted = input.cases
    .filter((entry) => entry.boundaryId !== null && attemptedCaseIds.has(entry.experimentId))
    .map((entry) => entry.boundaryId as CheckoutBoundaryId);
  const declaredIds = input.declaredBoundaries.map(({ id }) => id);
  const observedBoundaries = declaredIds.filter((id) => observed.has(id));
  const attemptedBoundaries = declaredIds.filter((id) => attempted.includes(id));
  const unreachableBoundaries = input.declaredBoundaries
    .filter(
      (boundary) =>
        boundary.reachable &&
        attempted.includes(boundary.id) &&
        !observedTargetBoundaries.has(boundary.id)
    )
    .map(({ id }) => id);
  const caseStatusById = new Map(
    (input.caseStatuses ?? []).map((entry) => [entry.experimentId, entry.status])
  );
  const completedCaseIds = new Set(
    input.cases
      .filter((entry) =>
        caseStatusById.size > 0
          ? caseStatusById.get(entry.experimentId) === 'completed'
          : input.attempts.some(
              (attempt) =>
                attempt.experimentId === entry.experimentId && attempt.status === 'completed'
            )
      )
      .map((entry) => entry.experimentId)
  );
  const caseOutcomeById = new Map<string, Set<ExperimentOutcome>>();
  for (const attempt of input.attempts) {
    if (attempt.status === 'interrupted') continue;
    const outcomes = caseOutcomeById.get(attempt.experimentId) ?? new Set<ExperimentOutcome>();
    outcomes.add(attempt.outcome);
    caseOutcomeById.set(attempt.experimentId, outcomes);
  }
  const completedAttempts = input.attempts.filter((attempt) => attempt.status === 'completed');
  const allInvariantOutcomes = input.attempts.flatMap((attempt) => attempt.invariantOutcomes);
  const counts = {
    passed: allInvariantOutcomes.filter((outcome) => outcome === 'passed').length,
    violated: allInvariantOutcomes.filter((outcome) => outcome === 'violated').length,
    inconclusive: allInvariantOutcomes.filter((outcome) => outcome === 'inconclusive').length,
    notApplicable: allInvariantOutcomes.filter((outcome) => outcome === 'not_applicable').length,
  };
  const boundaryCoverage =
    reachable.length === 0
      ? 1
      : observedBoundaries.filter((id) => reachable.includes(id)).length / reachable.length;
  const attemptOutcomes = input.attempts.map((attempt) => attempt.outcome);
  const interruptionCaseIds = new Set(
    input.cases
      .filter((entry) => entry.caseClass === 'controlled_interruption')
      .map((entry) => entry.experimentId)
  );
  const interruptionAttempts = input.attempts.filter((attempt) =>
    interruptionCaseIds.has(attempt.experimentId)
  );

  return coverageMatrixSchema.parse({
    formula: {
      boundaryCoverage: 'unique observed declared boundaries / declared reachable boundaries',
      experimentCompletion: 'completed unique cases / planned unique cases',
      invariantOutcomeCounts: 'evaluations across persisted attempts, including repetitions',
    },
    boundaries: {
      declared: declaredIds,
      reachable,
      attempted: attemptedBoundaries,
      observed: observedBoundaries,
      unreachable: unreachableBoundaries,
      coverage: boundaryCoverage,
    },
    experiments: {
      uniqueCases: input.cases.length,
      attempts: input.attempts.length,
      completedCases: completedCaseIds.size,
      passedCases: input.cases.filter((entry) => {
        const outcomes = caseOutcomeById.get(entry.experimentId);
        return (
          outcomes?.has('passed') && !outcomes.has('violated') && !outcomes.has('inconclusive')
        );
      }).length,
      violatedCases: input.cases.filter((entry) =>
        caseOutcomeById.get(entry.experimentId)?.has('violated')
      ).length,
      inconclusiveCases: input.cases.filter((entry) => {
        const status = caseStatusById.get(entry.experimentId);
        const outcomes = caseOutcomeById.get(entry.experimentId);
        return (
          !outcomes?.has('violated') &&
          (status === 'inconclusive' ||
            status === 'infrastructure_error' ||
            outcomes?.has('inconclusive'))
        );
      }).length,
      unreachableCases: input.cases.filter(
        (entry) => caseStatusById.get(entry.experimentId) === 'unreachable'
      ).length,
      unattemptedCases: input.cases.filter((entry) => !attemptedCaseIds.has(entry.experimentId))
        .length,
      confirmedViolations: input.cases.filter((entry) =>
        caseOutcomeById.get(entry.experimentId)?.has('violated')
      ).length,
      completedAttempts: completedAttempts.length,
      passedAttempts: attemptOutcomes.filter((outcome) => outcome === 'passed').length,
      violatedAttempts: attemptOutcomes.filter((outcome) => outcome === 'violated').length,
      inconclusiveAttempts: attemptOutcomes.filter((outcome) => outcome === 'inconclusive').length,
      infrastructureFailures: input.attempts.filter(
        (attempt) => attempt.status === 'infrastructure_error'
      ).length,
      repetitions: Math.max(0, input.attempts.length - attemptedCaseIds.size),
    },
    recovery: {
      plannedInterruptionCases: interruptionCaseIds.size,
      attemptedInterruptionCases: new Set(
        interruptionAttempts.map((attempt) => attempt.experimentId)
      ).size,
      recoveredAttempts: interruptionAttempts.filter((attempt) => attempt.recoveryCompleted).length,
      unrecoveredAttempts: interruptionAttempts.filter((attempt) => !attempt.recoveryCompleted)
        .length,
      workerInterruptedAttempts: input.attempts.filter(
        (attempt) => attempt.status === 'interrupted'
      ).length,
      recoveryViolations: interruptionAttempts.filter(
        (attempt) => attempt.recoveryCompleted && attempt.outcome === 'violated'
      ).length,
    },
    invariants: counts,
  });
}
