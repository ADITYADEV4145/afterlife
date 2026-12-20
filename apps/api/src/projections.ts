import type { RecoveryReceipt, Run as StoredRun, RunEvent as StoredEvent } from '@afterlife/domain';
import type {
  AfterlifeStore,
  ExperimentFailureGroupRecord,
  RunArtifactStore,
} from '@afterlife/storage';
import { buildRepairHistory } from '@afterlife/repair';
import { CHECKOUT_CONTRACT, checkoutSnapshotSchema } from '@afterlife/experiments';
import {
  classifyCampaign,
  measured,
  reportSource,
  runAgentIdSchema,
  repairLifecycleStateSchema,
  sonarStatusSchema,
  type Candidate,
  type Experiment,
  type EvidenceReference,
  type Handover,
  type Incident,
  type Replay,
  type Receipt,
  type Report,
  type Run,
  type RunEvent,
  type Supervisor,
} from '@afterlife/dashboard-contract';

export const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const string = (value: unknown) => (typeof value === 'string' ? value : undefined);
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
const rows = (value: unknown) => (Array.isArray(value) ? value.map(record) : []);
const agentId = (id: string) => {
  const parsed = runAgentIdSchema.safeParse(id.replace(/_repair$/, '').toUpperCase());
  return parsed.data;
};
const label = (value: string) =>
  value.replace(/[_.]/g, ' ').replace(/^./, (first) => first.toUpperCase());
const sonarStatus = (value: unknown) => sonarStatusSchema.safeParse(value).data ?? 'unknown';
const artifactId = (value: unknown) => string(value)?.replace(/^artifact:/, '');
const reference = (value: unknown) => string(record(value).artifactId);
const fencingToken = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
function dashboardReceipt(entry: RecoveryReceipt): Receipt {
  return {
    id: entry.id,
    runId: entry.runId,
    previousWorkerId: entry.previousOwnerId,
    newWorkerId: entry.newOwnerId,
    previousFencingToken: entry.previousFencingToken,
    fencingToken: entry.newFencingToken,
    previousOwnerExpiresAt: entry.previousLeaseExpiresAt,
    checkpoint: entry.resumedFromCheckpointId,
    skippedSteps: entry.completedStepsSkipped,
    reexecutedSteps: entry.stepsExecutedAfterResume,
    workflowKind: entry.workflowKind,
    resumedAt: entry.resumedAt,
    completedAt: entry.completedAt,
    outcome: entry.outcome,
    durationMs: entry.completedAt
      ? Date.parse(entry.completedAt) - Date.parse(entry.resumedAt)
      : null,
    workflowId: null,
    duplicateEffects: null,
    completedBefore: [],
    reused: [],
    newlyCompleted: [],
    retried: [],
    ambiguous: [],
    interruptedAttempts: [],
    reconciled: [],
    remaining: [],
  };
}
const invariantDetails = (fixtureId: string | undefined, id: string) => {
  const definition =
    fixtureId === CHECKOUT_CONTRACT.fixtureId
      ? CHECKOUT_CONTRACT.invariants.find((entry) => entry.id === id)
      : undefined;
  return definition
    ? { invariantName: definition.name, invariantDescription: definition.explanation }
    : {};
};

export class DashboardData {
  constructor(
    readonly store: AfterlifeStore,
    readonly artifacts: RunArtifactStore
  ) {}

  project(id: string) {
    const project = this.store.getProject(id);
    if (!project) return null;
    return {
      id,
      name: project.name,
      description: project.description ?? '',
      components: [],
      edges: [],
    };
  }

  campaign(run: StoredRun) {
    return this.store.getExperimentCampaignForRun(run.id);
  }

  groups(run: StoredRun) {
    const campaign = this.campaign(run);
    return campaign ? this.store.listExperimentFailureGroups(campaign.id) : [];
  }

  evidence(runId: string, value: unknown) {
    return strings(value).flatMap((ref) => {
      const id = artifactId(ref);
      return id && this.store.getArtifact(id)?.runId === runId ? [id] : [];
    });
  }

  events(run: StoredRun): RunEvent[] {
    return this.store.listRunEvents(run.id).map((event) => this.event(event));
  }

  event(event: StoredEvent): RunEvent {
    const agent = agentId(event.agentId ?? '');
    const evidence = this.evidence(event.runId, event.evidenceReferences)[0];
    const recoveryReceiptId =
      event.eventType === 'worker.resume_started' || event.eventType === 'worker.recovery_receipt'
        ? string(event.payload.receiptId)
        : undefined;
    return {
      id: event.id,
      runId: event.runId,
      sequence: event.sequenceNumber,
      timestamp: event.createdAt,
      kind: event.eventType,
      title: label(event.eventType),
      ...(agent && { agent }),
      ...(event.operationId && { operationId: event.operationId }),
      ...(recoveryReceiptId && { recoveryReceiptId }),
      ...(evidence && { evidence }),
    };
  }

