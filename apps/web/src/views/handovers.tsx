import { Fragment, useRef, useState } from 'react';
import type {
  Candidate,
  Experiment,
  Run,
  Supervisor,
  Receipt,
  Report,
  RunEvent,
} from '../api/contract';
import { gsap, useWorkspaceMotion } from '../motion';
import { Panel, Empty, Icon, Status } from '../ui';
import { RecordedActivity } from './operations';
import { CanonicalReport } from './morning-report';

export interface BlackoutProps {
  run?: Run;
  events: RunEvent[];
  experiments: Experiment[];
  terminalCampaignStatus?: 'completed' | 'cancelled' | 'failed';
  supervisor: Supervisor | null;
  receipts: Receipt[];
  canMutate: boolean;
  action: (kind: 'interrupt' | 'restore') => void;
  error: string | null;
  pending: boolean;
}

function ReceiptStep({ step, name }: { step: string; name?: string }) {
  const [copyStatus, setCopyStatus] = useState('');
  if (!/^[a-f0-9]{64}$/i.test(step)) return <li>{step}</li>;
  const digest = step.slice(0, 12);
  const labelParts = name?.split('_');
  return (
    <li>
      <div className="receipt-step">
        {labelParts && (
          <span className="receipt-step-label">
            {labelParts.map((part, index) => (
              <Fragment key={index}>
                {part}
                {index < labelParts.length - 1 && (
                  <>
                    {'_'}
                    <wbr />
                  </>
                )}
              </Fragment>
            ))}
          </span>
        )}
        <span className="receipt-step-digest">
          <code title={step}>{digest}</code>
          <button
            type="button"
            aria-label={`Copy digest ${digest}`}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(step);
                setCopyStatus('Copied');
              } catch {
                setCopyStatus('Copy unavailable');
              }
            }}
          >
            Copy
          </button>
        </span>
        {copyStatus && <span role="status">{copyStatus}</span>}
      </div>
    </li>
  );
}

