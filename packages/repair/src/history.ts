import type { AfterlifeStore, RepairWorkflowRecord } from '@afterlife/storage';
import type { RepairLifecycleState } from './policy.js';

export interface RepairHistoryTransition {
  readonly from: RepairLifecycleState | null;
  readonly to: RepairLifecycleState;
  readonly occurredAt: string;
  readonly reasonCodes: readonly string[];
}

export interface RepairHistoryCheck {
  readonly name: string;
  readonly status: string;
}

export interface RepairHistoryCitationReview {
  readonly droppedSourceReferences: readonly { readonly index: number; readonly code: string }[];
  readonly droppedFacts: readonly { readonly index: number; readonly code: string }[];
}

export interface RepairHistoryEvidenceSection {
  readonly operationName: string;
  readonly name: string;
  readonly digestSha256: string;
}

export interface RepairHistoryTirionOperation {
  readonly operationName: string;
  readonly status: string;
  readonly classification: string | null;
  readonly durationMs: number | null;
}

export interface RepairHistoryCandidate {
  readonly candidateId: string;
  readonly origin: 'live' | 'fixture_test' | 'recorded_replay' | 'unknown';
  readonly startedAt: string | null;
  readonly lifecycleTransitions: readonly RepairHistoryTransition[];
  readonly checks: readonly RepairHistoryCheck[];
  readonly blockingReasons: readonly string[];
  readonly phoenixCitationReview: RepairHistoryCitationReview | null;
  readonly tirionOperations: readonly RepairHistoryTirionOperation[];
  readonly evidenceReturnedToTirion: readonly RepairHistoryEvidenceSection[] | 'none';
}

export interface RepairHistoryWorkflow {
  readonly taskId: string;
  readonly runId: string;
  readonly origin: RepairHistoryCandidate['origin'];
  readonly candidates: readonly RepairHistoryCandidate[];
}

export interface RepairHistory {
  readonly runId: string;
  readonly workflows: readonly RepairHistoryWorkflow[];
}

const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const array = (value: unknown) => (Array.isArray(value) ? value : []);
const text = (value: unknown) => (typeof value === 'string' ? value : null);
const stringList = (value: unknown) =>
  array(value).filter((entry): entry is string => typeof entry === 'string');
const lifecycleStates = new Set<RepairLifecycleState>([
  'PROPOSED',
  'GENERATING',
  'ANALYZING',
  'REPLAYING',
  'REJECTED',
  'VERIFIED',
  'INCONCLUSIVE',
  'BLOCKED',
  'NEEDS_HUMAN_REVIEW',
]);

function workflowOrigin(
  store: AfterlifeStore,
  workflow: RepairWorkflowRecord
): RepairHistoryCandidate['origin'] {
  const task = object(workflow.payload.task);
  const mode = text(task.executionMode) ?? store.getRun(workflow.runId)?.executionMode;
  return mode === 'live' || mode === 'fixture_test' || mode === 'recorded_replay'
    ? mode
    : 'unknown';
}

function citationReview(value: unknown): RepairHistoryCitationReview | null {
  const review = object(value);
  const droppedSourceReferences = array(review.droppedSourceReferences).flatMap((entry) => {
    const item = object(entry);
    return Number.isSafeInteger(item.index) && typeof item.code === 'string'
      ? [{ index: item.index as number, code: item.code }]
      : [];
  });
  const droppedFacts = array(review.droppedFacts).flatMap((entry) => {
    const item = object(entry);
    return Number.isSafeInteger(item.index) && typeof item.code === 'string'
      ? [{ index: item.index as number, code: item.code }]
      : [];
  });
  return review.droppedSourceReferences === undefined && review.droppedFacts === undefined
    ? null
    : { droppedSourceReferences, droppedFacts };
}

function checksFor(candidate: Record<string, unknown>): RepairHistoryCheck[] {
  const checks: RepairHistoryCheck[] = [];
  for (const name of [
    'scopeAudit',
    'baselineRegression',
    'build',
    'candidateRegression',
    'existingTests',
    'replay',
    'sonar',
    'vortex',
    'evidenceIntegrity',
  ]) {
    const value = candidate[name];
    if (typeof value === 'boolean') {
      checks.push({ name, status: value ? 'passed' : 'failed' });
      continue;
    }
    const result = object(value);
    const status =
      typeof result.outcome === 'string'
        ? result.outcome
        : typeof result.status === 'string'
          ? result.status
          : typeof result.accepted === 'boolean'
            ? result.accepted
              ? 'passed'
              : 'failed'
            : typeof result.exitCode === 'number'
              ? result.exitCode === 0
                ? 'passed'
                : 'failed'
              : 'not_run';
    checks.push({ name, status });
  }
  return checks;
}