  receipts(run: StoredRun): Receipt[] {
    return this.store.listRecoveryReceipts(run.id).map(dashboardReceipt);
  }

  supervisor(run: StoredRun): Supervisor {
    const latestLease = this.store
      .listRunEvents(run.id)
      .filter((event) => event.eventType === 'worker.lease_acquired')
      .at(-1);
    const currentToken = fencingToken(latestLease?.payload.fencingToken);
    const receipt = this.store
      .listRecoveryReceipts(run.id)
      .filter((entry) => currentToken === null || entry.newFencingToken === currentToken)
      .at(-1);
    const token = currentToken ?? receipt?.newFencingToken;
    const acquiredAt = latestLease?.createdAt ?? receipt?.resumedAt;
    const previousLeaseExpired = latestLease?.payload.previousLeaseExpired;
    return {
      enabled: false,
      status: 'unavailable',
      runId: run.id,
      workerId: receipt?.newOwnerId ?? null,
      ...(token &&
        acquiredAt && {
          lease: {
            fencingToken: token,
            previousFencingToken:
              receipt?.previousFencingToken ??
              fencingToken(latestLease?.payload.previousFencingToken),
            previousLeaseExpiresAt: receipt?.previousLeaseExpiresAt ?? null,
            previousOwnerId: receipt?.previousOwnerId ?? null,
            previousLeaseExpired:
              typeof previousLeaseExpired === 'boolean' ? previousLeaseExpired : null,
            acquiredAt,
          },
        }),
      operation: null,
      checkpoint: this.store.getLatestCheckpoint(run.id)?.id ?? null,
      completedOperations: this.store
        .listExternalOperations(run.id)
        .filter((entry) => entry.status === 'completed')
        .map((entry) => entry.logicalKey),
      artifactDigests: this.store.listArtifacts(run.id).map((entry) => entry.digestSha256),
      workflowId: null,
    };
  }

