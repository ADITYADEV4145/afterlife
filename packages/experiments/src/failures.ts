import { compareCodeUnits } from '@afterlife/domain';
import type { InvariantEvaluationRecord } from './evaluation.js';
import { digestJson } from './canonical.js';
import type { PlannedCheckoutCase } from './planner.js';

export type FailureKind = 'application' | 'infrastructure';
export type ReproductionClassification = 'unconfirmed' | 'reproducible' | 'intermittent';

export interface FailureFingerprintInput {
  readonly contractId: string;
  readonly invariantId: string;
  readonly logicalWorkflow: string;
  readonly boundaryId: string | null;
  readonly caseDigest: string;
  readonly expected: Readonly<Record<string, unknown>>;
  readonly observed: Readonly<Record<string, unknown>>;
}

export interface FailureGroupSummary {
  readonly fingerprint: string;
  readonly kind: FailureKind;
  readonly invariantId?: string;
  readonly firstObservedAt: string;
  readonly mostRecentlyObservedAt: string;
  readonly attemptCount: number;
  readonly violationCount: number;
  readonly reproductionRate: number;
  readonly classification: ReproductionClassification;
  readonly evidenceQuality: 'complete' | 'partial' | 'insufficient';
  readonly sourceRevision: string;
  readonly errorCode?: string;
  readonly database?: 'app' | 'ledger';
  readonly operation?: string;
  readonly sqliteErrorCode?: number;
  readonly sqliteErrorString?: string;
  readonly reproductionConfiguration: Readonly<Record<string, unknown>>;
  readonly reproductionConfigurations: readonly Readonly<Record<string, unknown>>[];
  readonly attemptIds: readonly string[];
  readonly firstObservation: Readonly<Record<string, unknown>>;
  readonly lastObservation: Readonly<Record<string, unknown>>;
  readonly evidenceReferences: readonly string[];
}

function semanticValue(value: unknown, key = ''): unknown {
  const normalizedKey = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  if (
    /(?:^|_)(?:intent|request|order|payment|customer|confirmation|compensation)_?ids?$/i.test(
      normalizedKey
    )
  ) {
    return Array.isArray(value) ? value.map(() => '[identifier]') : '[identifier]';
  }
  if (/(?:^|_)(?:created|captured|completed|observed|started|finished)_?at$/i.test(normalizedKey)) {
    return '[timestamp]';
  }
  if (Array.isArray(value)) return value.map((entry) => semanticValue(entry));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([childKey, child]) => [childKey, semanticValue(child, childKey)])
    );
  }
  return value;
}

export function createFailureFingerprint(input: FailureFingerprintInput): string {
  return digestJson({
    contractId: input.contractId,
    invariantId: input.invariantId,
    logicalWorkflow: input.logicalWorkflow,
    caseDigest: input.caseDigest,
    boundaryFamily: input.boundaryId?.split('_')[1] ?? 'none',
    expected: input.expected,
    observed: semanticValue(input.observed),
    failureKind: 'business_invariant_mismatch',
  });
}

export function classifyReproduction(
  outcomes: readonly ('violated' | 'passed' | 'inconclusive')[],
  uniqueAttemptIds: readonly string[]
): { readonly rate: number; readonly classification: ReproductionClassification } {
  const attempts = new Set(uniqueAttemptIds).size;
  const violations = outcomes.filter((outcome) => outcome === 'violated').length;
  const rate = attempts === 0 ? 0 : violations / attempts;
  if (violations > 0 && violations < attempts && outcomes.some((outcome) => outcome === 'passed')) {
    return { rate, classification: 'intermittent' };
  }
  if (attempts >= 2 && violations === attempts) {
    return { rate, classification: 'reproducible' };
  }
  return { rate, classification: 'unconfirmed' };
}

