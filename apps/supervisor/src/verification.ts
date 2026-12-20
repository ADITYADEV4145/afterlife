import { createHash } from 'node:crypto';
import type { RecoveryReceipt } from '@afterlife/domain';
import {
  AfterlifeStore,
  RunArtifactStore,
  type CampaignEvidenceBundle,
  type CampaignWorkerRecord,
} from '@afterlife/storage';
import { campaignConfigSchema, expectedRunModeForRole } from './config.js';

export interface CampaignVerificationResult {
  readonly campaignId: string;
  readonly ok: boolean;
  readonly findings: string[];
  readonly notes: string[];
}

function digestJson(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function isTerminalRunStatus(status: string): boolean {
  return ['completed', 'failed', 'cancelled', 'blocked'].includes(status);
}

export function workerTerminationFinding(
  worker: CampaignWorkerRecord,
  interruptionWorkerIds: ReadonlySet<string>
): string | null {
  if (
    (worker.exitSignal !== null || (worker.exitCode !== null && worker.exitCode !== 0)) &&
    !interruptionWorkerIds.has(worker.id)
  ) {
    return `worker_terminated_without_interruption:${worker.id}`;
  }
  return null;
}

function findReceipt(
  receipts: readonly RecoveryReceipt[],
  interruption: CampaignEvidenceBundle['interruptions'][number]
): RecoveryReceipt | undefined {
  return (
    receipts.find((receipt) => receipt.id === interruption.recoveryReceiptId) ??
    receipts.find(
      (receipt) =>
        receipt.runId === interruption.runId &&
        receipt.previousFencingToken ===
          (typeof interruption.evidence.previousFencingToken === 'number'
            ? interruption.evidence.previousFencingToken
            : null)
    )
  );
}

export function verifyCampaign(
  store: AfterlifeStore,
  artifactsRoot: string,
  campaignId: string
): CampaignVerificationResult {
  const findings: string[] = [];
  const notes: string[] = [];
  const evidence = store.listCampaignEvidence(campaignId);
  if (evidence === null) {
    return { campaignId, ok: false, findings: ['campaign_not_found'], notes };
  }
  const parsedConfig = campaignConfigSchema.safeParse(evidence.campaign.configJson);
  if (!parsedConfig.success) {
    findings.push('config_invalid');
  } else {
    if (digestJson(evidence.campaign.configJson) !== evidence.campaign.configDigest) {
      findings.push('config_digest_mismatch');
    }
    if (evidence.campaign.executionMode !== parsedConfig.data.mode) {
      findings.push('campaign_mode_mismatch');
    }
  }

  const interruptionByRun = new Map<string, typeof evidence.interruptions>();
  for (const interruption of evidence.interruptions) {
    interruptionByRun.set(interruption.runId, [
      ...(interruptionByRun.get(interruption.runId) ?? []),
      interruption,
    ]);
    if (interruption.evidence.restartAtSource === 'receipt_resumed_at') {
      notes.push(
        `restart time inferred from recovery receipt (replacement launch not registered): ${interruption.id}`
      );
    }
    if (!Number.isFinite(Date.parse(interruption.terminatedAt))) {
      findings.push(`interruption_missing_terminated_at:${interruption.id}`);
    }
    if (interruption.outcome === 'pending') {
      findings.push(`interruption_pending:${interruption.id}`);
    }
    if (interruption.outcome !== 'recovered') continue;
    const receipt = findReceipt(evidence.recoveryReceipts, interruption);
    if (receipt === undefined || receipt.runId !== interruption.runId) {
      findings.push(`recovery_receipt_missing_or_mismatched:${interruption.id}`);
      continue;
    }
    if (
      receipt.previousFencingToken === null ||
      receipt.newFencingToken <= receipt.previousFencingToken
    ) {
      findings.push(`recovery_fencing_token_not_increased:${interruption.id}`);
    }
    if (
      interruption.restartAt === null ||
      interruption.recoveryConfirmedAt === null ||
      Date.parse(interruption.terminatedAt) > Date.parse(interruption.restartAt) ||
      Date.parse(interruption.restartAt) > Date.parse(interruption.recoveryConfirmedAt) ||
      interruption.recoveryConfirmedAt !== receipt.resumedAt
    ) {
      findings.push(`recovery_timestamps_out_of_order:${interruption.id}`);
    }
    if (
      interruption.recoveryMs !==
      Math.max(0, Date.parse(receipt.resumedAt) - Date.parse(interruption.terminatedAt))
    ) {
      findings.push(`recovery_duration_mismatch:${interruption.id}`);
    }
    if ((interruption.repeatedCompleted?.length ?? 0) > 0) {
      findings.push(`repeated_completed_work:${interruption.id}`);
    }
    if ((interruption.lostWork?.length ?? 0) > 0) {
      findings.push(`lost_work:${interruption.id}`);
    }
    if (receipt.outcome !== 'completed') {
      findings.push(`recovery_receipt_not_completed:${interruption.id}`);
    }
  }

  const runIds = new Set(evidence.workers.map((worker) => worker.runId));
  for (const worker of evidence.workers) {
    const run = store.getRun(worker.runId);
    if (run === null) {
      findings.push(`worker_run_missing:${worker.runId}`);
      continue;
    }
    if (run.executionMode !== worker.expectedRunMode) {
      findings.push(`worker_run_mode_mismatch:${worker.id}`);
    }
    if (
      parsedConfig.success &&
      worker.expectedRunMode !== expectedRunModeForRole(worker.role, parsedConfig.data.mode)
    ) {
      findings.push(`worker_expected_mode_mismatch:${worker.id}`);
    }
    if (worker.phase === 'start' && typeof worker.scheduleEvidence.interrupt !== 'boolean') {
      findings.push(`worker_schedule_evidence_missing:${worker.id}`);
    }
    if (
      worker.terminatedBySupervisor &&
      !evidence.interruptions.some((interruption) => interruption.workerId === worker.id)
    ) {
      findings.push(`supervisor_terminated_worker_without_interruption:${worker.id}`);
    }
    const terminationFinding = workerTerminationFinding(
      worker,
      new Set(evidence.interruptions.map((interruption) => interruption.workerId))
    );
    if (terminationFinding !== null) findings.push(terminationFinding);
    if (worker.endedAt === null && evidence.campaign.status !== 'running') {
      findings.push(`worker_not_finished:${worker.id}`);
    }
  }

  for (const runId of runIds) {
    const run = store.getRun(runId);
    if (run === null) continue;
    const flagged = (interruptionByRun.get(runId) ?? []).some(
      (interruption) => interruption.outcome !== 'pending'
    );
    if (!isTerminalRunStatus(run.status) && !flagged) {
      findings.push(`run_not_terminal_or_flagged:${runId}`);
    }
  }

  const artifactStore = new RunArtifactStore(store, artifactsRoot);
  for (const runId of runIds) {
    const artifacts = store.listArtifacts(runId);
    for (const artifact of artifacts) {
      try {
        artifactStore.read(runId, artifact.id);
      } catch {
        findings.push(`artifact_missing_or_digest_mismatch:${artifact.id}`);
      }
    }
    const run = store.getRun(runId);
    for (const reference of run?.evidenceReferences ?? []) {
      if (
        reference.startsWith('artifact:') &&
        !artifacts.some(
          (artifact) =>
            artifact.logicalReference === reference ||
            `artifact:${artifact.digestSha256}` === reference
        )
      ) {
        findings.push(`run_artifact_reference_missing:${runId}`);
      }
    }
  }
  return { campaignId, ok: findings.length === 0, findings, notes };
}

export function buildCampaignExport(
  store: AfterlifeStore,
  artifactsRoot: string,
  campaignId: string
) {
  const evidence = store.listCampaignEvidence(campaignId);
  if (evidence === null) throw new Error('Supervised campaign was not found.');
  return {
    campaign: evidence.campaign,
    config: evidence.campaign.configJson,
    workers: evidence.workers,
    interruptions: evidence.interruptions,
    recoveryReceipts: evidence.recoveryReceipts,
    verification: verifyCampaign(store, artifactsRoot, campaignId),
  };
}

function percentile(values: readonly number[], fraction: number): number | null {
  if (values.length === 0) return null;
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.max(0, Math.ceil(ordered.length * fraction) - 1)] ?? null;
}