  run(run: StoredRun): Run {
    const checkpoint = this.store.getLatestCheckpoint(run.id);
    const invocations = this.store.listAgentInvocations(run.id);
    const handoffs = this.store.listAgentHandoffs(run.id);
    const events = this.store.listRunEvents(run.id);
    const agents = runAgentIdSchema.options.flatMap((id) => {
      const history = invocations.filter((entry) => agentId(entry.agentId) === id);
      const last = history.at(-1);
      const steps = events.filter(
        (event) =>
          agentId(event.agentId ?? '') === id &&
          ['workflow.step.started', 'workflow.step.finished'].includes(event.eventType)
      );
      const lastStep = steps.at(-1);
      if (!last && !lastStep) return [];
      return [
        {
          id,
          status:
            last?.status ??
            string(lastStep?.payload.stepStatus) ??
            (lastStep?.eventType === 'workflow.step.started' ? 'started' : 'Not reported'),
          task: lastStep?.agentId ?? null,
          completed: last
            ? history.filter((entry) => entry.status === 'completed').length
            : steps.filter((entry) => entry.payload.stepStatus === 'succeeded').length,
          failed: last
            ? history.filter((entry) => entry.status === 'failed' || entry.status === 'timed_out')
                .length
            : steps.filter((entry) => entry.payload.stepStatus === 'failed').length,
          action: null,
          waitingReason: null,
          handoff:
            handoffs.filter((entry) => agentId(entry.fromAgentId) === id).at(-1)?.reason ?? null,
          observedAt: last?.createdAt ?? lastStep?.createdAt ?? run.createdAt,
          evidence:
            this.evidence(run.id, last?.evidenceReferences ?? lastStep?.evidenceReferences)[0] ??
            null,
        },
      ];
    });
    const campaign = this.campaign(run);
    const cases = campaign ? this.store.listExperimentCases(campaign.id) : [];
    const violations = campaign
      ? this.store
          .listExperimentInvariantEvaluations(campaign.id)
          .filter((entry) => entry.outcome === 'violated')
      : null;
    const violatingExperiments = new Set<string>();
    for (const attemptId of new Set(violations?.map((entry) => entry.attemptId))) {
      const attempt = this.store.getExperimentCaseAttempt(attemptId);
      if (attempt) violatingExperiments.add(attempt.experimentId);
    }
    const groups = this.groups(run).filter((group) => group.failureKind === 'application');
    const candidates = this.candidates(run);
    const repairRuns = campaign
      ? this.store
          .listRuns(run.projectId)
          .filter(
            (entry) =>
              entry.metadata?.sourceExperimentRunId === run.id &&
              entry.executionMode === run.executionMode
          )
      : [run];
    const completedRepairs = repairRuns
      .flatMap((entry) => this.store.listRepairWorkflows(entry.id))
      .filter((entry) => entry.payload.finalResult != null);
    const end = events.filter((event) => event.eventType === 'workflow.finished').at(-1)?.createdAt;
    const latestIntegration = (kind: string) =>
      events.filter((entry) => entry.eventType === kind).at(-1)?.payload.status;
    const boundaries = new Set(
      cases.flatMap((entry) => (entry.boundaryId ? [entry.boundaryId] : []))
    );
    return {
      id: run.id,
      projectId: run.projectId,
      mode: run.executionMode,
      status: run.status,
      startedAt: run.createdAt,
      elapsedMs: end ? Math.max(0, Date.parse(end) - Date.parse(run.createdAt)) : null,
      revision: run.sourceRevision,
      checkpoint: checkpoint?.id ?? null,
      currentAgent:
        run.status === 'running' && checkpoint ? (agentId(checkpoint.nodeId) ?? null) : null,
      agents,
      metrics: {
        experimentsCompleted: campaign
          ? cases.filter((entry) => entry.status === 'completed').length
          : null,
        experimentsDeclared: campaign ? cases.length : null,
        confirmedFailures: campaign ? groups.length : null,
        experimentsWithViolations: violations ? violatingExperiments.size : null,
        invariantViolations: violations?.length ?? null,
        repairsReadyForReview: completedRepairs.length
          ? completedRepairs
              .flatMap((entry) => rows(record(entry.payload.finalResult).candidates))
              .filter((entry) => record(entry.verdict).candidateStatus === 'ready_for_review')
              .length
          : null,
        verifiedRepairs: candidates.length
          ? candidates.filter((entry) => entry.verdict === 'verified').length
          : null,
        unresolvedDecisions: candidates.length
          ? candidates.filter(
              (entry) => entry.verdict === 'inconclusive' || entry.verdict === 'pending'
            ).length
          : null,
        boundariesDeclared: campaign ? boundaries.size : null,
        boundariesReached:
          campaign?.status === 'completed'
            ? new Set(
                cases.flatMap((entry) =>
                  this.store
                    .listExperimentCaseAttempts(entry.experimentId)
                    .flatMap((attempt) =>
                      this.store
                        .listExperimentCaseEvents(attempt.attemptId)
                        .flatMap((event) =>
                          event.eventType === 'fixture_boundary_observed' &&
                          typeof event.payload.boundaryId === 'string' &&
                          boundaries.has(event.payload.boundaryId)
                            ? [event.payload.boundaryId]
                            : []
                        )
                    )
                )
              ).size
            : null,
      },
      integrations: {
        omega: checkpoint ? 'Checkpoint recorded' : 'Not reported',
        tirion:
          this.store
            .listExternalOperations(run.id)
            .filter((entry) => entry.serviceName === 'tirion')
            .at(-1)?.status ?? 'Not reported',
        vortex:
          candidates.find((entry) => entry.vortex)?.vortex ??
          string(latestIntegration('integration.vortex.status')) ??
          'Not reported',
        sonar:
          candidates.find((entry) => entry.sonar !== 'unknown')?.sonar ??
          sonarStatus(latestIntegration('integration.sonarqube.status')),
      },
    };
  }

  incidents(run: StoredRun): Incident[] {
    return this.groups(run).map((group) => this.incident(run, group));
  }

  incident(run: StoredRun, group: ExperimentFailureGroupRecord): Incident {
    const config = record(group.payload.reproductionConfiguration);
    const invariant =
      group.invariantId ?? string(group.payload.errorCode) ?? 'Infrastructure failure';
    const attemptId = string(record(group.payload.firstObservation).attemptId);
    const attempt = attemptId ? this.store.getExperimentCaseAttempt(attemptId) : null;
    return {
      id: group.fingerprint,
      fingerprint: group.fingerprint,
      title: label(invariant),
      severity: 'Unclassified',
      severityReason: `${label(group.classification)} · ${group.violationCount} of ${group.attemptCount} recorded attempts · ${group.evidenceQuality} evidence`,
      invariant,
      ...invariantDetails(this.campaign(run)?.fixtureId, invariant),
      ...(attempt && { experimentId: attempt.experimentId }),
      ...(group.failureKind === 'application' && { violationCount: group.violationCount }),
      reproduction:
        [
          string(config.scenario),
          string(config.boundaryId),
          typeof config.seed === 'number' ? `Seed ${config.seed}` : undefined,
        ]
          .filter(Boolean)
          .join(' · ') || 'Not reported',
      originalRevision: group.sourceRevision,
      candidateRevision: null,
      evidence: this.evidence(run.id, group.payload.evidenceReferences),
    };
  }

