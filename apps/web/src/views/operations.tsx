import { useState, type KeyboardEvent } from 'react';
import { Status, Panel, Empty, Icon } from '../ui';
import type {
  Project,
  Run,
  RunEvent,
  Experiment,
  Incident,
  Candidate,
  RepairHistory,
} from '../api/contract';

const heatmapOutcomes = {
  passed: { label: 'Passed', mark: '✓' },
  violated: { label: 'Violated', mark: '×' },
  inconclusive: { label: 'Inconclusive', mark: '?' },
  pending: { label: 'Pending', mark: '…' },
  not_applicable: { label: 'Not applicable', mark: '–' },
  unreachable: { label: 'Unreachable', mark: '∅' },
  missing: { label: 'Not recorded', mark: '·' },
};

export function CampaignEvidence({
  run,
  project,
  link,
}: {
  run: Run;
  project: Project;
  link: (view: string, id?: string) => string;
}) {
  const [componentId, setComponentId] = useState('');
  const component = project.components.find((entry) => entry.id === componentId);
  return (
    <details className="campaign-evidence">
      <summary>Campaign evidence and project components</summary>
      <dl className="campaign-facts">
        <div>
          <dt>Campaign</dt>
          <dd>
            <code>{run.id}</code>
          </dd>
        </div>
        <div>
          <dt>Revision</dt>
          <dd>
            <code>{run.revision}</code>
          </dd>
        </div>
        <div>
          <dt>Checkpoint</dt>
          <dd>{run.checkpoint ? <code>{run.checkpoint}</code> : 'Not reported'}</dd>
        </div>
        <div>
          <dt>Scenario coverage</dt>
          <dd>
            {run.metrics.experimentsCompleted ?? '—'} / {run.metrics.experimentsDeclared ?? '—'}
          </dd>
        </div>
        <div>
          <dt>Boundary coverage</dt>
          <dd>
            {run.metrics.boundariesReached ?? '—'} / {run.metrics.boundariesDeclared ?? '—'}
          </dd>
        </div>
      </dl>
      <div className="row">
        {project.components.map((entry) => (
          <button
            key={entry.id}
            aria-pressed={componentId === entry.id}
            onClick={() => setComponentId(entry.id)}
          >
            {entry.name} ({entry.kind})
          </button>
        ))}
      </div>
      {component && (
        <p>
          Component <code>{component.id}</code> ·{' '}
          {
            project.edges.filter((edge) => edge.from === component.id || edge.to === component.id)
              .length
          }{' '}
          connected edges
        </p>
      )}
      <div className="row">
        <a href={link('experiments')}>Experiment results</a>
        <a href={link('events')}>Event log</a>
      </div>
    </details>
  );
}