export function Blackout({
  run,
  events,
  experiments,
  terminalCampaignStatus,
  supervisor,
  receipts,
  canMutate,
  action,
  error,
  pending,
}: BlackoutProps) {
  const [confirmingPlug, setConfirmingPlug] = useState(false);
  const displayedStatus = terminalCampaignStatus ?? supervisor?.status;

  const enabled = canMutate && supervisor?.enabled && !!supervisor.workerId && !pending;
  const canRestore = enabled && ['interrupted', 'exited'].includes(supervisor.status);
  const canPullPlug = enabled && supervisor.status === 'running';
  const latestReceipt = receipts
    .filter((receipt) => receipt.resumedAt && receipt.runId === run?.id)
    .at(-1);
  const experimentNames = new Map(
    experiments.map(({ id, class: category, boundary }) => [id, `${category} · ${boundary}`])
  );
  const stages = useRef<HTMLOListElement>(null);
  useWorkspaceMotion(stages, [latestReceipt?.id, latestReceipt?.outcome], (element) => {
    element.dataset.stageMotion = 'enabled';
    const sequence = gsap.timeline();
    for (const stage of element.querySelectorAll('li')) {
      sequence.fromTo(
        stage,
        { opacity: 0.22 },
        { opacity: 1, duration: 0.22, clearProps: 'opacity' }
      );
    }
    return () => {
      delete element.dataset.stageMotion;
    };
  });
  const recoveryEvents = events.filter(
    (event) =>
      latestReceipt &&
      event.runId === latestReceipt.runId &&
      event.recoveryReceiptId === latestReceipt.id
  );
  const resumeEvent = recoveryEvents.find((event) => event.kind === 'worker.resume_started');
  const completionEvent = recoveryEvents.find((event) => event.kind === 'worker.recovery_receipt');
  const lease = supervisor?.lease;
  const workerReceipt =
    latestReceipt && (!lease || lease.fencingToken === latestReceipt.fencingToken)
      ? latestReceipt
      : undefined;
  const durations = receipts
    .flatMap((receipt) => (receipt.durationMs == null ? [] : [receipt.durationMs]))
    .sort((a, b) => a - b);
  const midpoint = Math.floor(durations.length / 2);
  const median = durations.length
    ? (durations[midpoint] + durations[Math.floor((durations.length - 1) / 2)]) / 2
    : null;

  return (
    <div className="blackout-layout p-6 space-y-6 max-w-5xl mx-auto">
      <div className="page-head">
        <div>
          <div className="eyebrow">Agent Survival</div>
          <h1>Blackout Mode</h1>
          <p className="muted">
            Interrupt the owned Omega worker. Keep the control plane available.
          </p>
        </div>
        {displayedStatus && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase text-muted-foreground">
              {terminalCampaignStatus ? 'Campaign Status:' : 'Supervisor Status:'}
            </span>
            <Status value={displayedStatus} />
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 bg-destructive/10 border border-destructive/20 text-destructive rounded-md text-sm">
          {error}
        </div>
      )}
      <section className="blackout-instruments" aria-label="Recovery instruments">
        <Panel title="Run">
          <code>{run?.id ?? 'Not recorded'}</code>
        </Panel>
        <Panel title="Lease / fencing token">
          {lease ? (
            <>
              <code>
                {lease.previousFencingToken == null
                  ? lease.fencingToken
                  : `${lease.previousFencingToken} → ${lease.fencingToken}`}
              </code>
              {lease.previousOwnerId && (
                <p>
                  Previous owner: <code>{lease.previousOwnerId}</code>
                </p>
              )}
              {lease.previousLeaseExpiresAt && (
                <p>
                  Previous expiry:{' '}
                  <time dateTime={lease.previousLeaseExpiresAt}>
                    {lease.previousLeaseExpiresAt}
                  </time>
                </p>
              )}
            </>
          ) : (
            'Not recorded'
          )}
        </Panel>
        <Panel title="Worker state">
          {supervisor?.status && supervisor.status !== 'unavailable' ? (
            <Status value={supervisor.status} />
          ) : workerReceipt ? (
            <p>
              {workerReceipt.outcome
                ? `Recovery ${workerReceipt.outcome}`
                : 'Resume recorded · outcome not recorded'}
            </p>
          ) : (
            'Not recorded'
          )}
          {supervisor?.workerId && (
            <p>
              <code>{supervisor.workerId}</code>
            </p>
          )}
        </Panel>
        <Panel title="Last checkpoint">
          <code>{supervisor?.checkpoint ?? run?.checkpoint ?? 'Not recorded'}</code>
        </Panel>
        <Panel title="Recovery receipts">
          {receipts.length ? (
            <>
              <strong className="mono">{receipts.length}</strong> recorded ·{' '}
              {median == null
                ? 'Duration not recorded'
                : `${median} ms median (${durations.length} measured)`}
            </>
          ) : (
            'Not recorded'
          )}
        </Panel>
      </section>

      <Panel title="Interruption → resume" className="blackout-sequence">
        {latestReceipt ? (
          <ol
            key={latestReceipt.id}
            ref={stages}
            className="worker-stages"
            data-sequence={latestReceipt.previousFencingToken != null ? 'paired' : 'resume-only'}
          >
            {latestReceipt.previousFencingToken != null && (
              <li data-stage="interrupted">
                <Icon name="power" />
                <span>
                  {workerReceipt && lease?.previousLeaseExpired === true
                    ? 'Previous worker lease expired'
                    : 'Previous worker lease replaced'}
                </span>
                {latestReceipt.previousOwnerExpiresAt && (
                  <code>Lease expiry · {latestReceipt.previousOwnerExpiresAt}</code>
                )}
              </li>
            )}
            <li data-stage="resumed">
              <Icon name="activity" />
              <span>Worker resume started</span>
              <code>
                {resumeEvent && `#${resumeEvent.sequence} · `}
                {latestReceipt.resumedAt}
              </code>
            </li>
            {latestReceipt.outcome && (
              <li data-stage="completed" data-outcome={latestReceipt.outcome}>
                <Icon name="activity" />
                <span>Recovery {latestReceipt.outcome}</span>
                <code>
                  {completionEvent && `#${completionEvent.sequence} · `}
                  {latestReceipt.completedAt}
                </code>
              </li>
            )}
          </ol>
        ) : (
          <Empty title="No recorded worker interruption or resume sequence." />
        )}
      </Panel>

      <div className="split">
        <Panel title="Supervisor control" className="blackout-action">
          {!enabled && (
            <p className="notice">
              Controls require an enabled local supervisor and an observed worker on a non-replay
              run.
            </p>
          )}
          {!supervisor ? (
            <Empty title="No Supervisor" description="No supervisor state available." />
          ) : (
            <div className="space-y-4">
              <div className="pt-4 border-t flex flex-col gap-3">
                {/* Pull the plug section */}
                {!confirmingPlug ? (
                  <button
                    disabled={!canPullPlug || !canMutate}
                    onClick={() => setConfirmingPlug(true)}
                    className="w-full bg-destructive text-destructive-foreground hover:bg-destructive/90 py-2 px-4 rounded font-semibold disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    Interrupt agents
                  </button>
                ) : (
                  <div className="p-3 bg-destructive/5 border border-destructive/20 rounded space-y-2">
                    <p className="text-xs font-medium text-destructive">
                      Interrupt worker {supervisor.workerId} on campaign {supervisor.runId}? The
                      supervisor remains available to observe the outcome. Recovery is not
                      guaranteed.
                    </p>
                    <div className="flex gap-2">
                      <button
                        disabled={!canPullPlug}
                        onClick={() => {
                          action('interrupt');
                          setConfirmingPlug(false);
                        }}
                        className="flex-1 bg-destructive text-destructive-foreground py-1.5 px-3 rounded text-xs font-semibold hover:bg-destructive/90 disabled:opacity-50"
                      >
                        Yes, Pull Plug
                      </button>
                      <button
                        disabled={pending}
                        onClick={() => setConfirmingPlug(false)}
                        className="flex-1 bg-secondary text-secondary-foreground py-1.5 px-3 rounded text-xs font-semibold hover:bg-secondary/80"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Restore worker button */}
                <button
                  disabled={!canRestore || !canMutate || pending}
                  onClick={() => action('restore')}
                  className="w-full bg-primary text-primary-foreground hover:bg-primary/90 py-2 px-4 rounded font-semibold disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {pending ? 'Awaiting supervisor…' : 'Restore worker'}
                </button>
              </div>
            </div>
          )}
        </Panel>

        <Panel title="Checkpoint & Before Snapshot" className="space-y-4">
          {latestReceipt?.reexecutedSteps && (
            <p>Steps executed after resume: {latestReceipt.reexecutedSteps.length} recorded</p>
          )}
          {supervisor?.checkpoint ? (
            <div className="recorder-snapshot">
              <div className="text-xs text-muted-foreground">
                Completed external operations: {supervisor.completedOperations.length} recorded
              </div>
              <details>
                <summary>
                  Recorded evidence · {supervisor.artifactDigests.length} artifact digests
                </summary>
                <ul>
                  {[...supervisor.completedOperations, ...supervisor.artifactDigests].map(
                    (item, index) => (
                      <li key={index}>
                        <code>{item}</code>
                      </li>
                    )
                  )}
                </ul>
              </details>
            </div>
          ) : (
            <Empty title="No Checkpoint" description="No active checkpoint recorded." />
          )}
        </Panel>
      </div>

      <Panel title="Receipts & History" className="space-y-4">
        {receipts.length === 0 ? (
          <Empty title="No recovery receipts recorded." />
        ) : (
          <div className="space-y-3">
            {receipts.map((receipt) => (
              <article key={receipt.id} className="recovery-receipt">
                <header>
                  <h3>Recovery receipt</h3>
                  <code>{receipt.id}</code>
                  {receipt.outcome && <Status value={receipt.outcome} />}
                </header>
                <dl className="receipt-instruments">
                  <div>
                    <dt>Fencing token</dt>
                    <dd>
                      <code>
                        {receipt.previousFencingToken == null && receipt.fencingToken == null
                          ? 'Not recorded'
                          : `${receipt.previousFencingToken ?? 'Not recorded'} → ${receipt.fencingToken ?? 'Not recorded'}`}
                      </code>
                    </dd>
                  </div>
                  <div>
                    <dt>Previous owner expiry</dt>
                    <dd>
                      {receipt.previousOwnerExpiresAt ? (
                        <time dateTime={receipt.previousOwnerExpiresAt}>
                          {receipt.previousOwnerExpiresAt}
                        </time>
                      ) : (
                        'Not recorded'
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Resumed checkpoint</dt>
                    <dd>
                      <code>{receipt.checkpoint ?? 'Not recorded'}</code>
                    </dd>
                  </div>
                </dl>
                <div className="receipt-steps">
                  {(
                    [
                      ['Skipped steps', receipt.skippedSteps],
                      ['Steps executed after resume', receipt.reexecutedSteps],
                    ] as const
                  ).map(([title, steps]) => (
                    <section key={title}>
                      <h4>{title}</h4>
                      {steps?.length ? (
                        <ul>
                          {steps.map((step, index) => (
                            <ReceiptStep
                              key={`${index}:${step}`}
                              step={step}
                              name={experimentNames.get(step)}
                            />
                          ))}
                        </ul>
                      ) : (
                        <p>{steps ? 'None recorded' : 'Not recorded'}</p>
                      )}
                    </section>
                  ))}
                </div>
                <details>
                  <summary>Worker and operation evidence</summary>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs text-muted-foreground">
                    <div>Run: {receipt.runId}</div>
                    <div>
                      Workflow: {receipt.workflowKind ?? receipt.workflowId ?? 'Not recorded'}
                    </div>
                    <div>Previous worker: {receipt.previousWorkerId ?? 'Not recorded'}</div>
                    <div>New worker: {receipt.newWorkerId ?? 'Not recorded'}</div>
                    <div>
                      Duration: {receipt.durationMs !== null ? `${receipt.durationMs}ms` : 'N/A'}
                    </div>
                    <div>
                      Duplicates:{' '}
                      {receipt.duplicateEffects !== null ? receipt.duplicateEffects : 'N/A'}
                    </div>
                  </div>
                  <dl>
                    {(
                      [
                        ['Completed before interruption', receipt.completedBefore],
                        ['Preserved', receipt.reused],
                        ['Newly completed', receipt.newlyCompleted],
                        ['Retried', receipt.retried],
                        ['Interrupted attempts', receipt.interruptedAttempts],
                        ['Reconciled', receipt.reconciled],
                        ['Ambiguous', receipt.ambiguous],
                        ['Remaining', receipt.remaining],
                      ] as const
                    ).map(([label, identities]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{identities.length ? identities.join(', ') : 'None recorded'}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
                <div className="flex flex-wrap gap-1 pt-2">
                  {receipt.reused.length > 0 && (
                    <span className="px-2 py-0.5 bg-blue-500/10 text-blue-600 rounded text-xs">
                      Reused: {receipt.reused.length}
                    </span>
                  )}
                  {receipt.newlyCompleted.length > 0 && (
                    <span className="px-2 py-0.5 bg-green-500/10 text-green-600 rounded text-xs">
                      New: {receipt.newlyCompleted.length}
                    </span>
                  )}
                  {receipt.retried.length > 0 && (
                    <span className="px-2 py-0.5 bg-yellow-500/10 text-yellow-600 rounded text-xs">
                      Retried: {receipt.retried.length}
                    </span>
                  )}
                  {receipt.interruptedAttempts.length > 0 && (
                    <span className="px-2 py-0.5 bg-red-500/10 text-red-600 rounded text-xs">
                      Interrupted: {receipt.interruptedAttempts.length}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

export interface MorningReportProps {
  report: Report | null;
  artifact: (id: string, runId?: string) => string | undefined;
  source: string;
  events: RunEvent[];
  candidates: Candidate[];
  link: (view: string, id?: string, runId?: string) => string;
}

export function MorningReport({ report, ...props }: MorningReportProps) {
  const { artifact, source, events, link, candidates } = props;
  if (!report) {
    return (
      <div className="paper p-8 max-w-4xl mx-auto my-6 bg-amber-50/30 border shadow-sm rounded-lg">
        <Empty title="No Morning Report" description="No operational report generated yet." />
      </div>
    );
  }
  if (report.handover) {
    return (
      <CanonicalReport
        handover={report.handover}
        report={report}
        artifact={artifact}
        events={events}
        candidates={candidates}
        link={link}
      />
    );
  }

  const now = new Date(report.generatedAt);
  const localTimeStr = now.toLocaleString();
  const utcTimeStr = now.toUTCString();

  const handleExportJson = () => {
    const dataStr =
      'data:text/json;charset=utf-8,' +
      encodeURIComponent(JSON.stringify({ ...report, source }, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `morning_report_${report.runId}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handleExportMarkdown = () => {
    const list = (items: string[]) =>
      items.length ? items.map((item) => '- ' + item).join('\n') : 'None recorded.';
    const { stats } = report;
    const mdContent =
      [
        `# The Morning After: ${report.headline}\n\nSource: ${source}\n\nRun: ${report.runId} · Manifest v${report.version} · UTC: ${report.generatedAt}`,
        `## Executive summary\n${report.summary}`,
        `## Overnight statistics\n${list([
          `Application interruptions: ${stats.applicationInterruptions ?? 'Not measured'}`,
          `Worker interruptions: ${stats.workerInterruptions ?? 'Not measured'}`,
          `Unique defects: ${stats.uniqueDefects ?? 'Not measured'}`,
          `Repeated failures: ${stats.repeatedFailures ?? 'Not measured'}`,
          `Candidates: ${stats.candidates ?? 'Not measured'}`,
          `Accepted for review: ${stats.acceptedForReview ?? 'Not measured'}`,
        ])}`,
        `## Incident\n${report.incident ? report.incident.title + ' — ' + report.incident.severityReason : 'None recorded.'}`,
        `## Verified items\n${report.verified.title}\n\n${list(report.verified.evidence)}`,
        `## Rejected items\n${report.rejected.title}\n\n${list(report.rejected.evidence)}`,
        `## Recovery receipts\n${list(report.recoveryReceipts.map((receipt) => `${receipt.id}: duration ${receipt.durationMs === null ? 'not measured' : receipt.durationMs + ' ms'}; duplicate completed effects ${receipt.duplicateEffects ?? 'not measured'}`))}`,
        `## SonarQube\n${report.sonar}`,
        `## Decisions\n${list(report.decisions)}`,
        `## Evidence IDs\n${list(report.evidence)}`,
        `## Limitations\n${list(report.limitations)}`,
      ].join('\n\n') + '\n';
    const dataStr = 'data:text/markdown;charset=utf-8,' + encodeURIComponent(mdContent);
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `morning_report_${report.runId}.md`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="paper max-w-4xl mx-auto my-6 p-8 bg-[#fdfbf7] text-[#2c2c2c] border border-amber-900/10 shadow-md rounded-md space-y-8 font-serif">
      {/* Header & Controls */}
      <div className="flex justify-between items-start border-b border-amber-900/20 pb-4">
        <div>
          <div className="eyebrow">The morning after · Engineering handover</div>
          <div className="eyebrow report-source">{source}</div>
          <h1 className="text-3xl font-bold tracking-tight mt-1 font-serif">{report.headline}</h1>
          <p className="text-sm text-muted-foreground mt-1 font-sans">{report.summary}</p>
        </div>
        <div className="flex gap-2 font-sans">
          <button
            onClick={handleExportJson}
            className="px-3 py-1 text-xs border border-amber-900/20 rounded hover:bg-amber-100/55 transition-colors"
          >
            Export JSON
          </button>
          <button
            onClick={handleExportMarkdown}
            className="px-3 py-1 text-xs border border-amber-900/20 rounded hover:bg-amber-100/55 transition-colors"
          >
            Export Markdown
          </button>
          <button
            onClick={handlePrint}
            className="px-3 py-1 text-xs bg-amber-900 text-amber-50 rounded hover:bg-amber-800 transition-colors"
          >
            Print / PDF
          </button>
        </div>
      </div>

      <div className="report-brief">
        <h2>Next actions</h2>
        {report.decisions.length ? (
          <ul>
            {report.decisions.map((decision, index) => (
              <li key={index}>{decision}</li>
            ))}
          </ul>
        ) : (
          <p>No review decisions recorded.</p>
        )}
        <div className="row">
          {report.incident && (
            <>
              <a href={link('incident', report.incident.id)}>Open incident</a>
              <a href={link('replay', report.incident.id)}>Replay failure</a>
            </>
          )}
          <a href={link('dispatch')}>Prepare a public summary</a>
          <span>Voice briefing not configured</span>
        </div>
      </div>
      <RecordedActivity events={events} link={link} />
      {/* Timestamp info */}
      <div className="flex justify-between text-xs text-amber-900/60 font-sans border-b border-amber-900/10 pb-2">
        <div>Local Time: {localTimeStr}</div>
        <div>UTC Technical Detail: {utcTimeStr}</div>
      </div>

      {/* Section 1: Run & Version */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          1. Run Metadata & Version
        </h2>
        <div className="grid grid-cols-2 gap-4 text-sm font-sans">
          <div>
            <span className="font-semibold">Version:</span> {report.version}
          </div>
          <div>
            <span className="font-semibold">Run ID:</span> {report.runId}
          </div>
          <div>
            <span className="font-semibold">Generated At:</span> {report.generatedAt}
          </div>
          <div>
            <span className="font-semibold">Sonar Status:</span> {report.sonar}
          </div>
        </div>
      </section>

      {/* Section 2: Executive Stats */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          2. Executive Statistics
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm font-sans bg-amber-50/50 p-4 rounded border border-amber-900/10">
          <div>Application Interruptions: {report.stats.applicationInterruptions ?? 'N/A'}</div>
          <div>Worker Interruptions: {report.stats.workerInterruptions ?? 'N/A'}</div>
          <div>Unique Defects: {report.stats.uniqueDefects ?? 'N/A'}</div>
          <div>Repeated Failures: {report.stats.repeatedFailures ?? 'N/A'}</div>
          <div>Candidates: {report.stats.candidates ?? 'N/A'}</div>
          <div>Accepted For Review: {report.stats.acceptedForReview ?? 'N/A'}</div>
        </div>
      </section>

      {/* Section 3: Incident Details */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          3. Incident Summary
        </h2>
        {report.incident ? (
          <div className="space-y-2 text-sm font-sans bg-white p-4 rounded border">
            <div className="font-semibold">
              {report.incident.title} (Severity: {report.incident.severity})
            </div>
            <div className="text-muted-foreground text-xs">{report.incident.severityReason}</div>
            <div className="font-mono text-xs">Fingerprint: {report.incident.fingerprint}</div>
          </div>
        ) : (
          <p className="text-sm italic text-amber-900/60 font-sans">
            No incident recorded for this run.
          </p>
        )}
      </section>

      {/* Section 4: Verified Findings */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          4. Verified Items
        </h2>
        <div className="text-sm font-sans space-y-1">
          <div className="font-semibold">{report.verified.title}</div>
          <ul className="list-disc pl-5 text-xs text-muted-foreground">
            {report.verified.evidence.map((ev, i) => (
              <li key={i}>
                {ev}{' '}
                {artifact(ev) ? (
                  <a href={artifact(ev)} className="underline text-blue-600 ml-1">
                    Evidence Link
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Section 5: Rejected Findings */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          5. Rejected Items
        </h2>
        <div className="text-sm font-sans space-y-1">
          <div className="font-semibold">{report.rejected.title}</div>
          <ul className="list-disc pl-5 text-xs text-muted-foreground">
            {report.rejected.evidence.map((ev, i) => (
              <li key={i}>
                {ev}{' '}
                {artifact(ev) ? (
                  <a href={artifact(ev)} className="underline text-blue-600 ml-1">
                    Evidence Link
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Section 6: Recovery Receipts */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          6. Recovery Receipts
        </h2>
        {report.recoveryReceipts.length === 0 ? (
          <p className="text-sm italic text-amber-900/60 font-sans">No recovery receipts.</p>
        ) : (
          <div className="space-y-2 font-sans text-xs">
            {report.recoveryReceipts.map((rec) => (
              <div key={rec.id} className="p-2 bg-white rounded border flex justify-between">
                <span>Receipt: {rec.id}</span>
                <span>Checkpoint: {rec.checkpoint || 'None'}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Section 7: Sonar Status */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          7. Sonar Status
        </h2>
        <div className="text-sm font-sans">
          Current Status: <span className="font-mono font-bold">{report.sonar}</span>
        </div>
      </section>

      {/* Section 8: Decisions */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          8. Key Decisions
        </h2>
        <ul className="list-disc pl-5 text-sm font-sans space-y-1">
          {report.decisions.map((dec, i) => (
            <li key={i}>{dec}</li>
          ))}
        </ul>
      </section>

      {/* Section 9: Evidence References */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          9. Evidence References
        </h2>
        <div className="flex flex-wrap gap-2 text-xs font-sans">
          {report.evidence.map((ev, i) => (
            <span key={i} className="px-2 py-1 bg-amber-100/60 rounded border border-amber-900/10">
              {ev}{' '}
              {artifact(ev) ? (
                <a href={artifact(ev)} className="underline text-blue-600 ml-1">
                  Link
                </a>
              ) : null}
            </span>
          ))}
        </div>
      </section>

      {/* Section 10: Limitations */}
      <section className="space-y-2">
        <h2 className="text-xl font-bold border-b border-amber-900/10 pb-1 font-serif">
          10. Limitations & Constraints
        </h2>
        <ul className="list-disc pl-5 text-sm font-sans space-y-1 text-amber-900/80">
          {report.limitations.map((lim, i) => (
            <li key={i}>{lim}</li>
          ))}
        </ul>
      </section>

      {/* Section 11: Sign-off & Footer */}
      <section className="pt-4 border-t border-amber-900/25 flex justify-between items-center text-xs text-amber-900/60 font-sans">
        <div>Generated via Afterlife Dashboard Engine</div>
        <div>Version 1 Report End</div>
      </section>
    </div>
  );
}