  experiments(run: StoredRun): Experiment[] {
    const campaign = this.campaign(run);
    if (!campaign) return [];
    const evaluations = this.store.listExperimentInvariantEvaluations(campaign.id);
    const groups = this.groups(run);
    const rank = { violated: 3, inconclusive: 2, passed: 1, not_applicable: 0 };
    return this.store.listExperimentCases(campaign.id).map((entry) => {
      const attempts = this.store.listExperimentCaseAttempts(entry.experimentId);
      const byId = new Map(attempts.map((attempt) => [attempt.attemptId, attempt]));
      const byInvariant = new Map<string, Experiment['evaluations'][number]>();
      for (const observation of evaluations) {
        const attempt = byId.get(observation.attemptId);
        if (!attempt) continue;
        const prior = byInvariant.get(observation.invariantId);
        if (prior && rank[observation.outcome] <= rank[prior.outcome as keyof typeof rank])
          continue;
        byInvariant.set(observation.invariantId, {
          invariant: observation.invariantId,
          ...invariantDetails(campaign.fixtureId, observation.invariantId),
          outcome: observation.outcome,
          ...(attempt.artifactId && { evidence: attempt.artifactId }),
        });
      }
      const incident = groups.find(
        (group) => record(group.payload.reproductionConfiguration).caseDigest === entry.caseDigest
      );
      const evaluated = attempts.filter((attempt) => attempt.outcome !== null);
      return {
        id: entry.experimentId,
        class: label(entry.caseClass),
        boundary: entry.boundaryId ?? 'No interruption boundary',
        revision: campaign.fixtureRevision,
        seed: String(entry.planJson.seed ?? 'Not reported'),
        configuration: `${campaign.fixtureId} · ${campaign.variant} · ${campaign.contractVersion}`,
        expected: 'Evaluate the declared checkout invariants',
        observed: label(entry.status),
        attempts: attempts.map((attempt) => ({
          id: attempt.attemptId,
          status: attempt.status,
          observed: attempt.outcome ?? 'Not reported',
        })),
        evaluations: [...byInvariant.values()],
        ...(incident && { incidentId: incident.fingerprint }),
        ...(evaluated.length > 0 && {
          reproductionFrequency: {
            reproduced: evaluated.filter((attempt) => attempt.outcome === 'violated').length,
            attempted: evaluated.length,
          },
        }),
      };
    });
  }

  replay(run: StoredRun, group: ExperimentFailureGroupRecord): Replay | null {
    const attemptId = string(record(group.payload.firstObservation).attemptId);
    const attempt = attemptId ? this.store.getExperimentCaseAttempt(attemptId) : null;
    const experiment = attempt ? this.store.getExperimentCase(attempt.experimentId) : null;
    if (!attempt || experiment?.runId !== run.id) return null;
    const frames = this.store
      .listExperimentCaseEvents(attempt.attemptId)
      .slice(0, 5000)
      .map((event) => {
        const id = string(event.payload.artifactId);
        const evidence = id && this.store.getArtifact(id)?.runId === run.id ? id : undefined;
        const name = string(event.payload.label);
        const boundary = string(event.payload.boundaryId);
        const base = {
          id: event.eventId,
          runId: run.id,
          sequence: event.sequenceNumber,
          timestamp: event.occurredAt,
          kind:
            event.eventType === 'fixture_process_interrupted'
              ? 'application_interrupted'
              : event.eventType,
          title: name ? `Snapshot · ${label(name)}` : label(event.eventType),
          ...(boundary && { boundary }),
          ...(evidence && { evidence }),
        };
        if (event.eventType !== 'snapshot_captured' || !evidence) return base;
        try {
          const snapshot = checkoutSnapshotSchema.parse(
            record(JSON.parse(this.artifacts.read(run.id, evidence).toString('utf8'))).snapshot
          );
          if (!snapshot.complete || snapshot.attemptId !== attempt.attemptId) return base;
          return {
            ...base,
            state: {
              orderCount: snapshot.orders.length,
              confirmationCount: snapshot.confirmations.length,
              inventory: Object.fromEntries(
                snapshot.inventory.map((entry) => [entry.sku, entry.availableUnits])
              ),
              paymentLedger:
                snapshot.payments.length <= 1000
                  ? snapshot.payments.map((payment) => ({
                      id: payment.paymentOperationId,
                      status: payment.status,
                      amountMinor: payment.amountMinor,
                    }))
                  : null,
            },
          };
        } catch {
          return base;
        }
      });
    if (!frames.length) return null;
    return {
      incidentId: group.fingerprint,
      configuration: `Checkout · ${experiment.caseClass} · ${experiment.boundaryId ?? 'No interruption boundary'}`,
      reason: 'Persisted original attempt. No aligned candidate-state recording is available.',
      original: {
        revision: group.sourceRevision,
        outcome: attempt.outcome ?? attempt.status,
        frames,
      },
      candidate: null,
    };
  }

