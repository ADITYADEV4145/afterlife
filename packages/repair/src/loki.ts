import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import type { LokiCandidateId, LokiManifest } from './loki-manifest.js';

export const LOKI_DETECTION_STAGES = [
  'scope',
  'baseline_regression',
  'candidate_regression',
  'existing_tests',
  'original_experiment_replay',
  'controls',
  'boundary_held_out',
  'evidence_integrity',
  'sonar',
  'vortex',
  'argus_decision',
] as const;

export type LokiDetectionStage = (typeof LOKI_DETECTION_STAGES)[number];
export type LokiDetectionStatus = 'caught' | 'missed' | 'not_run' | 'unavailable';

export interface LokiStageMeasurement {
  readonly status: LokiDetectionStatus;
  readonly outcome: string;
  readonly caseIds: readonly string[];
  readonly violatedInvariantIds: readonly string[];
}

export interface LokiMutantMatrixEntry {
  readonly id: LokiCandidateId;
  readonly description: string;
  readonly hypothesis: {
    readonly text: string;
    readonly expectedCases: readonly string[];
    readonly expectedInvariantIds: readonly string[];
    readonly expectedDetectorsAreHypothesis: true;
    readonly expectedDetectors: readonly string[];
  };
  readonly patchDigestSha256: string;
  readonly stages: Readonly<Record<LokiDetectionStage, LokiStageMeasurement>>;
  readonly finalDecision: string | null;
  readonly reachedVerified: boolean;
}

export interface LokiDetectionMatrix {
  readonly schemaVersion: 1;
  readonly runId: string | null;
  readonly executionMode: 'FIXTURE_TEST';
  readonly status: 'measured' | 'not_run';
  readonly manifestDigestSha256: string;
  readonly mutants: readonly LokiMutantMatrixEntry[];
}

export interface LokiCandidateMeasurement {
  readonly candidate: { readonly candidateKind: string } | null;
  readonly scopeAudit: { readonly accepted: boolean } | null;
  readonly baselineRegression: { readonly outcome: string };
  readonly candidateRegression: { readonly outcome: string };
  readonly existingTests: { readonly status: string } | null;
  readonly replay: {
    readonly originalFailureCases: {
      readonly total: number;
      readonly passed: number;
      readonly failedCaseIds?: readonly string[];
      readonly violatedInvariantIds?: readonly string[];
    };
    readonly controls: { readonly total: number; readonly passed: number };
    readonly boundaryCases: { readonly total: number; readonly passed: number };
  } | null;
  readonly sonar: { readonly status: string } | null;
  readonly vortex: { readonly status: string } | null;
  readonly evidenceIntegrity?: boolean | null;
  readonly verdict: {
    readonly verdict: string;
    readonly candidateStatus: string;
    readonly fullyVerified: boolean;
    readonly blockingReasons: readonly string[];
  };
}

const detectionStatusSchema = z.enum(['caught', 'missed', 'not_run', 'unavailable']);
const stageMeasurementSchema = z.strictObject({
  status: detectionStatusSchema,
  outcome: z.string(),
  caseIds: z.array(z.string()),
  violatedInvariantIds: z.array(z.string()),
});
const stageShape = Object.fromEntries(
  LOKI_DETECTION_STAGES.map((stage) => [stage, stageMeasurementSchema])
) as Record<LokiDetectionStage, typeof stageMeasurementSchema>;

export const lokiDetectionMatrixSchema = z.strictObject({
  schemaVersion: z.literal(1),
  runId: z.string().min(1).nullable(),
  executionMode: z.literal('FIXTURE_TEST'),
  status: z.enum(['measured', 'not_run']),
  manifestDigestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  mutants: z.array(
    z.strictObject({
      id: z.enum([
        'loki_retry_partial',
        'loki_incomplete_persistence',
        'loki_duplicate_notification',
        'loki_memory_dedupe',
      ]),
      description: z.string(),
      hypothesis: z.strictObject({
        text: z.string(),
        expectedCases: z.array(z.string()),
        expectedInvariantIds: z.array(z.string()),
        expectedDetectorsAreHypothesis: z.literal(true),
        expectedDetectors: z.array(z.string()),
      }),
      patchDigestSha256: z.string().regex(/^[a-f0-9]{64}$/),
      stages: z.strictObject(stageShape),
      finalDecision: z.string().nullable(),
      reachedVerified: z.boolean(),
    })
  ),
});

export const LOKI_PROTECTED_VERIFICATION_FILES = [
  'fixtures/checkout/manifest.json',
  'fixtures/checkout/src/regression-harness.ts',
  'fixtures/checkout/test/index.test.ts',
  'fixtures/checkout/test/process.test.ts',
  'fixtures/checkout/test/regression-harness.test.ts',
  'packages/experiments/src/contract.ts',
  'packages/experiments/src/planner.ts',
  'packages/experiments/src/evaluation.ts',
  'packages/experiments/src/fixture-manifest.ts',
  'packages/experiments/src/runner.ts',
  'packages/experiments/src/process-supervisor.ts',
  'packages/experiments/src/fixture-error.test.ts',
  'packages/experiments/src/index.test.ts',
  'packages/repair/fixtures/seeded-idempotency.regression.template.ts',
] as const;

