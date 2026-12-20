import type { Handover, Report } from './api/contract';

type Repairs = NonNullable<Report['repairCandidates']>;
const measured = (value: number | null) => value ?? 'Not measured';
const milliseconds = (value: number | null) => (value === null ? 'Not measured' : `${value} ms`);
const list = (rows: string[]) =>
  rows.length ? rows.map((row) => `- ${row}`).join('\n') : 'None recorded.';

export function morningReportIncident(report: Report, handover: Handover) {
  const priority = handover.priorityIncident;
  if (!priority) return report.incident;
  if (report.priorityIncidentDetails?.id === priority.id) return report.priorityIncidentDetails;
  return report.runId === priority.runId && report.incident?.id === priority.id
    ? report.incident
    : null;
}

export function morningReportMarkdown(
  report: Report,
  handover: Handover,
  repairs: Repairs,
  agentNotes: string[]
) {
  const { measurements: data } = handover;
  const incident = morningReportIncident(report, handover);
  const { stats } = report;
  return (
    [
      `# ${handover.headline}`,
      `Source: ${handover.source} · Manifest v${handover.version} · Generated ${handover.generatedAt} (${handover.timezone})`,
      `Repository: ${handover.repository ?? 'Not reported'} · Run: ${handover.runId} · Revision: ${handover.revision ?? 'Not reported'}`,
      `## Outcome: ${handover.outcome.replaceAll('_', ' ')}\n${report.summary}`,
      `## What matters\n${handover.nextAction}${handover.priorityIncident ? `\n\nIncident: ${handover.priorityIncident.id} (run: ${handover.priorityIncident.runId})` : ''}`,
      `## Overnight statistics\n${list([
        `Elapsed: ${milliseconds(data.elapsedMs.value)}`,
        `Scenarios: ${measured(data.scenarios.value)}`,
        `Application interruptions: ${measured(stats.applicationInterruptions)}`,
        `Worker interruptions: ${measured(stats.workerInterruptions)}`,
        `Unique incidents: ${measured(data.incidents.value)}`,
        `Repeated failures: ${measured(stats.repeatedFailures)}`,
        `Ready for review: ${measured(data.acceptedRepairs.value)}`,
        `Rejected repairs: ${measured(data.rejectedRepairs.value)}`,
        `Unresolved incidents: ${measured(data.unresolvedIncidents.value)}`,
      ])}`,
      `## Overnight signal\n${list(
        handover.timeline.map(
          (entry) =>
            `${entry.at}: ${entry.title} (${entry.source.kind}: ${entry.source.id}, run: ${entry.source.runId})`
        )
      )}`,
      `## Incident details\n${
        incident
          ? list([
              `${incident.title} — ${incident.severityReason}`,
              `Fingerprint: ${incident.fingerprint}`,
              `Reproduction: ${incident.reproduction}`,
            ])
          : handover.priorityIncident
            ? 'Details unavailable for the priority incident.'
            : 'None recorded for the selected run.'
      }`,
      `## Repairs\n${list(
        repairs.map(
          ({ candidate, runId }) =>
            `${candidate.title}: ${candidate.verdict} — ${candidate.reason} (candidate: ${candidate.id}, run: ${runId})`
        )
      )}`,
      `## Recovery receipts\n${list(
        report.recoveryReceipts.map(
          (receipt) =>
            `${receipt.id} (run: ${receipt.runId}): ${receipt.outcome ?? 'Outcome unavailable'}; duration ${milliseconds(receipt.durationMs)}; duplicate completed effects ${measured(receipt.duplicateEffects)}`
        )
      )}`,
      `## Verification and agent handover\nSonarQube: ${handover.sonar}\n\nTirion: ${handover.tirion.map((entry) => entry.status).join(', ') || 'Not recorded'}\n\n${list(agentNotes)}`,
      `## Cost and efficiency\n${list([
        handover.cost
          ? `Campaign cost: ${handover.cost.amount} ${handover.cost.currency}${handover.cost.estimated ? ' (estimated)' : ''}`
          : 'Campaign cost: Not measured',
        `Active execution: ${milliseconds(data.activeExecutionMs.value)}`,
        `Median recorded recovery: ${milliseconds(data.medianRecoveryMs.value)}`,
        `Verification time: ${milliseconds(data.verificationMs.value)}`,
        `Repeated work: ${measured(data.repeatedWork.value)}`,
      ])}`,
      `## Evidence\n${list(handover.evidence.map((ref) => `${ref.kind}: ${ref.id} (run: ${ref.runId})`))}`,
      `## Limitations\n${list(handover.limitations)}`,
    ].join('\n\n') + '\n'
  );
}