export function buildRepairHistory(
  store: AfterlifeStore,
  identifier: string
): RepairHistory | null {
  const byTask = store.getRepairWorkflow(identifier);
  const workflows = byTask ? [byTask] : store.listRepairWorkflows(identifier);
  if (workflows.length === 0) return null;

  return {
    runId: workflows[0]?.runId ?? identifier,
    workflows: workflows.map((workflow) => {
      const origin = workflowOrigin(store, workflow);
      const events = store.listRepairWorkflowEvents(workflow.taskId);
      const transitionsByCandidate = new Map<string, RepairHistoryTransition[]>();
      for (const event of events) {
        if (event.eventType !== 'repair.candidate.state_changed') continue;
        const candidateId = text(event.payload.candidateId);
        const from = event.payload.from;
        const to = event.payload.to;
        if (
          candidateId === null ||
          typeof to !== 'string' ||
          !lifecycleStates.has(to as RepairLifecycleState) ||
          (from !== null &&
            (typeof from !== 'string' || !lifecycleStates.has(from as RepairLifecycleState)))
        ) {
          continue;
        }
        const transitions = transitionsByCandidate.get(candidateId) ?? [];
        transitions.push({
          from: from as RepairLifecycleState | null,
          to: to as RepairLifecycleState,
          occurredAt: event.occurredAt,
          reasonCodes: stringList(event.payload.reasonCodes),
        });
        transitionsByCandidate.set(candidateId, transitions);
      }

      const finalResult = object(workflow.payload.finalResult);
      const candidateRows = array(finalResult.candidates);
      const candidateIds = new Set<string>([
        ...transitionsByCandidate.keys(),
        ...candidateRows.flatMap((candidate) => {
          const id = text(object(candidate).candidateId);
          return id === null ? [] : [id];
        }),
      ]);
      const steps = store.listRepairWorkflowSteps(workflow.taskId);
      const phoenixStep = steps.find((step) => step.stepKey === 'phoenix.analysis');
      const phoenixReview = citationReview(phoenixStep?.result?.citationReview);
      const operations = store
        .listExternalOperations(workflow.runId)
        .filter((operation) => operation.serviceName === 'tirion');

      return {
        taskId: workflow.taskId,
        runId: workflow.runId,
        origin,
        candidates: [...candidateIds].map((candidateId) => {
          const candidate = candidateRows
            .map(object)
            .find((entry) => entry.candidateId === candidateId);
          const candidateOperations = operations.filter(
            (operation) => operation.payload.candidateId === candidateId
          );
          const tirionOperations = candidateOperations.map((operation) => {
            const result = object(operation.payload.tirionResult);
            return {
              operationName: operation.operationName,
              status: operation.status,
              classification: text(result.classification),
              durationMs:
                typeof result.durationMs === 'number' && Number.isFinite(result.durationMs)
                  ? Math.max(0, result.durationMs)
                  : null,
            };
          });
          const evidenceSections = candidateOperations.flatMap((operation) =>
            array(operation.payload.evidenceReturnedToTirion).flatMap((section) => {
              const entry = object(section);
              const name = text(entry.name);
              const digestSha256 = text(entry.digestSha256);
              return name !== null &&
                /^[a-zA-Z0-9_-]{1,64}$/.test(name) &&
                digestSha256 !== null &&
                /^[a-f0-9]{64}$/i.test(digestSha256)
                ? [{ operationName: operation.operationName, name, digestSha256 }]
                : [];
            })
          );
          const evidenceReturnedToTirion = evidenceSections.length > 0 ? evidenceSections : 'none';
          const decision = object(object(candidate).verdict);
          const startedAt =
            transitionsByCandidate.get(candidateId)?.[0]?.occurredAt ??
            text(object(candidate).createdAt) ??
            text(object(object(candidate).candidate).createdAt);
          return {
            candidateId,
            origin,
            startedAt,
            lifecycleTransitions: transitionsByCandidate.get(candidateId) ?? [],
            checks: candidate ? checksFor(candidate) : [],
            blockingReasons: stringList(decision.blockingReasons),
            phoenixCitationReview: phoenixReview,
            tirionOperations,
            evidenceReturnedToTirion,
          };
        }),
      };
    }),
  };
}