export function buildFailureGroupSummaries(input: {
  readonly evaluations: readonly InvariantEvaluationRecord[];
  readonly cases: readonly PlannedCheckoutCase[];
  readonly attemptTimes: ReadonlyMap<string, string>;
  readonly sourceRevision: string;
  readonly evidenceQualityByAttempt: ReadonlyMap<string, 'complete' | 'partial' | 'insufficient'>;
  readonly evidenceReferencesByAttempt: ReadonlyMap<string, readonly string[]>;
}): FailureGroupSummary[] {
  const casesById = new Map(input.cases.map((entry) => [entry.experimentId, entry]));
  const relevantEvaluations = input.evaluations.filter(
    (entry): entry is InvariantEvaluationRecord & { readonly outcome: 'passed' | 'violated' } =>
      entry.outcome === 'passed' || entry.outcome === 'violated'
  );
  const grouped = new Map<
    string,
    {
      evaluation: InvariantEvaluationRecord;
      caseEntry: PlannedCheckoutCase;
      attempts: Set<string>;
      violations: Set<string>;
      outcomes: Map<string, 'violated' | 'passed'>;
      evidence: Set<string>;
      cases: Map<string, PlannedCheckoutCase>;
      first: string;
      last: string;
      firstObservation: Readonly<Record<string, unknown>>;
      lastObservation: Readonly<Record<string, unknown>>;
    }
  >();

  for (const evaluation of relevantEvaluations) {
    const caseEntry = casesById.get(evaluation.experimentId);
    if (caseEntry === undefined) {
      continue;
    }
    const fingerprint = createFailureFingerprint({
      contractId: 'afterlife.checkout.behavior',
      invariantId: evaluation.invariantId,
      logicalWorkflow: caseEntry.scenario,
      boundaryId: caseEntry.boundaryId,
      caseDigest: caseEntry.caseDigest,
      expected: evaluation.expected,
      observed: evaluation.observed,
    });
    const observedAt = input.attemptTimes.get(evaluation.attemptId);
    if (observedAt === undefined) {
      throw new Error('Failure evidence is missing its observed timestamp.');
    }
    const current = grouped.get(fingerprint);
    if (current === undefined) {
      grouped.set(fingerprint, {
        evaluation,
        caseEntry,
        attempts: new Set([evaluation.attemptId]),
        violations: new Set(evaluation.outcome === 'violated' ? [evaluation.attemptId] : []),
        outcomes: new Map([[evaluation.attemptId, evaluation.outcome]]),
        evidence: new Set(input.evidenceReferencesByAttempt.get(evaluation.attemptId) ?? []),
        cases: new Map([[caseEntry.caseDigest, caseEntry]]),
        first: observedAt,
        last: observedAt,
        firstObservation: {
          attemptId: evaluation.attemptId,
          invariantId: evaluation.invariantId,
          outcome: evaluation.outcome,
          expected: evaluation.expected,
          observed: evaluation.observed,
          explanation: evaluation.explanation,
        },
        lastObservation: {
          attemptId: evaluation.attemptId,
          invariantId: evaluation.invariantId,
          outcome: evaluation.outcome,
          expected: evaluation.expected,
          observed: evaluation.observed,
          explanation: evaluation.explanation,
        },
      });
    } else {
      current.attempts.add(evaluation.attemptId);
      if (evaluation.outcome === 'violated') {
        current.violations.add(evaluation.attemptId);
      }
      current.outcomes.set(evaluation.attemptId, evaluation.outcome);
      current.cases.set(caseEntry.caseDigest, caseEntry);
      for (const ref of input.evidenceReferencesByAttempt.get(evaluation.attemptId) ?? []) {
        current.evidence.add(ref);
      }
      if (
        observedAt < current.first ||
        (observedAt === current.first &&
          compareCodeUnits(evaluation.attemptId, String(current.firstObservation.attemptId)) < 0)
      ) {
        current.first = observedAt;
        current.firstObservation = {
          attemptId: evaluation.attemptId,
          invariantId: evaluation.invariantId,
          outcome: evaluation.outcome,
          expected: evaluation.expected,
          observed: evaluation.observed,
          explanation: evaluation.explanation,
        };
      }
      if (
        observedAt > current.last ||
        (observedAt === current.last &&
          compareCodeUnits(evaluation.attemptId, String(current.lastObservation.attemptId)) > 0)
      ) {
        current.last = observedAt;
        current.lastObservation = {
          attemptId: evaluation.attemptId,
          invariantId: evaluation.invariantId,
          outcome: evaluation.outcome,
          expected: evaluation.expected,
          observed: evaluation.observed,
          explanation: evaluation.explanation,
        };
      }
    }
  }

  const summaries: FailureGroupSummary[] = [];
  for (const [fingerprint, group] of grouped) {
    if (group.violations.size === 0) {
      continue;
    }
    const attempts = [...group.attempts].sort(compareCodeUnits);
    const reproduction = classifyReproduction(
      attempts.map((attemptId) => group.outcomes.get(attemptId) ?? 'passed'),
      attempts
    );
    const evidenceQualities = attempts.map(
      (attemptId) => input.evidenceQualityByAttempt.get(attemptId) ?? 'insufficient'
    );
    const evidenceQuality = evidenceQualities.every((quality) => quality === 'complete')
      ? 'complete'
      : evidenceQualities.some((quality) => quality === 'insufficient')
        ? 'insufficient'
        : 'partial';
    summaries.push({
      fingerprint,
      kind: 'application',
      invariantId: group.evaluation.invariantId,
      firstObservedAt: group.first,
      mostRecentlyObservedAt: group.last,
      attemptCount: attempts.length,
      violationCount: group.violations.size,
      reproductionRate: reproduction.rate,
      classification: reproduction.classification,
      evidenceQuality,
      sourceRevision: input.sourceRevision,
      reproductionConfiguration: {
        scenario: group.caseEntry.scenario,
        boundaryId: group.caseEntry.boundaryId,
        seed: group.caseEntry.seed,
        caseDigest: group.caseEntry.caseDigest,
      },
      reproductionConfigurations: [...group.cases.values()]
        .sort((left, right) => compareCodeUnits(left.caseDigest, right.caseDigest))
        .map((caseEntry) => ({
          scenario: caseEntry.scenario,
          boundaryId: caseEntry.boundaryId,
          seed: caseEntry.seed,
          caseDigest: caseEntry.caseDigest,
        })),
      attemptIds: attempts,
      firstObservation: group.firstObservation,
      lastObservation: group.lastObservation,
      evidenceReferences: [...group.evidence].sort(compareCodeUnits),
    });
  }
  return summaries.sort((left, right) => compareCodeUnits(left.fingerprint, right.fingerprint));
}
