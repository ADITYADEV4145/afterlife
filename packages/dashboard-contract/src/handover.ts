import { z } from 'zod';

export const reportSourceSchema = z.enum(['LIVE', 'FIXTURE_TEST', 'RECORDED_REPLAY', 'SAMPLE']);
export const campaignOutcomeSchema = z.enum([
  'HEALTHY',
  'REPAIRS_READY',
  'ATTENTION_REQUIRED',
  'PARTIAL_COMPLETION',
  'FAILED',
  'INCONCLUSIVE',
]);

const instant = z.iso.datetime({ offset: true });
const source = z.object({
  kind: z.enum([
    'run',
    'campaign',
    'scenario',
    'attempt',
    'incident',
    'repair',
    'receipt',
    'operation',
    'event',
    'artifact',
  ]),
  id: z.string().min(1),
  runId: z.string().min(1),
});
const measurement = z.discriminatedUnion('confidence', [
  z.object({
    confidence: z.literal('MEASURED'),
    value: z.number().nonnegative(),
    sources: z.array(source).min(1),
  }),
  z.object({ confidence: z.literal('UNAVAILABLE'), value: z.null(), sources: z.tuple([]) }),
]);
export const handoverSchema = z.object({
  version: z.literal(1),
  id: z.string().min(1),
  source: reportSourceSchema,
  runId: z.string().min(1),
  campaignId: z.string().nullable(),
  repository: z.string().nullable(),
  branch: z.string().nullable(),
  revision: z.string().nullable(),
  start: instant.nullable(),
  completion: instant.nullable(),
  generatedAt: instant,
  timezone: z.string(),
  outcome: campaignOutcomeSchema,
  outcomeSources: z.array(source).min(1),
  headline: z.string(),
  nextAction: z.string(),
  priorityIncident: source.extend({ kind: z.literal('incident') }).optional(),
  measurements: z.object({
    elapsedMs: measurement,
    activeExecutionMs: measurement,
    workflows: measurement,
    scenarios: measurement,
    incidents: measurement,
    agentInterruptions: measurement,
    successfulRecoveries: measurement,
    failedRecoveries: measurement,
    unknownRecoveries: measurement,
    medianRecoveryMs: measurement,
    repeatedWork: measurement,
    acceptedRepairs: measurement,
    rejectedRepairs: measurement,
    pendingRepairs: measurement,
    unresolvedIncidents: measurement,
    verificationMs: measurement,
  }),
  sonar: z.string(),
  tirion: z.array(z.object({ status: z.string(), source })),
  cost: z
    .object({
      amount: z.number().nonnegative(),
      currency: z.string().length(3),
      estimated: z.boolean(),
      sources: z.array(source).min(1),
    })
    .nullable(),
  limitations: z.array(z.string()),
  timeline: z.array(z.object({ at: instant, title: z.string(), source })),
  evidence: z.array(source),
});

export type Handover = z.infer<typeof handoverSchema>;
export type EvidenceReference = z.infer<typeof source>;
export type Measurement = z.infer<typeof measurement>;
export type ReportSource = z.infer<typeof reportSourceSchema>;
export type CampaignOutcome = z.infer<typeof campaignOutcomeSchema>;

export const reportPrivacySchema = z.enum(['PRIVATE', 'TEAM', 'PUBLIC']);
export type ReportPrivacy = z.infer<typeof reportPrivacySchema>;
export type DispatchChannel =
  'slack' | 'discord' | 'whatsapp' | 'email' | 'messages' | 'browser' | 'voice' | 'image';

export function channelMessage(channel: DispatchChannel, text: string) {
  if (channel === 'whatsapp') return text.replace(/\s+/g, ' ').slice(0, 900);
  if (channel === 'slack') return text.slice(0, 2900);
  if (channel === 'discord') return text.slice(0, 3900);
  return text;
}

export function chatMessagePayload(channel: 'slack' | 'discord', text: string) {
  const message = channelMessage(channel, text);
  return channel === 'slack'
    ? { text: message, blocks: [{ type: 'section', text: { type: 'plain_text', text: message } }] }
    : {
        embeds: [{ title: 'AFTERLIFE handover', description: message, color: 0x71766b }],
        allowed_mentions: { parse: [] },
      };
}