export function buildCampaignReport(store: AfterlifeStore, campaignId: string): string {
  const evidence = store.listCampaignEvidence(campaignId);
  if (evidence === null) throw new Error('Supervised campaign was not found.');
  const runIds = new Set(evidence.workers.map((worker) => worker.runId));
  const recoveryTimes = evidence.interruptions.flatMap((entry) =>
    entry.recoveryMs === null ? [] : [entry.recoveryMs]
  );
  const liveRunIds = new Set(
    evidence.workers
      .filter((worker) => worker.expectedRunMode === 'live')
      .map((worker) => worker.runId)
  );
  const modelRequestsUsed = [...liveRunIds].reduce(
    (total, runId) =>
      total +
      store.listAgentInvocations(runId).filter((invocation) => invocation.executionMode === 'live')
        .length,
    0
  );
  const runModeCounts = evidence.workers.reduce((counts, worker) => {
    const key = `${worker.role}=${worker.expectedRunMode}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    return counts;
  }, new Map<string, number>());
  const repeatedWork = evidence.interruptions.reduce(
    (total, interruption) => total + (interruption.repeatedCompleted?.length ?? 0),
    0
  );
  const lostWork = evidence.interruptions.reduce(
    (total, interruption) => total + (interruption.lostWork?.length ?? 0),
    0
  );
  const recoverySummary = (value: number | null): string =>
    value === null ? 'n/a' : `${value} ms`;
  return [
    `# Campaign report: ${campaignId}`,
    '',
    `**Mode: ${evidence.campaign.executionMode.toUpperCase()}**`,
    `**Status: ${evidence.campaign.status}**`,
    '',
    '## Measured results',
    '',
    `- Runs: ${runIds.size}`,
    `- Run modes: ${[...runModeCounts].map(([mode, count]) => `${mode} (${count})`).join(', ') || 'n/a'}`,
    `- Interruptions: ${evidence.interruptions.length}`,
    `- Recovered interruptions: ${evidence.interruptions.filter((entry) => entry.outcome === 'recovered').length}`,
    `- Recovery time min / median / p95 / max: ${recoverySummary(percentile(recoveryTimes, 0))} / ${recoverySummary(percentile(recoveryTimes, 0.5))} / ${recoverySummary(percentile(recoveryTimes, 0.95))} / ${recoverySummary(percentile(recoveryTimes, 1))}`,
    `- Repeated completed work: ${repeatedWork}`,
    `- Lost work: ${lostWork}`,
    `- Live model requests used: ${modelRequestsUsed}`,
    '',
  ].join('\n');
}
