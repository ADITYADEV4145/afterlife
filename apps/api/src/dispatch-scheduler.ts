import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import { createSmtpTextSender } from '@afterlife/notify';
import { measured, reportPrivacySchema, type Report } from '@afterlife/dashboard-contract';
import {
  DispatchOutbox,
  deliveryWindowOpen,
  type DeliveryPurpose,
  type DeliveryWindow,
} from './dispatch-outbox.js';
import { dispatchProvider, type DispatchProvider } from './dispatch-provider.js';
import { DashboardData } from './projections.js';

const purposes = [
  'completion',
  'morning',
  'critical_incident',
  'recovery_failure',
  'repair_review',
  'weekly',
] as const;
type Purpose = (typeof purposes)[number];
const channels = ['slack', 'discord', 'whatsapp', 'email'] as const;

export interface Destination {
  id: string;
  provider: DispatchProvider;
  privacy: ReturnType<typeof reportPrivacySchema.parse>;
  purposes: readonly Purpose[];
  window: DeliveryWindow;
  morning: string;
  since: number;
  projectId: string;
  criticalInvariants?: readonly string[];
}

function dayOf(now: number, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  return ['year', 'month', 'day']
    .map((type) => parts.find((part) => part.type === type)!.value)
    .join('-');
}

function emailProvider(env: NodeJS.ProcessEnv) {
  const url = env.AFTERLIFE_DISPATCH_SMTP_URL;
  const from = env.AFTERLIFE_DISPATCH_EMAIL_FROM;
  const to = env.AFTERLIFE_DISPATCH_EMAIL_TO;
  if (!url || !from || !to) return dispatchProvider({ channel: 'email' });
  const send = createSmtpTextSender(url, from, to);
  return dispatchProvider({
    channel: 'email',
    transport: async (message) =>
      (await send(message))
        ? { state: 'ACCEPTED' }
        : { state: 'FAILED', code: 'SMTP_RECIPIENT_REJECTED' },
  });
}

export async function dispatchDue(
  outbox: DispatchOutbox,
  reports: readonly Report[],
  destination: Destination,
  clock: () => number = Date.now
) {
  const now = clock();
  const { id, provider, window, privacy, since } = destination;
  const eligible = reports
    .flatMap((report) => {
      const handover = report.handover;
      const generated = Date.parse(handover?.generatedAt ?? '');
      return handover?.source === 'LIVE' && generated >= since && generated <= now
        ? [{ report, handover, generated }]
        : [];
    })
    .sort((a, b) => b.generated - a.generated || a.handover.id.localeCompare(b.handover.id));
  const seen = new Set<string>();
  const campaigns = eligible.filter(({ handover }) => {
    if (seen.has(handover.id)) return false;
    seen.add(handover.id);
    return true;
  });
  const day = dayOf(now, window.timezone);
  const utcDay = Date.parse(day);
  const weekday = (new Date(utcDay).getUTCDay() + 6) % 7;
  const monday = new Date(utcDay - weekday * 86_400_000).toISOString().slice(0, 10);
  const previousMonday = new Date(Date.parse(monday) - 7 * 86_400_000).toISOString().slice(0, 10);
  const scheduledWindow = { ...window, notBefore: destination.morning };
  const enqueue = (handover: NonNullable<Report['handover']>, purpose: DeliveryPurpose) =>
    outbox.enqueue(
      handover,
      { destinationId: id, channel: provider.channel, purpose },
      provider,
      privacy,
      now
    );
  if (provider.capabilities.sends)
    for (const purpose of destination.purposes) {
      if (purpose === 'morning' || purpose === 'weekly') {
        if (!deliveryWindowOpen(now, scheduledWindow)) continue;
        const completed = campaigns.filter(({ handover }) => {
          const completion = Date.parse(handover.completion ?? '');
          if (!(completion >= since && completion <= now)) return false;
          const completedDay = dayOf(completion, window.timezone);
          return purpose === 'morning'
            ? completedDay >= new Date(utcDay - 86_400_000).toISOString().slice(0, 10)
            : completedDay >= previousMonday && completedDay < monday;
        });
        const latest = completed[0]?.handover;
        if (!latest) continue;
        const digest = {
          ...latest,
          id: `dispatch:${destination.projectId}:${purpose}:${purpose === 'morning' ? day : monday}`,
        };
        if (purpose === 'weekly') {
          // Preserve provenance and avoid extrapolating when coverage is incomplete.
          for (const key of [
            'scenarios',
            'incidents',
            'acceptedRepairs',
            'unresolvedIncidents',
          ] as const) {
            const values = completed.map(({ handover }) => handover.measurements[key]);
            digest.measurements = {
              ...digest.measurements,
              [key]: values.some((entry) => entry.value === null)
                ? measured(null, [])
                : measured(
                    values.reduce((sum, entry) => sum + (entry.value ?? 0), 0),
                    values.flatMap((entry) => entry.sources)
                  ),
            };
          }
          // Use allowlisted aggregate fields with no single-campaign outcome, links, or claims.
          const providerForDigest: DispatchProvider = {
            ...provider,
            preview: (report) => {
              const value = (
                key: 'scenarios' | 'incidents' | 'acceptedRepairs' | 'unresolvedIncidents'
              ) => report.measurements[key].value ?? 'Not measured';
              return `[LIVE] AFTERLIFE · Weekly reliability summary\n${previousMonday} to ${monday} (exclusive) · ${completed.length} completed handovers\nScenarios: ${value('scenarios')} · Incidents: ${value('incidents')}\nReady for review: ${value('acceptedRepairs')} · Unresolved: ${value('unresolvedIncidents')}`;
            },
          };
          outbox.enqueue(
            digest,
            { destinationId: id, channel: provider.channel, purpose },
            providerForDigest,
            privacy,
            now
          );
        } else enqueue(digest, purpose);
        continue;
      }
      for (const { report, handover } of campaigns) {
        const incident = report.priorityIncidentDetails;
        const eligible =
          purpose === 'completion'
            ? Date.parse(handover.completion ?? '') >= since
            : purpose === 'critical_incident'
              ? !!incident &&
                (incident.severity.toLowerCase() === 'critical' ||
                  destination.criticalInvariants?.includes(incident.invariant))
              : purpose === 'recovery_failure'
                ? (handover.measurements.failedRecoveries.value ?? 0) > 0
                : (handover.measurements.acceptedRepairs.value ?? 0) > 0;
        if (eligible) enqueue(handover, purpose);
      }
    }
  const results = [];
  for (const { id: deliveryId } of outbox.due(id, provider.channel, now)) {
    const purpose = (JSON.parse(deliveryId) as string[])[4] as Purpose;
    if (!destination.purposes.includes(purpose)) continue;
    const result = await outbox.process(
      deliveryId,
      id,
      provider,
      purpose === 'morning' || purpose === 'weekly' ? scheduledWindow : window,
      true,
      clock()
    );
    if (result) results.push(result.state);
  }
  return results;
}