  candidates(run: StoredRun): Candidate[] {
    const repair = this.store.listRepairWorkflows(run.id);
    return repair.flatMap((workflow) => {
      const lifecycleStates = new Map<string, NonNullable<Candidate['lifecycleState']>>();
      for (const event of this.store.listRepairWorkflowEvents(workflow.taskId)) {
        if (
          event.eventType === 'repair.candidate.state_changed' &&
          typeof event.payload.candidateId === 'string'
        ) {
          const state = repairLifecycleStateSchema.safeParse(event.payload.to);
          if (state.success) lifecycleStates.set(event.payload.candidateId, state.data);
        }
      }
      const result = record(workflow.payload.finalResult);
      const sourceRunId = string(result.sourceExperimentRunId);
      const bundle = reference(record(result.artifacts).reviewBundle);
      return rows(result.candidates).flatMap((entry): Candidate[] => {
        const id = string(entry.candidateId);
        if (!id) return [];
        const decision = record(entry.verdict);
        const verdict =
          decision.fullyVerified === true
            ? 'verified'
            : decision.candidateStatus === 'rejected'
              ? 'rejected'
              : 'inconclusive';
        const status = (key: string) => string(record(entry[key]).outcome) ?? 'not_run';
        const patch = reference(entry.patchArtifact);
        const sonar = sonarStatus(record(entry.sonar).status);
        const vortex = string(record(entry.vortex).status);
        const lifecycleState =
          lifecycleStates.get(id) ??
          repairLifecycleStateSchema.safeParse(entry.lifecycleState).data;
        return [
          {
            id,
            incidentId: workflow.failureFingerprint,
            ...(sourceRunId && { incidentRunId: sourceRunId }),
            revision:
              string(record(entry.sonar).expectedRevision) ?? 'Candidate revision not reported',
            title: string(entry.kind)
              ? `${label(string(entry.kind) ?? '')} candidate`
              : `Candidate ${id}`,
            investigation: 'Recorded repair workflow evidence',
            verdict,
            reason:
              [string(decision.verdict), ...strings(decision.blockingReasons)]
                .filter(Boolean)
                .join(' · ') || 'Not reported',
            sonar,
            ...(vortex && { vortex }),
            ...(lifecycleState && { lifecycleState }),
            ...(patch && { patch, diff: patch }),
            ...(bundle && { evidence: bundle, reviewBundle: bundle }),
            verification: [
              {
                label: 'Patch scope',
                mandatory: true,
                status:
                  record(entry.scopeAudit).accepted === true
                    ? 'passed'
                    : entry.scopeAudit
                      ? 'failed'
                      : 'not_run',
              },
              {
                label: 'Candidate regression',
                mandatory: true,
                status: status('candidateRegression'),
              },
              {
                label: 'Existing tests',
                mandatory: true,
                status: string(record(entry.existingTests).status) ?? 'not_run',
              },
              {
                label: 'ARGUS review',
                mandatory: true,
                status: string(result.argusReviewOutcome) ?? 'not_run',
              },
              { label: 'SonarQube', mandatory: true, status: sonar },
            ],
          },
        ];
      });
    });
  }

  repairHistory(identifier: string) {
    return buildRepairHistory(this.store, identifier);
  }

