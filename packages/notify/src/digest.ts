import { createHash } from 'node:crypto';
import { compareCodeUnits, type ExecutionMode, type Run } from '@afterlife/domain';
import type {
  ExperimentCampaignRecord,
  ExperimentCaseAttemptRecord,
  ExperimentCaseRecord,
  ExperimentFailureGroupRecord,
  AfterlifeStore,
} from '@afterlife/storage';
import { reportOptionsSchema, type ReportOptions, type ReportSection } from './config.js';
import { trimTrailingSlashes } from './strings.js';

export interface ReportDigestSection {
  readonly key: ReportSection;
  readonly heading: string;
  readonly lines: readonly string[];
}

export interface ReportDigest {
  readonly runId: string;
  readonly executionMode: ExecutionMode;
  readonly title: string;
  readonly generatedAt: string;
  readonly timezone: string;
  readonly reportDigest: string;
  readonly tone: 'good' | 'warn' | 'bad';
  readonly sections: readonly ReportDigestSection[];
  readonly plainText: string;
  readonly markdown: string;
  readonly shouldSend: boolean;
}

const SECTION_HEADINGS: Record<ReportSection, string> = {
  summary: 'Run summary',
  stats: 'Experiment statistics',
  top_incident: 'Top incident',
  repairs: 'Repair candidates and verdicts',
  recovery: 'Recovery receipts',
  quality: 'Quality evidence',
  needs_you: 'Needs human attention',
  evidence: 'Evidence',
  limitations: 'Limitations',
};

interface CampaignSummary {
  readonly campaign: ExperimentCampaignRecord | null;
  readonly cases: readonly ExperimentCaseRecord[];
  readonly attempts: readonly {
    readonly experimentCase: ExperimentCaseRecord;
    readonly attempt: ExperimentCaseAttemptRecord;
  }[];
  readonly failures: readonly ExperimentFailureGroupRecord[];
}