export async function runConfiguredDispatch(
  dbPath: string,
  artifactsPath: string,
  env = process.env,
  { fetchImpl = fetch, clock = Date.now } = {}
) {
  if (!env.AFTERLIFE_DISPATCH_DESTINATIONS) return { processed: 0, states: [] };
  let config: unknown;
  try {
    config = JSON.parse(env.AFTERLIFE_DISPATCH_DESTINATIONS);
  } catch {
    throw new Error('Invalid AFTERLIFE_DISPATCH_DESTINATIONS JSON');
  }
  if (!Array.isArray(config)) throw new Error('Dispatch destinations must be an array');
  const configured = new Set<string>();
  const destinations = config.map((value): Destination => {
    const {
      id,
      channel,
      projectId,
      since,
      timezone,
      quietHours,
      morning = '08:00',
      triggers,
      privacy,
      criticalInvariants = [],
    } = value ?? {};
    const validTime = (time: unknown) =>
      typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
    if (
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(id) ||
      !channels.includes(channel) ||
      configured.has(channel) ||
      typeof projectId !== 'string' ||
      !projectId ||
      typeof since !== 'string' ||
      !/(?:Z|[+-]\d\d:\d\d)$/.test(since) ||
      !Number.isFinite(Date.parse(since)) ||
      typeof timezone !== 'string' ||
      !timezone ||
      !validTime(morning) ||
      (quietHours !== undefined &&
        (!validTime(quietHours?.start) || !validTime(quietHours?.end))) ||
      !Array.isArray(triggers) ||
      triggers.some((trigger) => !purposes.includes(trigger)) ||
      !Array.isArray(criticalInvariants) ||
      criticalInvariants.some((invariant) => typeof invariant !== 'string' || !invariant) ||
      !reportPrivacySchema.safeParse(privacy).success
    )
      throw new Error('Invalid Dispatch destination settings');
    const window = { timezone, quietHours };
    try {
      deliveryWindowOpen(0, window);
    } catch {
      throw new Error('Invalid Dispatch delivery window');
    }
    const provider =
      channel === 'whatsapp'
        ? dispatchProvider(
            {
              channel,
              token: env.AFTERLIFE_DISPATCH_WHATSAPP_TOKEN,
              phoneId: env.AFTERLIFE_DISPATCH_WHATSAPP_PHONE_ID,
              recipient: env.AFTERLIFE_DISPATCH_WHATSAPP_RECIPIENT,
              template: env.AFTERLIFE_DISPATCH_WHATSAPP_TEMPLATE,
            },
            fetchImpl
          )
        : channel === 'email'
          ? emailProvider(env)
          : dispatchProvider(
              {
                channel,
                webhook:
                  channel === 'slack'
                    ? env.AFTERLIFE_DISPATCH_SLACK_WEBHOOK
                    : env.AFTERLIFE_DISPATCH_DISCORD_WEBHOOK,
              },
              fetchImpl
            );
    if (!provider.capabilities.sends)
      throw new Error(`Dispatch provider is not configured: ${channel}`);
    configured.add(channel);
    return {
      id,
      provider,
      projectId,
      purposes: triggers,
      window,
      morning,
      privacy: reportPrivacySchema.parse(privacy),
      since: Date.parse(since),
      criticalInvariants,
    };
  });
  const store = new AfterlifeStore(dbPath);
  const outbox = new DispatchOutbox(dbPath);
  try {
    const data = new DashboardData(store, new RunArtifactStore(store, artifactsPath));
    const states = [];
    for (const destination of destinations) {
      const reports = store
        .listRuns(destination.projectId)
        .filter((run) => run.executionMode === 'live')
        .flatMap((run) => data.report(run, destination.criticalInvariants) ?? []);
      states.push(...(await dispatchDue(outbox, reports, destination, clock)));
    }
    return { processed: states.length, states };
  } finally {
    outbox.close();
    store.close();
  }
}