  report(run: StoredRun, priorityInvariants: readonly string[] = []): Report | null {
    const sourceRun = this.store.getRun(string(run.metadata.sourceExperimentRunId) ?? run.id);
    const campaignRun = sourceRun?.executionMode === run.executionMode ? sourceRun : run;
    const canonicalCampaign = this.campaign(campaignRun);
    const campaign = this.campaign(run);
    const workflows = this.store.listRepairWorkflows(run.id);
    if (
      !canonicalCampaign &&
      !workflows.some((entry) => entry.payload.finalResult) &&
      this.receipts(run).length === 0
    ) {
      return null;
    }
    const relatedRuns = canonicalCampaign
      ? this.store
          .listRuns(campaignRun.projectId)
          .filter(
            (entry) =>
              entry.id === campaignRun.id ||
              (entry.metadata.sourceExperimentRunId === campaignRun.id &&
                entry.executionMode === campaignRun.executionMode)
          )
      : [run];
    const recoveryReceipts = relatedRuns.flatMap((entry) => this.receipts(entry));
    const groups = this.groups(run).filter((entry) => entry.failureKind === 'application');
    const candidates = this.candidates(run);
    const verified = candidates.filter((entry) => entry.verdict === 'verified');
    const rejected = candidates.filter((entry) => entry.verdict === 'rejected');
    const outcome = (entries: Candidate[], title: string, empty: string) => ({
      title: entries.length ? title : empty,
      evidence: [...new Set(entries.flatMap((entry) => (entry.evidence ? [entry.evidence] : [])))],
    });
    const evidence = this.store
      .listArtifacts(run.id)
      .filter(
        (entry) =>
          entry.name.startsWith('repair-review-bundle-') ||
          entry.name === 'checkout-experiment-campaign-report'
      )
      .map((entry) => entry.id);
    const dashboardRun = this.run(run);
    const { handover, priorityIncidentDetails } = this.handover(
      campaignRun,
      canonicalCampaign,
      relatedRuns,
      recoveryReceipts,
      priorityInvariants
    );
    return {
      version: 1,
      handover,
      ...(priorityIncidentDetails && { priorityIncidentDetails }),
      repairCandidates: relatedRuns.flatMap((entry) =>
        this.candidates(entry).map((candidate) => ({ runId: entry.id, candidate }))
      ),
      runId: run.id,
      generatedAt: campaign?.updatedAt ?? workflows.at(-1)?.updatedAt ?? run.createdAt,
      headline: campaign ? 'Checkout campaign evidence' : 'Repair review evidence',
      summary: campaign
        ? `Recorded ${campaign.variant} checkout campaign with ${groups.length} application failure groups.`
        : `${candidates.length} recorded repair candidates. No automatic merge.`,
      stats: {
        applicationInterruptions: campaign
          ? this.store
              .listExperimentCases(campaign.id)
              .flatMap((entry) => this.store.listExperimentCaseAttempts(entry.experimentId))
              .reduce(
                (total, attempt) =>
                  total +
                  this.store
                    .listExperimentCaseEvents(attempt.attemptId)
                    .filter((event) => event.eventType === 'fixture_process_interrupted').length,
                0
              )
          : null,
        workerInterruptions: null,
        uniqueDefects: campaign ? groups.length : null,
        repeatedFailures: campaign
          ? groups.reduce((sum, group) => sum + Math.max(0, group.violationCount - 1), 0)
          : null,
        candidates: workflows.length ? candidates.length : null,
        acceptedForReview: workflows.length
          ? rows(record(workflows.at(-1)?.payload.finalResult).candidates).filter(
              (entry) => record(entry.verdict).candidateStatus === 'ready_for_review'
            ).length
          : null,
      },
      incident: groups[0] ? this.incident(run, groups[0]) : null,
      verified: outcome(
        verified,
        'Fully verified candidates',
        'No fully verified candidates recorded'
      ),
      rejected: outcome(rejected, 'Rejected candidates', 'No candidate rejection recorded'),
      recoveryReceipts,
      sonar: dashboardRun.integrations.sonar,
      decisions: candidates
        .filter((entry) => entry.verdict === 'inconclusive')
        .map((entry) => entry.reason),
      evidence,
      limitations: [
        'Derived from persisted campaign, repair, and available worker recovery evidence. Deliveries are not reported by this API.',
      ],
    };
  }

