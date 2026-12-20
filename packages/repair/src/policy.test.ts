import { describe, expect, it } from 'vitest';
import {
  decideRepairOutcome,
  repairLifecycleStateForDecision,
  type RepairDecision,
  type RepairVerificationInput,
} from './policy.js';

const completeEvidence: RepairVerificationInput = {
  originIdentified: true,
  requiredArtifactsAvailable: true,
  sourceRevisionMatches: true,
  scopeOutcome: 'passed',
  baselineRegression: 'expected_failure',
  candidateRegression: 'passed',
  existingTests: 'passed',
  originalExperiments: { passed: 4, total: 4 },
  controls: { passed: 2, total: 2 },
  boundaryCases: { passed: 2, total: 2 },
  evidenceIntegrity: 'passed',
  sonarStatus: 'passed',
  vortexStatus: 'ready',
  ambiguousExternalOperations: 0,
  argusReviewOutcome: 'passed',
};

describe('deterministic repair verdict policy', () => {
  it.each([
    ['verified_ready_for_review', 'VERIFIED'],
    ['review_required', 'NEEDS_HUMAN_REVIEW'],
    ['rejected_behavior', 'REJECTED'],
    ['rejected_quality', 'REJECTED'],
    ['rejected_scope', 'REJECTED'],
    ['inconclusive', 'INCONCLUSIVE'],
    ['blocked_external_verification', 'BLOCKED'],
    ['requires_human_decision', 'NEEDS_HUMAN_REVIEW'],
  ] as const satisfies readonly (readonly [RepairDecision, string])[])(
    'maps terminal decision %s to lifecycle state %s',
    (decision, lifecycleState) => {
      expect(repairLifecycleStateForDecision(decision)).toBe(lifecycleState);
    }
  );

  it('keeps missing origin and artifacts inconclusive before quality checks', () => {
    expect(
      decideRepairOutcome({ ...completeEvidence, originIdentified: false, sonarStatus: 'passed' })
    ).toMatchObject({
      verdict: 'inconclusive',
      blockingReasons: ['candidate_origin_unidentified'],
    });
    expect(
      decideRepairOutcome({
        ...completeEvidence,
        requiredArtifactsAvailable: false,
        sonarStatus: 'passed',
      })
    ).toMatchObject({
      verdict: 'inconclusive',
      blockingReasons: ['verification_artifacts_missing'],
    });
  });

  it('allows a fully verified candidate only after every mandatory evidence source passes', () => {
    expect(decideRepairOutcome(completeEvidence)).toMatchObject({
      verdict: 'verified_ready_for_review',
      candidateStatus: 'ready_for_review',
      fullyVerified: true,
    });
  });

  it('rejects forbidden scope and failed behavior, and escalates ambiguous external work', () => {
    expect(decideRepairOutcome({ ...completeEvidence, scopeOutcome: 'failed' }).verdict).toBe(
      'rejected_scope'
    );
    expect(
      decideRepairOutcome({ ...completeEvidence, controls: { passed: 1, total: 2 } }).verdict
    ).toBe('rejected_behavior');
    expect(
      decideRepairOutcome({
        ...completeEvidence,
        boundaryCases: { passed: 0, total: 2 },
      }).verdict
    ).toBe('rejected_behavior');
    expect(
      decideRepairOutcome({
        ...completeEvidence,
        ambiguousExternalOperations: 1,
      }).verdict
    ).toBe('requires_human_decision');
  });

  it('does not treat stale or unavailable Sonar evidence as a quality pass', () => {
    for (const sonarStatus of ['stale', 'unavailable', 'unknown', 'pending'] as const) {
      const result = decideRepairOutcome({ ...completeEvidence, sonarStatus });
      expect(result.verdict).toBe('blocked_external_verification');
      expect(result.fullyVerified).toBe(false);
    }
    expect(decideRepairOutcome({ ...completeEvidence, sonarStatus: 'failed' }).verdict).toBe(
      'rejected_quality'
    );
  });

  it('requires a demonstrated baseline failure, replay, controls, and intact evidence', () => {
    const { argusReviewOutcome, ...withoutArgus } = completeEvidence;
    void argusReviewOutcome;
    expect(decideRepairOutcome(withoutArgus).verdict).toBe('inconclusive');
    expect(
      decideRepairOutcome({ ...completeEvidence, baselineRegression: 'unexpected_failure' }).verdict
    ).toBe('inconclusive');
    expect(
      decideRepairOutcome({
        ...completeEvidence,
        originalExperiments: { passed: 0, total: 0 },
      }).verdict
    ).toBe('inconclusive');
    expect(
      decideRepairOutcome({
        ...completeEvidence,
        evidenceIntegrity: 'failed',
      }).verdict
    ).toBe('inconclusive');
  });

  it('escalates when ARGUS disagrees with the measured evidence', () => {
    expect(
      decideRepairOutcome({ ...completeEvidence, argusReviewOutcome: 'failed' })
    ).toMatchObject({
      verdict: 'requires_human_decision',
      candidateStatus: 'escalated',
      fullyVerified: false,
    });
  });

  it('retains a behavior-passing candidate as a reviewable draft when integrations are unavailable', () => {
    expect(
      decideRepairOutcome({
        ...completeEvidence,
        sonarStatus: 'unavailable',
        vortexStatus: 'unavailable',
      })
    ).toMatchObject({
      verdict: 'blocked_external_verification',
      candidateStatus: 'ready_for_review',
      fullyVerified: false,
    });
  });

  it('keeps a fixture good candidate blocked when Sonar is unavailable', () => {
    expect(
      decideRepairOutcome({
        ...completeEvidence,
        sonarStatus: 'unavailable',
      })
    ).toMatchObject({
      verdict: 'blocked_external_verification',
      candidateStatus: 'ready_for_review',
      fullyVerified: false,
    });
  });

  it('keeps a bad candidate rejected even when Sonar is unavailable', () => {
    expect(
      decideRepairOutcome({
        ...completeEvidence,
        candidateRegression: 'failed',
        sonarStatus: 'unavailable',
      })
    ).toMatchObject({
      verdict: 'rejected_behavior',
      candidateStatus: 'rejected',
      fullyVerified: false,
    });
  });

  it('keeps a repaired seeded fixture reviewable without treating its old assertion as a pass', () => {
    expect(
      decideRepairOutcome({
        ...completeEvidence,
        existingTests: 'expected_behavior_change',
        sonarStatus: 'unavailable',
        vortexStatus: 'unavailable',
      })
    ).toMatchObject({
      verdict: 'review_required',
      candidateStatus: 'ready_for_review',
      fullyVerified: false,
      blockingReasons: [
        'seeded_fixture_repair_changes_existing_test_expectation',
        'sonarqube_unavailable',
        'vortex_unavailable',
      ],
    });
  });
});