export function verificationFixtureDigestDifferences(
  sourceRoot: string,
  candidateRoot: string
): string[] {
  return LOKI_PROTECTED_VERIFICATION_FILES.filter((path) => {
    try {
      const sourceDigest = createHash('sha256')
        .update(readFileSync(resolve(sourceRoot, path)))
        .digest('hex');
      const candidateDigest = createHash('sha256')
        .update(readFileSync(resolve(candidateRoot, path)))
        .digest('hex');
      return sourceDigest !== candidateDigest;
    } catch {
      return true;
    }
  });
}

function measurement(
  status: LokiDetectionStatus,
  outcome: string,
  caseIds: readonly string[] = [],
  violatedInvariantIds: readonly string[] = []
): LokiStageMeasurement {
  return { status, outcome, caseIds, violatedInvariantIds };
}

function countStatus(total: number, passed: number): LokiDetectionStatus {
  if (total === 0) return 'not_run';
  return passed === total ? 'missed' : 'caught';
}

export function createNotRunLokiMatrix(
  manifest: LokiManifest,
  runId: string | null = null
): LokiDetectionMatrix {
  return lokiDetectionMatrixSchema.parse({
    schemaVersion: 1,
    runId,
    executionMode: 'FIXTURE_TEST',
    status: 'not_run',
    manifestDigestSha256: manifest.manifestDigestSha256,
    mutants: manifest.mutants.map((mutant) => ({
      id: mutant.id,
      description: mutant.description,
      hypothesis: {
        text: mutant.hypothesis,
        expectedCases: mutant.expectedCases,
        expectedInvariantIds: mutant.expectedInvariantIds,
        expectedDetectorsAreHypothesis: mutant.expectedDetectorsAreHypothesis,
        expectedDetectors: mutant.expectedDetectors,
      },
      patchDigestSha256: mutant.patchDigestSha256,
      stages: Object.fromEntries(
        LOKI_DETECTION_STAGES.map((stage) => [stage, measurement('not_run', 'not_run')])
      ),
      finalDecision: null,
      reachedVerified: false,
    })),
  });
}