  private handover(
    run: StoredRun,
    campaign: ReturnType<DashboardData['campaign']>,
    relatedRuns: StoredRun[],
    receipts: Receipt[],
    priorityInvariants: readonly string[]
  ): { handover: Handover; priorityIncidentDetails: Incident | undefined } {
    const ref = (
      kind: EvidenceReference['kind'],
      id: string,
      runId = run.id
    ): EvidenceReference => ({
      kind,
      id,
      runId,
    });
    const runRef = ref('run', run.id);
    const campaignRef = campaign ? ref('campaign', campaign.id) : runRef;
    const repairs = relatedRuns.flatMap((entry) => this.store.listRepairWorkflows(entry.id));
    const sonar = this.run(run).integrations.sonar;
    const repairRefs = repairs.map((entry) => ref('repair', entry.taskId, entry.runId));
    const verdicts = new Map(
      repairs.flatMap((entry) =>
        rows(record(entry.payload.finalResult).candidates).flatMap((candidate) => {
          const id = string(candidate.candidateId);
          return id ? [[id, { entry, verdict: record(candidate.verdict) }] as const] : [];
        })
      )
    );
    const incidentGroups = this.groups(run).filter((entry) => entry.failureKind === 'application');
    const verifiedIncidents = new Set(
      [...verdicts.values()]
        .filter(({ verdict }) => verdict.fullyVerified === true)
        .map(({ entry }) => entry.failureFingerprint)
    );
    const unresolvedGroups =
      campaign?.status === 'completed'
        ? incidentGroups.filter((entry) => !verifiedIncidents.has(entry.fingerprint))
        : null;
    const unresolved = unresolvedGroups?.length ?? null;
    const accepted = [...verdicts.values()].filter(
      ({ verdict }) => verdict.candidateStatus === 'ready_for_review'
    ).length;
    const rejected = [...verdicts.values()].filter(
      ({ verdict }) => verdict.candidateStatus === 'rejected'
    ).length;
    const candidates = new Set([
      ...verdicts.keys(),
      ...relatedRuns.flatMap((entry) =>
        this.store.listRepairCandidates(entry.id).map((candidate) => candidate.id)
      ),
    ]);
    const cases = campaign ? this.store.listExperimentCases(campaign.id) : [];
    const receiptRefs = receipts.map((entry) => ref('receipt', entry.id, entry.runId));
    const durations = receipts
      .flatMap((entry) =>
        entry.outcome === 'completed' && entry.durationMs !== null && entry.durationMs >= 0
          ? [entry.durationMs]
          : []
      )
      .sort((a, b) => a - b);
    const middle = Math.floor(durations.length / 2);
    const median = durations.length
      ? ((durations[middle] ?? 0) + (durations[Math.floor((durations.length - 1) / 2)] ?? 0)) / 2
      : null;
    const firstIncident = [...incidentGroups].sort(
      (a, b) => Date.parse(a.firstObservedAt) - Date.parse(b.firstObservedAt)
    )[0];
    const orderedUnresolved = unresolvedGroups?.sort(
      (a, b) => Date.parse(a.firstObservedAt) - Date.parse(b.firstObservedAt)
    );
    const priorityIncident =
      orderedUnresolved?.find(
        (entry) => entry.invariantId != null && priorityInvariants.includes(entry.invariantId)
      ) ?? orderedUnresolved?.[0];
    const finishedRepair =
      !campaign && (run.status === 'completed' || run.status === 'failed')
        ? repairs
            .filter((entry) => entry.payload.finalResult)
            .map((entry) => entry.updatedAt)
            .sort((a, b) => Date.parse(a) - Date.parse(b))
            .at(-1)
        : undefined;
    const outcome = classifyCampaign({
      failed: campaign?.status === 'failed' || run.status === 'failed',
      completed: campaign?.status === 'completed',
      partial: cases.some((entry) => entry.status === 'completed'),
      unresolved,
      ready: accepted,
      mandatoryEvidenceAvailable:
        sonar === 'passed' &&
        cases.length > 0 &&
        cases.every((entry) => entry.status === 'completed') &&
        !this.groups(run).some(
          (entry) => entry.failureKind === 'infrastructure' || entry.evidenceQuality !== 'complete'
        ),
    });
    const start = campaign?.createdAt ?? run.createdAt;
    const completion =
      campaign?.status === 'completed' || campaign?.status === 'failed'
        ? campaign.updatedAt
        : (finishedRepair ?? null);
    const outcomeSources = [
      campaignRef,
      ...incidentGroups.map((entry) => ref('incident', entry.fingerprint)),
      ...repairRefs,
    ];
    const evidence = relatedRuns.flatMap((entry) =>
      this.store
        .listArtifacts(entry.id)
        .filter(
          (item) =>
            item.name.startsWith('repair-review-bundle-') ||
            item.name === 'checkout-experiment-campaign-report'
        )
        .map((item) => ref('artifact', item.id, entry.id))
    );
    const limitations = [
      'Active execution time, confirmed worker interruption totals, and runtime costs are not recorded by this projection.',
      'Unresolved counts incidents without a verified candidate. Merge, deployment, and operational closure are not tracked here.',
      ...(sonar === 'passed'
        ? []
        : [
            'Passing SonarQube evidence is unavailable; this report does not assert campaign success.',
          ]),
    ];
    const handover: Handover = {
      version: 1,
      id: `handover:${campaign?.id ?? run.id}`,
      source: reportSource(run.executionMode),
      runId: run.id,
      campaignId: campaign?.id ?? null,
      repository: this.store.getProject(run.projectId)?.name ?? null,
      branch: string(run.metadata.branch) ?? null,
      revision: run.sourceRevision,
      start,
      completion,
      generatedAt:
        [campaign?.updatedAt ?? run.createdAt, ...repairs.map((entry) => entry.updatedAt)]
          .sort((a, b) => Date.parse(a) - Date.parse(b))
          .at(-1) ?? run.createdAt,
      timezone: 'UTC',
      outcome,
      outcomeSources,
      headline: campaign ? 'Checkout campaign handover' : 'Repair workflow handover',
      nextAction: unresolved
        ? 'Review the first unresolved incident and replay its evidence.'
        : accepted
          ? 'Review the repair candidates and their mandatory verification results.'
          : 'Review the campaign evidence and any missing verification before drawing conclusions.',
      ...(priorityIncident && {
        priorityIncident: { kind: 'incident', id: priorityIncident.fingerprint, runId: run.id },
      }),
      measurements: {
        elapsedMs: measured(
          completion ? Math.max(0, Date.parse(completion) - Date.parse(start)) : null,
          [campaignRef]
        ),
        activeExecutionMs: measured(null, []),
        workflows: measured((campaign ? 1 : 0) + repairs.length, [campaignRef, ...repairRefs]),
        scenarios: measured(campaign ? cases.length : null, [
          campaignRef,
          ...cases.map((entry) => ref('scenario', entry.experimentId)),
        ]),
        incidents: measured(campaign ? incidentGroups.length : null, outcomeSources),
        agentInterruptions: measured(null, []),
        successfulRecoveries: measured(
          receipts.filter((entry) => entry.outcome === 'completed').length,
          receiptRefs
        ),
        failedRecoveries: measured(
          receipts.filter((entry) => entry.outcome === 'failed' || entry.outcome === 'cancelled')
            .length,
          receiptRefs
        ),
        unknownRecoveries: measured(
          receipts.filter((entry) => entry.outcome == null).length,
          receiptRefs
        ),
        medianRecoveryMs: measured(median, receiptRefs),
        repeatedWork: measured(null, []),
        acceptedRepairs: measured(accepted, repairRefs),
        rejectedRepairs: measured(rejected, repairRefs),
        pendingRepairs: measured(candidates.size - accepted - rejected, repairRefs),
        unresolvedIncidents: measured(unresolved, outcomeSources),
        verificationMs: measured(null, []),
      },
      sonar,
      tirion: relatedRuns.flatMap((entry) =>
        this.store
          .listExternalOperations(entry.id)
          .filter((operation) => operation.serviceName === 'tirion')
          .map((operation) => ({
            status: operation.status,
            source: ref('operation', operation.id, entry.id),
          }))
      ),
      cost: null,
      limitations,
      timeline: [
        { at: start, title: campaign ? 'Campaign started' : 'Run started', source: campaignRef },
        ...(firstIncident
          ? [
              {
                at: firstIncident.firstObservedAt,
                title: 'First recorded incident',
                source: ref('incident', firstIncident.fingerprint),
              },
            ]
          : []),
        ...receipts.flatMap((entry) => [
          ...(entry.resumedAt
            ? [
                {
                  at: entry.resumedAt,
                  title: 'Worker recovery started',
                  source: ref('receipt', entry.id, entry.runId),
                },
              ]
            : []),
          ...(entry.completedAt
            ? [
                {
                  at: entry.completedAt,
                  title: `Worker recovery: ${entry.outcome ?? 'outcome unavailable'}`,
                  source: ref('receipt', entry.id, entry.runId),
                },
              ]
            : []),
        ]),
        ...repairs.flatMap((entry) =>
          entry.payload.finalResult
            ? [
                {
                  at: entry.updatedAt,
                  title: 'Repair verdict recorded',
                  source: ref('repair', entry.taskId, entry.runId),
                },
              ]
            : []
        ),
        ...(completion
          ? [
              {
                at: completion,
                title: campaign
                  ? campaign.status === 'failed'
                    ? 'Campaign failed'
                    : 'Campaign completed'
                  : run.status === 'failed'
                    ? 'Repair run failed'
                    : 'Repair run completed',
                source: campaignRef,
              },
            ]
          : []),
      ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
      evidence,
    };
    return {
      handover,
      priorityIncidentDetails: priorityIncident ? this.incident(run, priorityIncident) : undefined,
    };
  }
}
