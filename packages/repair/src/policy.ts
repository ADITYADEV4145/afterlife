export type RepairDecision =
  | 'verified_ready_for_review'
  | 'review_required'
  | 'rejected_behavior'
  | 'rejected_quality'
  | 'rejected_scope'
  | 'inconclusive'
  | 'blocked_external_verification'
  | 'requires_human_decision';

export type RepairLifecycleState =
  | 'PROPOSED'
  | 'GENERATING'
  | 'ANALYZING'
  | 'REPLAYING'
  | 'REJECTED'
  | 'VERIFIED'
  | 'INCONCLUSIVE'
  | 'BLOCKED'
  | 'NEEDS_HUMAN_REVIEW';

const lifecycleStateByDecision: Record<RepairDecision, RepairLifecycleState> = {
  verified_ready_for_review: 'VERIFIED',
  review_required: 'NEEDS_HUMAN_REVIEW',
  rejected_behavior: 'REJECTED',
  rejected_quality: 'REJECTED',
  rejected_scope: 'REJECTED',
  inconclusive: 'INCONCLUSIVE',
  blocked_external_verification: 'BLOCKED',
  requires_human_decision: 'NEEDS_HUMAN_REVIEW',
};

export function repairLifecycleStateForDecision(decision: RepairDecision): RepairLifecycleState {
  return lifecycleStateByDecision[decision];
}

export const REPAIR_LIFECYCLE_STATES = [
  'PROPOSED',
  'GENERATING',
  'ANALYZING',
  'REPLAYING',
  'REJECTED',
  'VERIFIED',
  'INCONCLUSIVE',
  'BLOCKED',
  'NEEDS_HUMAN_REVIEW',
] as const satisfies readonly RepairLifecycleState[];

export function isRepairLifecycleState(value: unknown): value is RepairLifecycleState {
  return (
    typeof value === 'string' && REPAIR_LIFECYCLE_STATES.includes(value as RepairLifecycleState)
  );
}

export function isTerminalRepairLifecycleState(state: RepairLifecycleState): boolean {
  return (
    state === 'REJECTED' ||
    state === 'VERIFIED' ||
    state === 'INCONCLUSIVE' ||
    state === 'BLOCKED' ||
    state === 'NEEDS_HUMAN_REVIEW'
  );
}

export type RepairCheckOutcome =
  'passed' | 'failed' | 'expected_behavior_change' | 'inconclusive' | 'unavailable' | 'not_run';

export interface RepairVerificationInput {
  readonly originIdentified: boolean;
  readonly requiredArtifactsAvailable: boolean;
  readonly sourceRevisionMatches: boolean;
  readonly scopeOutcome: RepairCheckOutcome;
  readonly baselineRegression: 'expected_failure' | 'unexpected_failure' | 'passed' | 'not_run';
  readonly candidateRegression: RepairCheckOutcome;
  readonly existingTests: RepairCheckOutcome;
  readonly originalExperiments: {
    readonly passed: number;
    readonly total: number;
  };
  readonly controls: {
    readonly passed: number;
    readonly total: number;
  };
  readonly boundaryCases: {
    readonly passed: number;
    readonly total: number;
  };
  readonly evidenceIntegrity: RepairCheckOutcome;
  readonly sonarStatus: 'pending' | 'passed' | 'failed' | 'unavailable' | 'stale' | 'unknown';
  readonly vortexStatus: 'ready' | 'not_configured' | 'unavailable' | 'unknown';
  readonly ambiguousExternalOperations: number;
  readonly argusReviewOutcome?: 'passed' | 'failed' | 'inconclusive';
}

export interface RepairDecisionResult {
  readonly verdict: RepairDecision;
  readonly candidateStatus: 'ready_for_review' | 'rejected' | 'blocked' | 'escalated';
  readonly fullyVerified: boolean;
  readonly blockingReasons: readonly string[];
}