export function handoverText(report: Handover, privacy: ReportPrivacy) {
  const { measurements: data } = report;
  const metric = (measurement: Measurement) => measurement.value ?? 'Not measured';
  const common = [
    `[${report.source}] AFTERLIFE · ${report.outcome.replaceAll('_', ' ')}`,
    `Scenarios: ${metric(data.scenarios)} · Incidents: ${metric(data.incidents)}`,
    `Ready for review: ${metric(data.acceptedRepairs)} · Unresolved: ${metric(data.unresolvedIncidents)}`,
  ];
  if (privacy === 'PUBLIC') return common.join('\n');
  const team = [...common, report.nextAction, `SonarQube: ${report.sonar}`];
  if (privacy === 'TEAM') return team.join('\n');
  return [
    ...team,
    `Run: ${report.runId}`,
    `Repository: ${report.repository ?? 'Not reported'}`,
    `Revision: ${report.revision ?? 'Not reported'}`,
    ...report.limitations,
  ].join('\n');
}

export const voiceDurations = [15, 30, 60] as const;
export type VoiceDuration = (typeof voiceDurations)[number];

export function voiceScript(report: Handover, privacy: ReportPrivacy, duration: VoiceDuration) {
  const data = report.measurements;
  const fact = (label: string, value: Measurement) =>
    value.value === null ? `${label} were not measured` : `${label}: ${value.value}`;
  const base = [
    `This is the Afterlife morning handover. Source: ${report.source.replaceAll('_', ' ')}. Outcome: ${report.outcome.replaceAll('_', ' ').toLowerCase()}.`,
    `${fact('Scenarios', data.scenarios)}. ${fact('Unresolved incidents', data.unresolvedIncidents)}.`,
  ];
  if (duration === 15) return base.join(' ');
  base.push(
    `${fact('Repairs ready for review', data.acceptedRepairs)}. ${fact('Incidents', data.incidents)}.`,
    privacy === 'PUBLIC' ? 'These figures summarize the recorded handover.' : report.nextAction
  );
  if (duration === 30) return base.join(' ');
  base.push(
    `${fact('Successful recoveries', data.successfulRecoveries)}. ${fact('Failed recoveries', data.failedRecoveries)}. ${fact('Repeated work items', data.repeatedWork)}.`,
    'A candidate ready for review is not evidence of a merge or deployment. Unavailable figures should not be read as zero.',
    ...(privacy === 'PUBLIC' ? [] : [`Recorded quality gate status: ${report.sonar}.`]),
    ...(privacy === 'PRIVATE' && report.repository ? [`Repository: ${report.repository}.`] : []),
    'Review the source records before making changes. This concludes the morning handover.'
  );
  return base.join(' ');
}

export function reportSource(
  mode: 'live' | 'fixture_test' | 'recorded_replay',
  sample = false
): ReportSource {
  return sample
    ? 'SAMPLE'
    : mode === 'live'
      ? 'LIVE'
      : mode === 'fixture_test'
        ? 'FIXTURE_TEST'
        : 'RECORDED_REPLAY';
}

export function measured(value: number | null, sources: EvidenceReference[]): Measurement {
  return value === null || sources.length === 0
    ? { confidence: 'UNAVAILABLE', value: null, sources: [] }
    : { confidence: 'MEASURED', value, sources };
}

export function classifyCampaign(input: {
  failed: boolean;
  completed: boolean;
  partial: boolean;
  unresolved: number | null;
  ready: number | null;
  mandatoryEvidenceAvailable: boolean;
}): CampaignOutcome {
  if (input.failed) return 'FAILED';
  if (!input.completed && input.partial) return 'PARTIAL_COMPLETION';
  if (input.unresolved !== null && input.unresolved > 0) return 'ATTENTION_REQUIRED';
  if (!input.completed || !input.mandatoryEvidenceAvailable || input.unresolved === null)
    return 'INCONCLUSIVE';
  return input.ready ? 'REPAIRS_READY' : 'HEALTHY';
}