interface RepairSummary {
  readonly lines: readonly string[];
  readonly qualityLines: readonly string[];
  readonly needsHuman: readonly string[];
  readonly verifiedCount: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) throw new Error('Report digest contains non-JSON data.');
    return serialized;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => compareCodeUnits(left, right));
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
    .join(',')}}`;
}

function limitLines(lines: readonly string[], limit: number): string[] {
  if (lines.length <= limit) return [...lines];
  return [...lines.slice(0, limit), `+${lines.length - limit} more`];
}

function runCampaignSummary(store: AfterlifeStore, campaignRunId: string): CampaignSummary {
  const campaign = store.getExperimentCampaignForRun(campaignRunId);
  if (campaign === null) return { campaign: null, cases: [], attempts: [], failures: [] };
  const cases = store.listExperimentCases(campaign.id);
  const attempts = cases.flatMap((experimentCase) =>
    store
      .listExperimentCaseAttempts(experimentCase.experimentId)
      .map((attempt) => ({ experimentCase, attempt }))
  );
  return {
    campaign,
    cases,
    attempts,
    failures: store.listExperimentFailureGroups(campaign.id),
  };
}

function campaignRunIdFor(run: Run): string {
  const sourceRunId = run.metadata.sourceExperimentRunId;
  return typeof sourceRunId === 'string' && sourceRunId.length > 0 ? sourceRunId : run.id;
}

function summarizeRepairs(store: AfterlifeStore, relatedRuns: readonly Run[]): RepairSummary {
  const lines: string[] = [];
  const qualityLines: string[] = [];
  const needsHuman: string[] = [];
  const seenCandidates = new Set<string>();
  let verifiedCount = 0;

  for (const relatedRun of relatedRuns) {
    for (const candidate of store.listRepairCandidates(relatedRun.id)) {
      if (seenCandidates.has(candidate.id)) continue;
      seenCandidates.add(candidate.id);
      lines.push(
        `${candidate.id}: ${candidate.status}; confidence ${candidate.confidenceScore.toFixed(2)}.`
      );
      if (candidate.status === 'proposed' || candidate.status === 'applied') {
        needsHuman.push(`Candidate ${candidate.id} is ${candidate.status}.`);
      }
    }

    for (const workflow of store.listRepairWorkflows(relatedRun.id)) {
      const payload = workflow.payload;
      const finalResult = isRecord(payload.finalResult) ? payload.finalResult : {};
      const decisions = array(finalResult.candidates);
      if (decisions.length === 0) {
        lines.push(`Repair task ${workflow.taskId}: ${workflow.status}.`);
      }
      if (workflow.status === 'ready_for_review') {
        needsHuman.push(`Repair task ${workflow.taskId} is ready for human review.`);
      } else if (
        workflow.status === 'blocked' ||
        workflow.status === 'recovering' ||
        workflow.status === 'failed'
      ) {
        needsHuman.push(`Repair task ${workflow.taskId} needs attention (${workflow.status}).`);
      }

      for (const rawDecision of decisions) {
        if (!isRecord(rawDecision)) continue;
        const candidateId = text(rawDecision.candidateId, 'candidate unavailable');
        const kind = text(rawDecision.kind, 'candidate');
        const verdict = isRecord(rawDecision.verdict) ? rawDecision.verdict : {};
        const verdictName = text(verdict.verdict, text(rawDecision.verdict, 'unknown'));
        const candidateStatus = text(verdict.candidateStatus, workflow.status);
        const verified =
          verdictName === 'verified_ready_for_review' && candidateStatus === 'ready_for_review';
        if (verified) verifiedCount += 1;
        lines.push(`${candidateId} (${kind}): ${verdictName}; ${candidateStatus}.`);
        if (candidateStatus === 'ready_for_review') {
          needsHuman.push(`Candidate ${candidateId} is ready for human review.`);
        }
        if (verdictName === 'requires_human_decision') {
          needsHuman.push(`Candidate ${candidateId} requires a human decision.`);
        }

        const sonar = qualityStatus(rawDecision.sonar);
        const vortex = qualityStatus(rawDecision.vortex);
        qualityLines.push(`${candidateId}: SonarQube ${sonar}; Vortex ${vortex}.`);
        if (sonar !== 'passed' || vortex !== 'passed') {
          needsHuman.push(`Quality evidence for candidate ${candidateId} is incomplete or failed.`);
        }
      }
    }
  }

  return {
    lines: [...new Set(lines)].sort(compareCodeUnits),
    qualityLines: [...new Set(qualityLines)].sort(compareCodeUnits),
    needsHuman: [...new Set(needsHuman)].sort(compareCodeUnits),
    verifiedCount,
  };
}

function qualityStatus(value: unknown): string {
  if (typeof value === 'string') return value;
  if (isRecord(value)) return text(value.status, 'unknown');
  return 'not_reported';
}

function formatCampaignStats(summary: CampaignSummary): string[] {
  if (summary.campaign === null) return ['No Phase 2 campaign is linked to this run.'];
  const latestByCase = new Map<string, ExperimentCaseAttemptRecord>();
  for (const { experimentCase, attempt } of summary.attempts) {
    const previous = latestByCase.get(experimentCase.experimentId);
    if (previous === undefined || previous.attemptNumber < attempt.attemptNumber) {
      latestByCase.set(experimentCase.experimentId, attempt);
    }
  }
  const latest = [...latestByCase.values()];
  const passed = latest.filter((attempt) => attempt.outcome === 'passed').length;
  const violated = latest.filter((attempt) => attempt.outcome === 'violated').length;
  const inconclusive = latest.filter(
    (attempt) => attempt.outcome === 'inconclusive' || attempt.outcome === null
  ).length;
  const interrupted = summary.attempts.filter(
    ({ attempt }) =>
      attempt.status === 'interrupted' ||
      typeof attempt.resultJson?.interruptedAt === 'string' ||
      attempt.resultJson?.workerInterrupted === true
  ).length;
  return [
    `Campaign ${summary.campaign.status}; variant ${summary.campaign.variant}; ${summary.cases.length} cases (${passed} passed, ${violated} violated, ${inconclusive} inconclusive).`,
    `${summary.attempts.length} attempts; ${interrupted} interruption records; ${summary.failures.length} failure groups.`,
  ];
}

function recoveryLines(
  summary: CampaignSummary,
  checkpoints: number,
  resumeEvents: number
): string[] {
  const receipts = summary.attempts.flatMap(({ experimentCase, attempt }) => {
    if (attempt.resultJson?.recoveryCompleted !== true) return [];
    return [
      `${experimentCase.experimentId.slice(0, 12)} attempt ${attempt.attemptNumber}: restart recovery completed (${attempt.outcome ?? 'inconclusive'}).`,
    ];
  });
  const lines = [
    `${receipts.length} application recovery receipt(s); ${checkpoints} durable checkpoint(s); ${resumeEvents} persisted resume/recovery event(s).`,
    ...receipts.sort(compareCodeUnits),
  ];
  if (receipts.length === 0) lines.push('No completed application recovery receipt is recorded.');
  return lines;
}

function buildReportLines(input: {
  readonly run: Run;
  readonly campaign: CampaignSummary;
  readonly repairs: RepairSummary;
  readonly qualityLines: readonly string[];
  readonly needsHuman: readonly string[];
  readonly recovery: readonly string[];
  readonly evidence: readonly string[];
  readonly limitations: readonly string[];
}): Record<ReportSection, string[]> {
  const { run, campaign, repairs } = input;
  const topFailure = [...campaign.failures].sort(
    (left, right) =>
      right.violationCount - left.violationCount ||
      compareCodeUnits(left.invariantId ?? '', right.invariantId ?? '') ||
      compareCodeUnits(left.fingerprint, right.fingerprint)
  )[0];
  const incidentLines =
    topFailure === undefined
      ? ['No persisted failure group is recorded.']
      : [
          `${topFailure.failureKind} failure ${topFailure.invariantId ?? 'unclassified'}: ${topFailure.violationCount} violation(s), ${topFailure.attemptCount} attempt(s), ${topFailure.classification}; evidence ${topFailure.evidenceQuality}.`,
        ];
  const violations = campaign.attempts.filter(
    ({ attempt }) => attempt.outcome === 'violated'
  ).length;
  const summary = [
    `Execution mode: ${run.executionMode.toUpperCase()}.`,
    `Run status: ${run.status}; attempt ${run.attemptNumber}; revision ${run.sourceRevision}.`,
    ...(campaign.campaign === null
      ? ['No Phase 2 campaign is linked to this run.']
      : [
          `Phase 2 campaign: ${campaign.campaign.status}, ${campaign.campaign.variant}, ${campaign.cases.length} planned case(s).`,
        ]),
    `Persisted Phase 2 violated attempt(s): ${violations}.`,
    `Repair candidates verified by independent policy: ${repairs.verifiedCount}.`,
  ];
  const stats = formatCampaignStats(campaign);

  return {
    summary,
    stats,
    top_incident: incidentLines,
    repairs:
      repairs.lines.length > 0
        ? [...repairs.lines]
        : ['No repair candidate or verdict is recorded.'],
    recovery: [...input.recovery],
    quality:
      input.qualityLines.length > 0
        ? [...input.qualityLines]
        : ['No quality evidence is recorded; absence is not a pass.'],
    needs_you:
      input.needsHuman.length > 0
        ? [...input.needsHuman]
        : ['No persisted human decision is currently requested.'],
    evidence: [...input.evidence],
    limitations: [...input.limitations],
  };
}

export function buildRunReportDigest(
  store: AfterlifeStore,
  runId: string,
  optionsInput: Partial<ReportOptions> = {}
): ReportDigest {
  const run = store.getRun(runId);
  if (run === null) throw new Error('Run was not found.');
  const options = reportOptionsSchema.parse(optionsInput);
  const campaignRunId = campaignRunIdFor(run);
  const campaign = runCampaignSummary(store, campaignRunId);
  const allRuns = store.listRuns();
  const relatedRuns = allRuns.filter(
    (candidateRun) =>
      candidateRun.id === run.id ||
      candidateRun.id === campaignRunId ||
      candidateRun.metadata.sourceExperimentRunId === campaignRunId
  );
  const repairs = summarizeRepairs(store, relatedRuns);
  const qualityAnalyses = relatedRuns.flatMap((relatedRun) =>
    store
      .listQualityAnalyses(relatedRun.projectId)
      .filter((analysis) => analysis.runId === relatedRun.id)
      .map(
        (analysis) =>
          `${analysis.id}: SonarQube ${analysis.applicationStatus}; source ${analysis.sourceRevision}.`
      )
  );
  const externalOperations = relatedRuns.flatMap((relatedRun) =>
    store.listExternalOperations(relatedRun.id)
  );
  const operationQuality = externalOperations
    .filter((operation) => /sonar|vortex|quality/i.test(operation.serviceName))
    .map((operation) => `${operation.serviceName}: ${operation.status}.`);
  const qualityLines = [
    ...new Set([...qualityAnalyses, ...operationQuality, ...repairs.qualityLines]),
  ].sort(compareCodeUnits);
  const events = relatedRuns.flatMap((relatedRun) => store.listRunEvents(relatedRun.id));
  const resumeEvents = events.filter((event) => /resume|recover/i.test(event.eventType)).length;
  const checkpoints = relatedRuns.reduce(
    (total, relatedRun) => total + store.listWorkflowCheckpoints(relatedRun.id).length,
    0
  );
  const recovery = recoveryLines(campaign, checkpoints, resumeEvents);

  const failureNeeds = campaign.failures
    .filter((failure) => failure.failureKind === 'application')
    .map(
      (failure) =>
        `Application failure ${failure.invariantId ?? failure.fingerprint.slice(0, 12)} remains recorded (${failure.classification}).`
    );
  const operationNeeds = externalOperations
    .filter((operation) => ['started', 'interrupted', 'unknown'].includes(operation.status))
    .map(
      (operation) =>
        `External operation ${operation.serviceName}/${operation.operationName} is ${operation.status}; reconcile before retrying.`
    );
  const needsHuman = [
    ...repairs.needsHuman,
    ...failureNeeds,
    ...operationNeeds,
    ...(run.status === 'failed' || run.status === 'blocked' || run.status === 'recovering'
      ? [`Run status ${run.status} requires attention.`]
      : []),
  ].sort(compareCodeUnits);

  const artifacts = relatedRuns.flatMap((relatedRun) =>
    store.listArtifacts(relatedRun.id).map((artifact) => ({
      runId: relatedRun.id,
      artifact,
    }))
  );
  const evidence = [
    ...run.evidenceReferences.map((reference) => `Run reference: ${reference}.`),
    ...(options.dashboardUrl === undefined
      ? []
      : [
          `Dashboard: ${trimTrailingSlashes(options.dashboardUrl)}/runs/${encodeURIComponent(run.id)}.`,
        ]),
    ...artifacts.map(
      ({ runId: artifactRunId, artifact }) =>
        `${artifact.name} (${artifactRunId === run.id ? 'this run' : 'related run'}): ${artifact.logicalReference}; SHA-256 ${artifact.digestSha256}.`
    ),
  ].sort(compareCodeUnits);

  const limitations: string[] = [];
  if (run.executionMode !== 'live') {
    limitations.push(
      `This report is based on ${run.executionMode} data; it is not evidence of live-provider execution.`
    );
  }
  if (campaign.campaign === null) limitations.push('No linked Phase 2 campaign data is available.');
  if (qualityLines.length === 0) {
    limitations.push(
      'No quality evidence was recorded; missing evidence is not treated as passing.'
    );
  } else if (qualityLines.some((line) => !line.includes('passed'))) {
    limitations.push('At least one quality status is not reported as passed.');
  }
  if (!recovery.some((line) => line.includes('restart recovery completed'))) {
    limitations.push('No completed application restart-recovery receipt is recorded.');
  }
  if (evidence.length === 0) limitations.push('No evidence references or artifacts are linked.');

  const selectedLines = buildReportLines({
    run,
    campaign,
    repairs,
    qualityLines,
    needsHuman,
    recovery,
    evidence: evidence.length > 0 ? evidence : ['No evidence reference or artifact is recorded.'],
    limitations: limitations.length > 0 ? limitations : ['No additional limitations are recorded.'],
  });
  const sections = options.sections.map((key) => {
    const limit =
      key === 'top_incident'
        ? options.itemLimits.topIncident
        : key === 'repairs'
          ? options.itemLimits.repairs
          : key === 'recovery'
            ? options.itemLimits.recovery
            : key === 'quality'
              ? options.itemLimits.quality
              : key === 'needs_you'
                ? options.itemLimits.needsYou
                : key === 'evidence'
                  ? options.itemLimits.evidence
                  : key === 'limitations'
                    ? options.itemLimits.limitations
                    : Number.MAX_SAFE_INTEGER;
    return {
      key,
      heading: SECTION_HEADINGS[key],
      lines: limitLines(selectedLines[key], limit),
    };
  });

  const generatedAt = run.updatedAt ?? run.createdAt;
  const formattedTime = new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: options.timezone,
  }).format(new Date(generatedAt));
  const title = options.title ?? 'AFTERLIFE resilience report';
  const modeBanner = `EXECUTION MODE: ${run.executionMode.toUpperCase()} · RUN: ${run.id}`;
  const plainText = [
    modeBanner,
    `${title} · ${run.status.toUpperCase()}`,
    `Generated ${formattedTime} (${options.timezone})`,
    '',
    ...sections.flatMap((section) => [section.heading, ...section.lines, '']),
  ]
    .join('\n')
    .trimEnd();
  const markdown = [
    `> **${modeBanner}**`,
    '',
    `# ${title} · ${run.status.toUpperCase()}`,
    '',
    `Generated ${formattedTime} (${options.timezone})`,
    '',
    ...sections.flatMap((section) => [
      `## ${section.heading}`,
      '',
      ...section.lines.map((line) => `- ${line}`),
      '',
    ]),
  ]
    .join('\n')
    .trimEnd();
  const reportDigest = createHash('sha256')
    .update(
      canonicalJson({
        runId: run.id,
        executionMode: run.executionMode,
        title,
        generatedAt,
        timezone: options.timezone,
        sections,
      })
    )
    .digest('hex');
  const hasViolations = campaign.attempts.some(({ attempt }) => attempt.outcome === 'violated');
  const repairsVerified = repairs.verifiedCount > 0;
  const shouldSend = shouldSendReport(options.sendWhen, {
    hasViolations,
    needsHuman: needsHuman.length > 0,
    repairsVerified,
  });
  const tone =
    hasViolations && !repairsVerified
      ? 'bad'
      : needsHuman.length > 0 || qualityLines.length === 0
        ? 'warn'
        : 'good';

  return {
    runId: run.id,
    executionMode: run.executionMode,
    title,
    generatedAt,
    timezone: options.timezone,
    reportDigest,
    tone,
    sections,
    plainText,
    markdown,
    shouldSend,
  };
}

export function shouldSendReport(
  sendWhen: ReportOptions['sendWhen'],
  signals: {
    readonly hasViolations: boolean;
    readonly needsHuman: boolean;
    readonly repairsVerified: boolean;
  }
): boolean {
  switch (sendWhen) {
    case 'always':
      return true;
    case 'violations':
      return signals.hasViolations;
    case 'needs_human':
      return signals.needsHuman;
    case 'repairs_verified':
      return signals.repairsVerified;
  }
}