export function decideRepairOutcome(input: RepairVerificationInput): RepairDecisionResult {
  const blockingReasons: string[] = [];
  let verdict: RepairDecision;

  if (!input.originIdentified) {
    verdict = 'inconclusive';
    blockingReasons.push('candidate_origin_unidentified');
  } else if (!input.requiredArtifactsAvailable) {
    verdict = 'inconclusive';
    blockingReasons.push('verification_artifacts_missing');
  } else if (input.scopeOutcome === 'failed') {
    verdict = 'rejected_scope';
    blockingReasons.push('candidate_scope_rejected');
  } else if (input.ambiguousExternalOperations > 0) {
    verdict = 'requires_human_decision';
    blockingReasons.push('external_operation_outcome_ambiguous');
  } else if (
    input.candidateRegression === 'failed' ||
    input.existingTests === 'failed' ||
    (input.originalExperiments.total > 0 &&
      input.originalExperiments.passed < input.originalExperiments.total) ||
    (input.controls.total > 0 && input.controls.passed < input.controls.total) ||
    (input.boundaryCases.total > 0 && input.boundaryCases.passed < input.boundaryCases.total)
  ) {
    verdict = 'rejected_behavior';
    blockingReasons.push('candidate_behavior_or_controls_failed');
  } else if (input.argusReviewOutcome === 'failed') {
    verdict = 'requires_human_decision';
    blockingReasons.push('argus_review_disagrees_with_measured_evidence');
  } else if (input.argusReviewOutcome === 'inconclusive') {
    verdict = 'inconclusive';
    blockingReasons.push('argus_review_not_verified');
  } else if (!input.sourceRevisionMatches) {
    verdict = 'inconclusive';
    blockingReasons.push('source_revision_mismatch');
  } else if (
    input.scopeOutcome !== 'passed' ||
    input.argusReviewOutcome !== 'passed' ||
    input.baselineRegression !== 'expected_failure' ||
    input.candidateRegression !== 'passed' ||
    (input.existingTests !== 'passed' && input.existingTests !== 'expected_behavior_change') ||
    input.originalExperiments.total === 0 ||
    input.controls.total === 0 ||
    input.boundaryCases.total === 0 ||
    input.evidenceIntegrity !== 'passed'
  ) {
    verdict = 'inconclusive';
    if (input.scopeOutcome !== 'passed') blockingReasons.push('scope_not_verified');
    if (input.baselineRegression !== 'expected_failure') {
      blockingReasons.push('baseline_regression_not_verified');
    }
    if (input.candidateRegression !== 'passed')
      blockingReasons.push('candidate_regression_not_verified');
    if (input.existingTests !== 'passed') blockingReasons.push('existing_tests_not_verified');
    if (input.originalExperiments.total === 0)
      blockingReasons.push('original_experiment_replay_missing');
    if (input.controls.total === 0) blockingReasons.push('control_replay_missing');
    if (input.boundaryCases.total === 0) blockingReasons.push('boundary_replay_missing');
    if (input.evidenceIntegrity !== 'passed')
      blockingReasons.push('evidence_integrity_not_verified');
  } else if (input.sonarStatus === 'failed') {
    verdict = 'rejected_quality';
    blockingReasons.push('sonarqube_gate_failed');
  } else if (input.existingTests === 'expected_behavior_change') {
    verdict = 'review_required';
    blockingReasons.push('seeded_fixture_repair_changes_existing_test_expectation');
    if (input.sonarStatus !== 'passed') {
      blockingReasons.push(`sonarqube_${input.sonarStatus}`);
    }
    if (input.vortexStatus !== 'ready') blockingReasons.push(`vortex_${input.vortexStatus}`);
  } else if (input.sonarStatus !== 'passed' || input.vortexStatus !== 'ready') {
    verdict = 'blocked_external_verification';
    if (input.sonarStatus !== 'passed') {
      blockingReasons.push(`sonarqube_${input.sonarStatus}`);
    }
    if (input.vortexStatus !== 'ready') blockingReasons.push(`vortex_${input.vortexStatus}`);
  } else {
    verdict = 'verified_ready_for_review';
  }

  const candidateStatus =
    verdict === 'verified_ready_for_review' ||
    verdict === 'blocked_external_verification' ||
    verdict === 'review_required'
      ? 'ready_for_review'
      : verdict === 'rejected_behavior' ||
          verdict === 'rejected_quality' ||
          verdict === 'rejected_scope'
        ? 'rejected'
        : verdict === 'requires_human_decision'
          ? 'escalated'
          : 'blocked';
  return {
    verdict,
    candidateStatus,
    fullyVerified: verdict === 'verified_ready_for_review',
    blockingReasons,
  };
}