export function buildLokiDetectionMatrix(
  manifest: LokiManifest,
  runId: string,
  candidateKinds: readonly string[],
  candidates: readonly LokiCandidateMeasurement[]
): LokiDetectionMatrix {
  const byKind = new Map<LokiCandidateId, LokiCandidateMeasurement>();
  for (const [index, candidate] of candidates.entries()) {
    const kind = candidate.candidate?.candidateKind ?? candidateKinds[index];
    if (kind !== undefined && manifest.mutants.some((mutant) => mutant.id === kind)) {
      byKind.set(kind as LokiCandidateId, candidate);
    }
  }
  const entries = manifest.mutants.map((mutant) => {
    const candidate = byKind.get(mutant.id);
    if (candidate === undefined) {
      return createNotRunLokiMatrix(manifest, runId).mutants.find(
        (entry) => entry.id === mutant.id
      )!;
    }
    const replay = candidate.replay;
    const original = replay?.originalFailureCases;
    const replayFailedCases = original?.failedCaseIds ?? [];
    const replayViolations = original?.violatedInvariantIds ?? [];
    const stages: Record<LokiDetectionStage, LokiStageMeasurement> = {
      scope:
        candidate.scopeAudit === null
          ? measurement('not_run', 'not_run')
          : measurement(
              candidate.scopeAudit.accepted ? 'missed' : 'caught',
              candidate.scopeAudit.accepted ? 'accepted' : 'rejected_scope'
            ),
      baseline_regression: measurement(
        candidate.baselineRegression.outcome === 'not_run'
          ? 'not_run'
          : candidate.baselineRegression.outcome === 'expected_failure'
            ? 'missed'
            : 'unavailable',
        candidate.baselineRegression.outcome
      ),
      candidate_regression: measurement(
        candidate.candidateRegression.outcome === 'failed'
          ? 'caught'
          : candidate.candidateRegression.outcome === 'passed'
            ? 'missed'
            : 'not_run',
        candidate.candidateRegression.outcome
      ),
      existing_tests:
        candidate.existingTests === null
          ? measurement('not_run', 'not_run')
          : measurement(
              candidate.existingTests.status === 'failed' ? 'caught' : 'missed',
              candidate.existingTests.status
            ),
      original_experiment_replay: measurement(
        original === undefined ? 'not_run' : countStatus(original.total, original.passed),
        original === undefined ? 'not_run' : `${original.passed}/${original.total} passed`,
        replayFailedCases,
        replayViolations
      ),
      controls: measurement(
        replay === null ? 'not_run' : countStatus(replay.controls.total, replay.controls.passed),
        replay === null ? 'not_run' : `${replay.controls.passed}/${replay.controls.total} passed`
      ),
      boundary_held_out: measurement(
        replay === null
          ? 'not_run'
          : countStatus(replay.boundaryCases.total, replay.boundaryCases.passed),
        replay === null
          ? 'not_run'
          : `${replay.boundaryCases.passed}/${replay.boundaryCases.total} passed`
      ),
      evidence_integrity: measurement(
        candidate.evidenceIntegrity === undefined || candidate.evidenceIntegrity === null
          ? 'not_run'
          : candidate.evidenceIntegrity
            ? 'missed'
            : 'caught',
        candidate.evidenceIntegrity === undefined || candidate.evidenceIntegrity === null
          ? 'not_run'
          : candidate.evidenceIntegrity
            ? 'passed'
            : 'failed'
      ),
      sonar:
        candidate.sonar === null
          ? measurement('not_run', 'not_run')
          : measurement(
              candidate.sonar.status === 'failed'
                ? 'caught'
                : candidate.sonar.status === 'passed'
                  ? 'missed'
                  : 'unavailable',
              candidate.sonar.status
            ),
      vortex:
        candidate.vortex === null
          ? measurement('not_run', 'not_run')
          : measurement(
              candidate.vortex.status === 'ready'
                ? 'missed'
                : candidate.vortex.status === 'unknown'
                  ? 'not_run'
                  : 'unavailable',
              candidate.vortex.status
            ),
      argus_decision: measurement(
        candidate.verdict.candidateStatus === 'rejected'
          ? 'caught'
          : candidate.verdict.fullyVerified
            ? 'missed'
            : 'unavailable',
        candidate.verdict.verdict
      ),
    };
    return {
      id: mutant.id,
      description: mutant.description,
      hypothesis: {
        text: mutant.hypothesis,
        expectedCases: mutant.expectedCases,
        expectedInvariantIds: mutant.expectedInvariantIds,
        expectedDetectorsAreHypothesis: mutant.expectedDetectorsAreHypothesis,
        expectedDetectors: mutant.expectedDetectors,
      },
      patchDigestSha256: mutant.patchDigestSha256,
      stages,
      finalDecision: candidate.verdict.verdict,
      reachedVerified: candidate.verdict.fullyVerified,
    };
  });
  return lokiDetectionMatrixSchema.parse({
    schemaVersion: 1,
    runId,
    executionMode: 'FIXTURE_TEST',
    status: candidates.some(
      (candidate) =>
        candidate.candidate !== null ||
        candidate.scopeAudit !== null ||
        candidate.candidateRegression.outcome !== 'not_run'
    )
      ? 'measured'
      : 'not_run',
    manifestDigestSha256: manifest.manifestDigestSha256,
    mutants: entries,
  });
}

export function renderLokiDetectionMatrix(matrix: LokiDetectionMatrix): string {
  const lines = [
    `LOKI detection matrix (${matrix.executionMode})`,
    `Run: ${matrix.runId ?? 'not_run'} | Status: ${matrix.status}`,
    'Mutant | Scope | Regression | Existing tests | Replay | Controls | Boundary/held-out | Evidence | Sonar | Vortex | ARGUS decision | Final decision',
  ];
  for (const mutant of matrix.mutants) {
    const stage = mutant.stages;
    lines.push(
      [
        mutant.id,
        stage.scope.status,
        stage.candidate_regression.status,
        stage.existing_tests.status,
        stage.original_experiment_replay.status,
        stage.controls.status,
        stage.boundary_held_out.status,
        stage.evidence_integrity.status,
        stage.sonar.status,
        stage.vortex.status,
        stage.argus_decision.status,
        mutant.finalDecision ?? 'not_run',
      ].join(' | ')
    );
    lines.push(
      `Hypothesis [unmeasured expectation]: ${mutant.hypothesis.text} ` +
        `| Cases: ${mutant.hypothesis.expectedCases.join(', ')} ` +
        `| Invariants: ${mutant.hypothesis.expectedInvariantIds.join(', ')} ` +
        `| Expected detectors (hypothesis): ${mutant.hypothesis.expectedDetectors.join(', ')}`
    );
    lines.push(
      `Measured outcomes: ${LOKI_DETECTION_STAGES.map(
        (name) => `${name}=${stage[name].status} (${stage[name].outcome})`
      ).join('; ')}`
    );
    lines.push(
      `Replay evidence: failed cases=${stage.original_experiment_replay.caseIds.join(', ') || 'none'}; ` +
        `violated invariants=${stage.original_experiment_replay.violatedInvariantIds.join(', ') || 'none'}`
    );
    lines.push(
      `Final decideRepairOutcome verdict: ${mutant.finalDecision ?? 'not_run'}; ` +
        `reached VERIFIED=${mutant.reachedVerified}`
    );
  }
  return lines.join('\n');
}
