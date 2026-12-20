import {
  type Candidate,
  type Handover,
  type EvidenceReference,
  type Report,
  type RunEvent,
} from '../api/contract';
import { downloadFile, evidenceLabel } from '../dispatch-artifacts';
import { morningReportIncident, morningReportMarkdown } from '../report-markdown';
import { Metric, Panel } from '../ui';

interface CanonicalReportProps {
  handover: Handover;
  report: Report;
  artifact: (id: string, runId?: string) => string | undefined;
  events: RunEvent[];
  candidates: Candidate[];
  link: (view: string, id?: string, runId?: string) => string;
}

function duration(value: number | null) {
  if (value === null) return 'Not measured';
  const seconds = Math.floor(value / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return [
    hours ? `${hours} h` : '',
    minutes ? `${minutes} min` : '',
    seconds % 60 || !seconds ? `${seconds % 60} s` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function CanonicalReport({
  handover,
  report,
  artifact,
  candidates,
  events,
  link,
}: CanonicalReportProps) {
  const { measurements: data, runId } = handover;
  const incident = morningReportIncident(report, handover);
  const incidentRunId = handover.priorityIncident?.runId ?? report.runId;
  const date = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'long',
    timeZone: handover.timezone,
  });
  const time = new Intl.DateTimeFormat(undefined, {
    timeStyle: 'short',
    timeZone: handover.timezone,
  });
  const source = evidenceLabel(handover.source);
  const agents = ['ATLAS', 'CHAOS', 'PHOENIX', 'ARGUS', 'LOKI'] as const;
  const repairs =
    report.repairCandidates ?? candidates.map((candidate) => ({ runId: report.runId, candidate }));
  const verified = repairs.filter(({ candidate }) => candidate.verdict === 'verified');
  const rejected = repairs.filter(({ candidate }) => candidate.verdict === 'rejected');
  const waiting = repairs.filter(
    ({ candidate }) => candidate.verdict !== 'verified' && candidate.verdict !== 'rejected'
  );
  const verificationTarget = verified[0] ?? waiting[0] ?? rejected[0];
  const verificationLink = link(
    'verification',
    verificationTarget?.candidate.id,
    verificationTarget?.runId
  );
  const notes = agents.flatMap((agent) => {
    const event = events
      .filter(
        (entry) =>
          entry.agent === agent &&
          (agent !== 'LOKI' || entry.kind.toLowerCase().includes('evaluat'))
      )
      .at(-1);
    return event ? [{ agent, event }] : [];
  });
  const label = (value: number | null) => value ?? 'Not measured';
  const evidenceLink = (ref: EvidenceReference) => {
    if (ref.kind === 'incident') return link('incident', ref.id, ref.runId);
    if (ref.kind === 'receipt') return link('blackout', undefined, ref.runId);
    if (ref.kind === 'repair') return link('repairs', undefined, ref.runId);
    if (ref.kind === 'artifact') return artifact(ref.id, ref.runId);
    return link('events', undefined, ref.runId);
  };

  return (
    <article className="stack canonical-report">
      <header className="panel handover-cover">
        <div className="handover-kicker">
          <span className="eyebrow">The Morning After · Engineering handover</span>
          <span className="handover-source">{source}</span>
        </div>
        <p className="handover-date">
          Good morning · {date.format(new Date(handover.generatedAt))}
        </p>
        <h1>{handover.headline}</h1>
        <p>
          {handover.repository ?? 'Repository not recorded'} · {duration(data.elapsedMs.value)}{' '}
          elapsed
        </p>
        <p className="handover-outcome" data-attention={handover.outcome !== 'HEALTHY'}>
          {handover.outcome.replaceAll('_', ' ')}
        </p>
        <p>{report.summary}</p>
        <div className="handover-toolbar dispatch-actions">
          <button
            className="button"
            onClick={() =>
              downloadFile(
                `morning_report_${report.runId}.json`,
                'application/json',
                JSON.stringify({ ...report, source }, null, 2)
              )
            }
          >
            Export JSON
          </button>
          <button
            className="button"
            onClick={() =>
              downloadFile(
                'morning-report.md',
                'text/markdown',
                morningReportMarkdown(
                  report,
                  handover,
                  repairs,
                  notes.map(({ agent, event }) => `${agent} — ${event.title}`)
                )
              )
            }
          >
            Export Markdown
          </button>
          <button className="button" onClick={() => window.print()}>
            Print / PDF
          </button>
        </div>
      </header>

      <section className="panel handover-priority" aria-labelledby="handover-priority">
        <span className="eyebrow">01 · What matters</span>
        <h2 id="handover-priority">{handover.nextAction}</h2>
        <div className="dispatch-actions">
          {handover.priorityIncident && (
            <a href={link('replay', handover.priorityIncident.id, handover.priorityIncident.runId)}>
              Replay the incident
            </a>
          )}
          <a href={verificationLink}>Review verification</a>
          <a href={link('dispatch')}>Open Dispatch</a>
        </div>
      </section>

      <div className="handover-metrics" aria-label="Campaign outcomes">
        <Metric label="Scenarios" value={label(data.scenarios.value)} />
        <Metric label="Unique incidents" value={label(data.incidents.value)} />
        <Metric label="Ready for review" value={label(data.acceptedRepairs.value)} />
        <Metric label="Unresolved" value={label(data.unresolvedIncidents.value)} />
      </div>

      <div className="handover-grid">
        <Panel title="Overnight signal" label={handover.timezone}>
          <ol className="handover-timeline">
            {handover.timeline.map((item, index) => (
              <li key={`${item.source.id}:${item.at}:${index}`}>
                <time dateTime={item.at}>{time.format(new Date(item.at))}</time>
                <a href={evidenceLink(item.source)}>{item.title}</a>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel title="What failed">
          <div className="dispatch-form">
            {incident && (
              <p>
                <a href={link('incident', incident.id, incidentRunId)}>{incident.title}</a> —{' '}
                {incident.severityReason}
              </p>
            )}
            <p>
              Unresolved incidents: <strong>{label(data.unresolvedIncidents.value)}</strong>
            </p>
            <p>
              Rejected repairs: <strong>{label(data.rejectedRepairs.value)}</strong>
            </p>
            <p>
              Failed or cancelled recovery receipts:{' '}
              <strong>{label(data.failedRecoveries.value)}</strong>
            </p>
            <p>
              SonarQube: <strong>{handover.sonar}</strong>
            </p>
            {rejected.map(({ candidate, runId: repairRunId }) => (
              <p key={`${repairRunId}:${candidate.id}`}>
                {candidate.title} — {candidate.reason}{' '}
                <a href={link('repairs', candidate.id, repairRunId)}>Review candidate</a>
              </p>
            ))}
            <ul className="handover-list">
              {handover.limitations.map((value) => (
                <li key={value}>{value}</li>
              ))}
            </ul>
          </div>
        </Panel>
        <Panel title="Verified repairs">
          {verified.length ? (
            <ul className="handover-list">
              {verified.map(({ candidate, runId: repairRunId }) => (
                <li key={`${repairRunId}:${candidate.id}`}>
                  <strong>{candidate.title}</strong> — {candidate.reason}{' '}
                  <a href={link('repairs', candidate.id, repairRunId)}>Review candidate</a>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              No fully verified candidates recorded.{' '}
              <a href={verificationLink}>Open repair review</a>
            </p>
          )}
          {waiting.length > 0 && (
            <ul className="handover-list">
              {waiting.map(({ candidate, runId: repairRunId }) => (
                <li key={`${repairRunId}:${candidate.id}`}>
                  <strong>{candidate.title}</strong> — {candidate.verdict}.{' '}
                  <a href={link('verification', candidate.id, repairRunId)}>
                    Review verification evidence
                  </a>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Agent handover">
          {notes.length ? (
            <ul className="handover-list">
              {notes.map(({ agent, event }) => (
                <li key={event.id}>
                  <strong>{agent}</strong> — {event.title}
                  {event.evidence && (
                    <>
                      , <a href={artifact(event.evidence, event.runId)}>evidence</a>
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p>No agent handover events were available for the selected run.</p>
          )}
          <p>
            Tirion operations:{' '}
            {handover.tirion.length
              ? handover.tirion.map((entry) => entry.status).join(', ')
              : 'Not recorded'}
          </p>
        </Panel>
        <Panel title="Cost and efficiency">
          <dl className="dispatch-readiness">
            <div>
              <dt>Campaign cost</dt>
              <dd>
                {handover.cost
                  ? `${handover.cost.amount} ${handover.cost.currency}${handover.cost.estimated ? ' (estimated)' : ''}`
                  : 'Not measured'}
              </dd>
            </div>
            <div>
              <dt>Active execution</dt>
              <dd>{duration(data.activeExecutionMs.value)}</dd>
            </div>
            <div>
              <dt>Median recorded recovery</dt>
              <dd>{duration(data.medianRecoveryMs.value)}</dd>
            </div>
            <div>
              <dt>Verification time</dt>
              <dd>{duration(data.verificationMs.value)}</dd>
            </div>
            <div>
              <dt>Steps reexecuted after resume</dt>
              <dd>{label(data.repeatedWork.value)}</dd>
            </div>
          </dl>
        </Panel>
        <Panel title="Evidence" label={`MANIFEST V${handover.version}`}>
          <ul className="handover-list">
            <li>
              <a href={link('events', undefined, runId)}>Campaign event log</a>
            </li>
            <li>
              <a href={verificationLink}>Quality analysis</a>
            </li>
            <li>
              <a href={link('blackout', undefined, runId)}>Recovery receipts</a>
            </li>
            {handover.evidence.map((ref) => (
              <li key={`${ref.runId}:${ref.id}`}>
                <a href={evidenceLink(ref)}>{ref.id}</a>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </article>
  );
}