export function Experiments({
  experiments,
  link,
}: {
  experiments: Experiment[];
  link: (view: string, id?: string) => string;
}) {
  const [filterClass, setFilterClass] = useState<string>('');
  const [filterInvariant, setFilterInvariant] = useState<string>('');
  const [filterOutcome, setFilterOutcome] = useState<string>('');
  const [boundary, setBoundary] = useState('');
  const [revision, setRevision] = useState('');
  const [agentRun, setAgentRun] = useState('');
  const [frequency, setFrequency] = useState('');
  const [selection, setSelection] = useState<{ id: string; invariant: string } | null>(null);

  const filtered = experiments.filter((ex) => {
    if (filterClass && ex.class !== filterClass) return false;
    if (boundary && ex.boundary !== boundary) return false;
    if (revision && ex.revision !== revision) return false;
    if (agentRun && ex.agentRunId !== agentRun) return false;
    if (
      frequency &&
      `${ex.reproductionFrequency?.reproduced}/${ex.reproductionFrequency?.attempted}` !== frequency
    )
      return false;
    if (
      (filterInvariant || filterOutcome) &&
      !ex.evaluations.some(
        (ev) =>
          (!filterInvariant ||
            ev.invariant.toLowerCase().includes(filterInvariant.trim().toLowerCase())) &&
          (!filterOutcome || ev.outcome === filterOutcome)
      )
    )
      return false;
    return true;
  });
  const definitions = new Map(
    filtered.flatMap((ex) => ex.evaluations.map((ev) => [ev.invariant, ev] as const))
  );
  const invariants = [...definitions.keys()].sort((left, right) => left.localeCompare(right));
  const selectedCell = filtered.find((item) => item.id === selection?.id);
  const selectedEvaluation = selectedCell?.evaluations.find(
    (item) => item.invariant === selection?.invariant
  );

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <div className="eyebrow">Experiment ledger / boundary coverage</div>
          <h1>Experiments Matrix</h1>
          <p>Outcomes by boundary and invariant. Missing evaluations are not passes.</p>
        </div>
      </header>
      <div className="experiment-filters">
        <input
          type="text"
          placeholder="Filter class..."
          aria-label="Experiment class"
          value={filterClass}
          onChange={(e) => setFilterClass(e.target.value)}
        />
        <input
          type="text"
          placeholder="Filter invariant..."
          aria-label="Invariant"
          value={filterInvariant}
          onChange={(e) => setFilterInvariant(e.target.value)}
        />
        <input
          type="text"
          placeholder="Filter outcome..."
          aria-label="Outcome"
          value={filterOutcome}
          onChange={(e) => setFilterOutcome(e.target.value)}
        />
        {(
          [
            ['Boundary', boundary, setBoundary, experiments.map((item) => item.boundary)],
            ['Revision', revision, setRevision, experiments.map((item) => item.revision)],
            [
              'Agent run',
              agentRun,
              setAgentRun,
              experiments.flatMap((item) => (item.agentRunId ? [item.agentRunId] : [])),
            ],
            [
              'Reproduction frequency',
              frequency,
              setFrequency,
              experiments.flatMap((item) =>
                item.reproductionFrequency
                  ? [
                      `${item.reproductionFrequency.reproduced}/${item.reproductionFrequency.attempted}`,
                    ]
                  : []
              ),
            ],
          ] as const
        ).map(([label, value, change, options]) => (
          <label className="filter-field" key={label}>
            {label}
            <select value={value} onChange={(event) => change(event.target.value)}>
              <option value="">All</option>
              {[...new Set(options)]
                .sort((left, right) => left.localeCompare(right))
                .map((item) => (
                  <option key={item}>{item}</option>
                ))}
            </select>
          </label>
        ))}
      </div>

      {filtered.length === 0 ? (
        <Empty
          title={experiments.length ? 'No Experiments Found' : 'No Experiments Recorded'}
          description={
            experiments.length
              ? 'No experiments match the selected filters.'
              : 'No experiment coverage has been recorded for this run.'
          }
        />
      ) : (
        <section className="matrix-panel panel">
          <ul className="heatmap-legend" aria-label="Invariant outcome legend">
            {Object.entries(heatmapOutcomes).map(([outcome, { label, mark }]) => (
              <li key={outcome}>
                <span className="heatmap-cell" data-outcome={outcome} aria-hidden="true">
                  {mark}
                </span>
                {label}
              </li>
            ))}
          </ul>
          <div className="table-scroll" role="region" aria-label="Experiment results">
            <table className="experiment-matrix">
              <thead>
                <tr>
                  <th style={{ padding: '8px' }}>ID</th>
                  <th style={{ padding: '8px' }}>Class</th>
                  <th style={{ padding: '8px' }}>Boundary</th>
                  <th style={{ padding: '8px' }}>Revision</th>
                  <th style={{ padding: '8px' }}>Seed</th>
                  {invariants.map((invariant) => (
                    <th
                      scope="col"
                      key={invariant}
                      title={definitions.get(invariant)?.invariantName}
                      className="heatmap-heading"
                    >
                      {invariant}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((ex) => (
                  <tr key={ex.id} data-selected={selectedCell?.id === ex.id}>
                    <th scope="row" style={{ padding: '8px' }}>
                      <code className="matrix-identifier" title={ex.id}>
                        {ex.id}
                      </code>
                    </th>
                    <td style={{ padding: '8px' }}>{ex.class}</td>
                    <td style={{ padding: '8px' }}>{ex.boundary}</td>
                    <td style={{ padding: '8px' }}>
                      <code className="matrix-identifier" title={ex.revision}>
                        {ex.revision}
                      </code>
                    </td>
                    <td style={{ padding: '8px' }}>{ex.seed}</td>
                    {invariants.map((invariant) => {
                      const ev = ex.evaluations.find((item) => item.invariant === invariant);
                      const outcome = heatmapOutcomes[ev?.outcome ?? 'missing'];
                      return (
                        <td key={invariant} className="heatmap-slot">
                          {ev ? (
                            <button
                              className="heatmap-cell"
                              data-outcome={ev.outcome}
                              aria-label={`${invariant}${ev.invariantName ? ' ' + ev.invariantName : ''}: ${outcome.label}`}
                              aria-pressed={
                                selection?.id === ex.id && selection.invariant === invariant
                              }
                              onClick={() => setSelection({ id: ex.id, invariant })}
                            >
                              {outcome.mark}
                            </button>
                          ) : (
                            <span className="heatmap-cell" data-outcome="missing">
                              <span className="matrix-text-alternative">Not recorded</span>
                              <span aria-hidden="true">{outcome.mark}</span>
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {selectedCell && (
        <Panel title={`Experiment Detail: ${selectedCell.id}`}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <p>
              <strong>Evaluation:</strong> {selectedEvaluation?.invariant} —{' '}
              {selectedEvaluation?.outcome}
            </p>
            <p>
              <strong>Evidence:</strong> {selectedEvaluation?.evidence ?? 'Not recorded'}
            </p>
            <p>
              <strong>Seed:</strong> {selectedCell.seed} · <strong>Revision:</strong>{' '}
              {selectedCell.revision}
            </p>
            <p>
              <strong>Class:</strong> {selectedCell.class} · <strong>Boundary:</strong>{' '}
              {selectedCell.boundary}
            </p>
            <p>
              <strong>Snapshot differences:</strong>{' '}
              {selectedCell.snapshotDifferences?.join('; ') || 'Not recorded'}
            </p>
            <div>
              <strong>Configuration:</strong>{' '}
              <code>{JSON.stringify(selectedCell.configuration)}</code>
            </div>
            <div>
              <strong>Expected:</strong> {selectedCell.expected}
            </div>
            <div>
              <strong>Observed:</strong> {selectedCell.observed}
            </div>
            {selectedCell.incidentId && (
              <a href={link('replay', selectedCell.incidentId)}>Open recording</a>
            )}
            <div>
              <strong>Observed Attempts:</strong> {selectedCell.attempts.length}
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {selectedCell.attempts.map((att, idx) => (
                <div
                  key={idx}
                  style={{
                    padding: '6px',
                    background: 'rgba(0,0,0,0.2)',
                    borderRadius: '4px',
                    fontSize: '0.9em',
                  }}
                >
                  Attempt {att.id || idx}: Status <strong>{att.status}</strong>, Observed:{' '}
                  {att.observed}
                </div>
              ))}
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}

const severityRank: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 };

function Severity({ value }: { value: string }) {
  const rank = severityRank[value.toLowerCase()] ?? 0;
  return (
    <span
      className="severity-chip"
      data-tone={rank >= 3 ? 'danger' : rank === 2 ? 'warning' : rank === 1 ? 'info' : 'neutral'}
    >
      {value}
    </span>
  );
}

function navigateEvidenceRows(event: KeyboardEvent<HTMLAnchorElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const step = event.key === 'j' ? 1 : event.key === 'k' ? -1 : 0;
  const anchor = event.currentTarget;
  const list = anchor.closest('.incident-table, .candidate-list');
  if (!step || !list) return;
  const rows = Array.from(list.querySelectorAll<HTMLAnchorElement>('a[data-evidence-row]'));
  const current = rows.indexOf(anchor);
  if (current < 0) return;
  event.preventDefault();
  rows[current + step]?.focus();
}

export function Incidents({
  incidents,
  link,
  selectedId,
  artifact,
  fullPage = false,
  events,
}: {
  incidents: Incident[];
  link: (view: string, id?: string) => string;
  selectedId: string | null;
  artifact: (id: string) => string | undefined;
  fullPage?: boolean;
  events: RunEvent[];
}) {
  const [query, setQuery] = useState(
    () => new URLSearchParams(window.location.search).get('q') ?? ''
  );
  const [severity, setSeverity] = useState(
    () => new URLSearchParams(window.location.search).get('severity') ?? ''
  );
  const [certainty, setCertainty] = useState(
    () => new URLSearchParams(window.location.search).get('certainty') ?? ''
  );
  const [feedback, setFeedback] = useState('');
  const evidenceStatus = (item: Incident) => (item.violationCount ? 'Confirmed' : 'Not confirmed');
  const filters = { q: query, severity, certainty };
  function withFilters(href: string, data = filters) {
    const url = new URL(href, window.location.href);
    for (const [key, value] of Object.entries(data)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    return url.search;
  }
  function updateFilter(key: keyof typeof filters, value: string) {
    const next = { ...filters, [key]: value };
    setQuery(next.q);
    setSeverity(next.severity);
    setCertainty(next.certainty);
    window.history.replaceState({}, '', withFilters(window.location.href, next));
  }
  function savedFilter(restore: boolean) {
    try {
      if (!restore) {
        const saved = new URLSearchParams();
        for (const [key, value] of Object.entries(filters)) {
          if (value) saved.set(key, value);
        }
        localStorage.setItem('afterlife-incident-filters', saved.toString());
        setFeedback('Incident filters saved.');
      } else {
        const previous = localStorage.getItem('afterlife-incident-filters');
        if (previous === null) {
          setFeedback('No incident filters saved.');
          return;
        }
        const saved = new URLSearchParams(previous);
        const next = {
          q: saved.get('q') ?? '',
          severity: saved.get('severity') ?? '',
          certainty: saved.get('certainty') ?? '',
        };
        setQuery(next.q);
        setSeverity(next.severity);
        setCertainty(next.certainty);
        window.history.replaceState({}, '', withFilters(window.location.href, next));
        setFeedback('Saved filters applied.');
      }
    } catch {
      setFeedback('Saved filters are unavailable.');
    }
  }
  const [sort, setSort] = useState<'title' | 'severity'>('title');
  const [descending, setDescending] = useState(false);
  const visible = incidents
    .filter(
      (item) =>
        (!severity || item.severity === severity) &&
        (!certainty || evidenceStatus(item) === certainty) &&
        `${item.title} ${item.invariant} ${item.fingerprint}`
          .toLowerCase()
          .includes(query.trim().toLowerCase())
    )
    .sort((a, b) => {
      const rank =
        (severityRank[a.severity.toLowerCase()] ?? 0) -
        (severityRank[b.severity.toLowerCase()] ?? 0);
      return (
        (descending ? -1 : 1) * ((sort === 'severity' ? rank : 0) || a[sort].localeCompare(b[sort]))
      );
    });
  const selected = selectedId ? incidents.find((item) => item.id === selectedId) : visible[0];
  function orderBy(field: 'title' | 'severity') {
    setDescending(sort === field ? !descending : field === 'severity');
    setSort(field);
  }
  return (
    <div className="stack incident-explorer">
      {fullPage ? (
        <a className="incident-back" href={withFilters(link('incidents', selected?.id))}>
          ← Back to incidents
        </a>
      ) : (
        <header className="page-head">
          <div>
            <div className="eyebrow">Investigation / persisted evidence</div>
            <h1>Incidents</h1>
            <p>Find recorded violations and trace them to the original execution.</p>
          </div>
        </header>
      )}
      {incidents.length === 0 ? (
        <Empty
          title="No Incidents Recorded"
          description="No incident evidence is available for this selection."
        />
      ) : (
        <div className={fullPage ? 'stack' : 'incident-workspace'}>
          {!fullPage && (
            <div className="stack">
              <div className="incident-filters">
                <label className="filter-field">
                  Find incident
                  <input
                    type="search"
                    placeholder="Search title, invariant, fingerprint"
                    value={query}
                    onChange={(event) => updateFilter('q', event.target.value)}
                  />
                </label>
                <label className="filter-field">
                  Severity
                  <select
                    value={severity}
                    onChange={(event) => updateFilter('severity', event.target.value)}
                  >
                    <option value="">All severities</option>
                    {[...new Set(incidents.map((item) => item.severity))]
                      .sort((left, right) => left.localeCompare(right))
                      .map((value) => (
                        <option key={value}>{value}</option>
                      ))}
                  </select>
                </label>
                <label className="filter-field">
                  Evidence status
                  <select
                    value={certainty}
                    onChange={(event) => updateFilter('certainty', event.target.value)}
                  >
                    <option value="">All evidence statuses</option>
                    <option>Confirmed</option>
                    <option>Not confirmed</option>
                  </select>
                </label>
                <button onClick={() => savedFilter(false)}>Save filters</button>
                <button onClick={() => savedFilter(true)}>Restore filters</button>
              </div>
              <div className="table-scroll incident-table">
                <table aria-label="Recorded incidents">
                  <thead>
                    <tr>
                      {(['title', 'severity'] as const).map((field) => (
                        <th
                          key={field}
                          scope="col"
                          aria-sort={
                            sort === field ? (descending ? 'descending' : 'ascending') : undefined
                          }
                        >
                          <button onClick={() => orderBy(field)}>
                            {field === 'title' ? 'Incident' : 'Severity'}
                            <span aria-hidden="true">
                              {sort === field ? (descending ? '↓' : '↑') : '↕'}
                            </span>
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((item) => (
                      <tr key={item.id} data-selected={item.id === selected?.id}>
                        <td>
                          <a
                            data-evidence-row
                            href={withFilters(link('incidents', item.id))}
                            onKeyDown={navigateEvidenceRows}
                            aria-current={item.id === selected?.id || undefined}
                          >
                            {item.title}
                          </a>
                        </td>
                        <td>
                          <Severity value={item.severity} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!visible.length && <p role="status">No incidents match these filters.</p>}
              {selectedId && !selected && (
                <p role="status">The requested incident was not recorded for this run.</p>
              )}
            </div>
          )}
          {fullPage && !selected && (
            <Empty title="Incident unavailable">
              <a href={link('incidents')}>Back to incident list</a>
            </Empty>
          )}
          {selected && (
            <article
              className={fullPage ? 'issue-detail' : 'incident-detail'}
              aria-labelledby="incident-title"
            >
              <div className="issue-main">
                <header className="incident-detail-header">
                  <div>
                    <code className="muted">{selected.id}</code>
                    {fullPage ? (
                      <h1 id="incident-title">{selected.title}</h1>
                    ) : (
                      <h2 id="incident-title">{selected.title}</h2>
                    )}
                  </div>
                  {!fullPage && <Severity value={selected.severity} />}
                </header>
                <p className="incident-lede">{selected.severityReason}</p>
                <div className="incident-findings">
                  <section>
                    <h3>Affected invariant</h3>
                    <p>{selected.invariant}</p>
                  </section>
                  <section>
                    <h3>Reproduction</h3>
                    <p>{selected.reproduction}</p>
                    {selected.experimentId &&
                      /^[a-z0-9_-]+$/i.test(selected.experimentId) &&
                      !new URLSearchParams(window.location.search).has('sample') && (
                        <button
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(
                                'npm run dev -- replay ' + selected.experimentId + ' --execute'
                              );
                              setFeedback('Reproduction command copied.');
                            } catch {
                              setFeedback('Clipboard unavailable.');
                            }
                          }}
                        >
                          Copy reproduction command
                        </button>
                      )}
                  </section>
                </div>
                {fullPage && <RecordedActivity events={events} link={link} incidentContext />}
              </div>
              <aside className="issue-properties" aria-label="Incident properties">
                {fullPage && <h2>Properties</h2>}
                <dl className="incident-meta">
                  <div>
                    <dt>Evidence status</dt>
                    <dd>{evidenceStatus(selected)}</dd>
                  </div>
                  {fullPage && (
                    <div>
                      <dt>Severity</dt>
                      <dd>
                        <Severity value={selected.severity} />
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>Fingerprint</dt>
                    <dd>
                      <code>{selected.fingerprint}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Original revision</dt>
                    <dd>
                      <code>{selected.originalRevision}</code>
                    </dd>
                  </div>
                  <div>
                    <dt>Candidate revision</dt>
                    <dd>
                      <code>{selected.candidateRevision ?? 'Not recorded'}</code>
                    </dd>
                  </div>
                </dl>
                <footer className="incident-detail-footer">
                  <div>
                    <h3>Evidence artifacts</h3>
                    {selected.evidence.length ? (
                      <ul>
                        {selected.evidence.map((id) => {
                          const url = artifact(id);
                          return (
                            <li key={id}>
                              {url ? (
                                <a href={url} download>
                                  {id}
                                </a>
                              ) : (
                                <code>{id} (unavailable)</code>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p>None recorded</p>
                    )}
                  </div>
                  <a className="button incident-replay" href={link('replay', selected.id)}>
                    <Icon name="play" size={14} />
                    Open recorded replay
                  </a>
                  {!fullPage && (
                    <a href={withFilters(link('incident', selected.id))}>Open full incident</a>
                  )}
                </footer>
              </aside>
            </article>
          )}
        </div>
      )}
      {feedback && <p role="status">{feedback}</p>}
    </div>
  );
}

export function RecordedActivity({
  events,
  link,
  incidentContext = false,
}: {
  events: RunEvent[];
  link: (view: string, id?: string) => string;
  incidentContext?: boolean;
}) {
  return (
    <section className="issue-activity">
      <h2>Recorded run activity</h2>
      {incidentContext && (
        <p className="muted">
          Recent events from this campaign, not all necessarily linked to this incident.
        </p>
      )}
      {events.length ? (
        <ol>
          {[...events]
            .sort((a, b) => a.sequence - b.sequence)
            .slice(-8)
            .map((event) => (
              <li key={event.id}>
                <code>#{event.sequence}</code>
                <a href={link('events', event.id)}>{event.title}</a>
                <time dateTime={event.timestamp}>
                  {new Date(event.timestamp).toISOString().slice(11, 19)} UTC
                </time>
              </li>
            ))}
        </ol>
      ) : (
        <p>No recorded events available.</p>
      )}
      {events.length > 0 && <a href={link('events')}>View all recorded events</a>}
    </section>
  );
}

export function Repairs({
  candidates,
  repairHistory,
  selectedId,
  link,
  artifact,
  readArtifact,
}: {
  candidates: Candidate[];
  repairHistory?: RepairHistory | null;
  selectedId: string | null;
  link: (view: string, id?: string, runId?: string) => string;
  artifact: (artifactId: string) => string | undefined;
  readArtifact: (artifactId: string) => Promise<string>;
}) {
  const selectedCandidate = selectedId
    ? candidates.find((item) => item.id === selectedId)
    : candidates[0];
  const selectedHistory = repairHistory?.workflows
    .flatMap((workflow) => workflow.candidates)
    .find((candidate) => candidate.candidateId === selectedCandidate?.id);
  const [diff, setDiff] = useState<{ id: string; content: string } | null>(null);
  const handleDiff = async (id: string) => {
    setDiff({ id, content: 'Loading recorded diff…' });
    try {
      const content = await readArtifact(id);
      setDiff((current) => (current?.id === id ? { id, content } : current));
    } catch {
      setDiff((current) =>
        current?.id === id
          ? { id, content: 'Diff unavailable. Check the artifact association and try again.' }
          : current
      );
    }
  };

  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <div className="eyebrow">Independent verification / human approval</div>
          <h1>Repairs &amp; Candidates</h1>
          <p>Review recorded repair evidence before accepting a candidate.</p>
        </div>
      </header>
      {candidates.length === 0 ? (
        <Empty title="No Candidates" description="No repair candidates generated." />
      ) : (
        <div className="split">
          <Panel title="Candidates">
            <div className="candidate-list">
              {candidates.map((cand) => (
                <a
                  key={cand.id}
                  data-evidence-row
                  href={link('repairs', cand.id)}
                  onKeyDown={navigateEvidenceRows}
                  aria-current={selectedCandidate?.id === cand.id || undefined}
                >
                  <div style={{ fontWeight: 'bold' }}>{cand.title}</div>
                  <div style={{ fontSize: '0.85em', opacity: 0.8 }}>{candidateVerdict(cand)}</div>
                  {cand.lifecycleState && (
                    <div style={{ fontSize: '0.8em', opacity: 0.75 }}>
                      Lifecycle: {cand.lifecycleState}
                    </div>
                  )}
                </a>
              ))}
            </div>
          </Panel>

          <Panel title="Candidate Detail & Verification Gate">
            {selectedCandidate ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div>
                  <strong>PHOENIX investigation:</strong> {selectedCandidate.investigation}
                </div>
                <div>
                  <strong>ARGUS decision reason:</strong> {selectedCandidate.reason}
                </div>
                <div className="row">
                  <Status value={candidateVerdict(selectedCandidate)} />
                  <Status
                    value={selectedCandidate.sonar}
                    label={`SonarQube: ${selectedCandidate.sonar}`}
                  />
                </div>
                {selectedCandidate.lifecycleState && (
                  <div>
                    <strong>Lifecycle state:</strong> {selectedCandidate.lifecycleState}
                  </div>
                )}
                {selectedHistory && (
                  <div>
                    <strong>Repair history:</strong>
                    <ul>
                      {selectedHistory.lifecycleTransitions.map((transition, index) => (
                        <li key={`${transition.occurredAt}-${index}`}>
                          {transition.from ?? '∅'} → {transition.to} · {transition.occurredAt}
                        </li>
                      ))}
                      {selectedHistory.checks.map((check) => (
                        <li key={`check-${check.name}`}>
                          {check.name}: {check.status}
                        </li>
                      ))}
                      {selectedHistory.blockingReasons.map((reason) => (
                        <li key={`reason-${reason}`}>Blocking: {reason}</li>
                      ))}
                      {selectedHistory.tirionOperations.map((operation, index) => (
                        <li key={`tirion-${operation.operationName}-${index}`}>
                          Tirion {operation.operationName}: {operation.status}
                          {operation.classification ? ` · ${operation.classification}` : ''}
                          {operation.durationMs === null ? '' : ` · ${operation.durationMs} ms`}
                        </li>
                      ))}
                      {selectedHistory.evidenceReturnedToTirion === 'none' ? (
                        <li>No evidence returned to Tirion.</li>
                      ) : (
                        selectedHistory.evidenceReturnedToTirion.map((section, index) => (
                          <li key={`evidence-${section.operationName}-${section.name}-${index}`}>
                            Tirion prompt section {section.name}: {section.digestSha256}
                          </li>
                        ))
                      )}
                      {selectedHistory.phoenixCitationReview && (
                        <li>
                          PHOENIX citation review: dropped source references{' '}
                          {selectedHistory.phoenixCitationReview.droppedSourceReferences
                            .map(({ index, code }) => `${index}:${code}`)
                            .join(', ') || 'none'}{' '}
                          and facts{' '}
                          {selectedHistory.phoenixCitationReview.droppedFacts
                            .map(({ index, code }) => `${index}:${code}`)
                            .join(', ') || 'none'}
                        </li>
                      )}
                    </ul>
                  </div>
                )}
                <div>
                  <strong>Revision:</strong> <code>{selectedCandidate.revision}</code>
                </div>
                <div>
                  <strong>Vortex:</strong> {selectedCandidate.vortex ?? 'Unavailable'}
                </div>
                <div>Human review required; no automatic merge.</div>
                <a
                  href={link(
                    'replay',
                    selectedCandidate.incidentId,
                    selectedCandidate.incidentRunId
                  )}
                >
                  Original failure recording
                </a>
                <div>
                  <strong>Mandatory Evidence Gate & Verification:</strong>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '4px',
                      marginTop: '4px',
                    }}
                  >
                    {selectedCandidate.verification.map((v, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          padding: '4px 8px',
                          background: 'rgba(0,0,0,0.2)',
                          borderRadius: '3px',
                          fontSize: '0.9em',
                        }}
                      >
                        <span>
                          {v.label} {v.mandatory && <span style={{ color: '#ef4444' }}>*</span>}
                        </span>
                        <Status value={v.status} />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="row">
                  {(
                    [
                      ['Reproduction', selectedCandidate.evidence],
                      ['Regression test', selectedCandidate.regression],
                      ['Review bundle', selectedCandidate.reviewBundle],
                      ['Patch', selectedCandidate.patch],
                    ] as const
                  ).map(
                    ([label, id]) =>
                      id &&
                      artifact(id) && (
                        <a key={label} href={artifact(id)} download>
                          {label}
                        </a>
                      )
                  )}
                  {selectedCandidate.diff && (
                    <button
                      onClick={() => {
                        if (selectedCandidate.diff) void handleDiff(selectedCandidate.diff);
                      }}
                    >
                      Inspect source diff
                    </button>
                  )}
                </div>
                {diff && diff.id === selectedCandidate.diff && (
                  <DiffReview key={diff.id} content={diff.content} />
                )}
              </div>
            ) : (
              <Empty
                title="Select a Candidate"
                description="Choose a candidate from the left panel to inspect verification and diffs."
              />
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}

function DiffReview({ content }: { content: string }) {
  const [layout, setLayout] = useState<'unified' | 'split'>('unified');
  const [copyStatus, setCopyStatus] = useState('');
  const lines = content.split('\n');
  const hasGitHeaders = lines.some((line) => line.startsWith('diff --git '));
  const files = lines.flatMap((line, index) => {
    const git = /^diff --git .+? (?:"b\/(.*)"|b\/(.+))$/.exec(line);
    if (git) return [{ index, name: git[1] ?? git[2] }];
    if (!hasGitHeaders && line.startsWith('+++ ') && lines[index - 1]?.startsWith('--- ')) {
      const next = line.slice(4).split('\t')[0];
      const path = next === '/dev/null' ? lines[index - 1].slice(4).split('\t')[0] : next;
      return [{ index, name: path.replace(/^[ab]\//, '') }];
    }
    return [];
  });
  let before = 0;
  let after = 0;
  const rows = lines.map((line) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (hunk) {
      before = Number(hunk[1]);
      after = Number(hunk[2]);
    }
    if (hunk || /^(diff|index|---|\+\+\+)|^\\/.test(line)) return { line, kind: 'metadata' };
    if (line.startsWith('+')) return { line, kind: 'addition', after: after++ };
    if (line.startsWith('-')) return { line, kind: 'removal', before: before++ };
    if (line.startsWith(' ')) return { line, kind: 'context', before: before++, after: after++ };
    return { line, kind: 'metadata' };
  });
  return (
    <section className="diff-review" aria-label="Recorded source diff">
      <div className="row">
        <strong>Recorded source diff</strong>
        <button aria-pressed={layout === 'unified'} onClick={() => setLayout('unified')}>
          Unified
        </button>
        <button aria-pressed={layout === 'split'} onClick={() => setLayout('split')}>
          Side by side
        </button>
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(content);
              setCopyStatus('Diff copied');
            } catch {
              setCopyStatus('Clipboard unavailable');
            }
          }}
        >
          Copy diff
        </button>
        <span role="status">{copyStatus}</span>
      </div>
      {files.length > 0 && (
        <nav aria-label="Changed files" className="changed-files">
          <strong>
            Changed files <span className="muted">· {files.length}</span>
          </strong>
          <ul>
            {files.map(({ index, name }) => (
              <li key={index}>
                <button
                  onClick={() => {
                    const row = document.getElementById(`source-diff-line-${index}`);
                    row?.focus({ preventScroll: true });
                    row?.scrollIntoView({ block: 'nearest' });
                  }}
                >
                  <code>{name}</code>
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div className="diff-scroll" role="region" aria-label="Diff lines">
        <table>
          <thead>
            <tr>
              {layout === 'split' ? (
                <>
                  <th>Original</th>
                  <th>Candidate</th>
                </>
              ) : (
                <>
                  <th>Old</th>
                  <th>New</th>
                  <th>Change</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ line, kind, before, after }, index) => (
              <tr key={index} id={`source-diff-line-${index}`} tabIndex={-1} data-kind={kind}>
                {layout === 'split' ? (
                  kind === 'metadata' ? (
                    <td colSpan={2}>
                      <code>{line}</code>
                    </td>
                  ) : (
                    <>
                      <td>
                        {before != null && (
                          <code>
                            {before} {line}
                          </code>
                        )}
                      </td>
                      <td>
                        {after != null && (
                          <code>
                            {after} {line}
                          </code>
                        )}
                      </td>
                    </>
                  )
                ) : (
                  <>
                    <td>{before}</td>
                    <td>{after}</td>
                    <td>
                      <code>{line}</code>
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function candidateVerdict(candidate: Candidate) {
  const mandatory = candidate.verification.filter((check) => check.mandatory);
  if (
    candidate.verdict === 'verified' &&
    (!mandatory.length ||
      !mandatory.every((check) => check.status === 'passed') ||
      candidate.sonar !== 'passed' ||
      !candidate.evidence ||
      !candidate.regression ||
      !candidate.diff)
  )
    return 'inconclusive';
  return candidate.verdict;
}
