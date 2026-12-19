import { useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Status, Panel, Empty, Metric, Icon } from '../ui';
import type {
  Project,
  Run,
  RunEvent,
  Experiment,
  Incident,
  Candidate,
  Receipt,
} from '../api/contract';

function EventList({ events }: { events: RunEvent[] }) {
  const scroll = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: events.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 52,
    overscan: 5,
    getItemKey: (index) => events[events.length - 1 - index].id,
  });
  return (
    <div
      className="event-scroll"
      ref={scroll}
      role="region"
      aria-label="Recorded events"
      tabIndex={0}
    >
      <ol style={{ height: virtual.getTotalSize(), position: 'relative' }}>
        {virtual.getVirtualItems().map(({ index, key, start }) => {
          const ev = events[events.length - 1 - index];
          return (
            <li
              key={key}
              data-index={index}
              aria-posinset={index + 1}
              aria-setsize={events.length}
              ref={virtual.measureElement}
              style={{ position: 'absolute', insetInline: 0, top: start }}
            >
              <time dateTime={ev.timestamp}>{new Date(ev.timestamp).toLocaleTimeString()}</time>
              <div>
                <strong>
                  #{ev.sequence} · {ev.title}
                </strong>
                {ev.detail && <p>{ev.detail}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function Overview({
  run,
  project,
  events,
  experiments,
  incidents,
  receipts,
  link,
}: {
  run: Run | null;
  project: Project | null;
  events: RunEvent[];
  experiments: Experiment[];
  incidents: Incident[];
  receipts: Receipt[];
  link: (view: string, id?: string) => string;
}) {
  const [selectedComponentId, setSelectedComponentId] = useState<string | null>(null);

  if (!project) {
    return (
      <div className="workflow">
        <Empty
          title="No Project Loaded"
          description="Provide project and run data to view operations overview."
        />
      </div>
    );
  }

  const agents = run?.agents || [];
  const defaultAgents = [
    { id: 'ATLAS', name: 'Map' },
    { id: 'CHAOS', name: 'Experiment' },
    { id: 'PHOENIX', name: 'Repair' },
    { id: 'ARGUS', name: 'Verify' },
  ] as const;

  const displayAgents = defaultAgents.map((def) => {
    const found = agents.find((a) => a.id === def.id);
    return { ...def, record: found };
  });

  const metrics = run?.metrics || {
    experimentsCompleted: null,
    experimentsDeclared: null,
    confirmedFailures: null,
    verifiedRepairs: null,
    unresolvedDecisions: null,
    boundariesReached: null,
    boundariesDeclared: null,
  };

  const integrations = run?.integrations || {
    omega: 'unavailable',
    tirion: 'unavailable',
    vortex: 'unavailable',
    sonar: 'unknown',
  };

  const latestExperiment = experiments[experiments.length - 1];
  const latestIncident = incidents[incidents.length - 1];

  return (
    <div className="stack">
      <div
        className="toolbar"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '16px',
        }}
      >
        <h2>{project.name} Operations Overview</h2>
        <div style={{ display: 'flex', gap: '8px' }}>
          <Status value={run?.status ?? 'offline'} label={run?.status || 'No Run'} />
        </div>
      </div>

      <details className="overview-evidence">
        <summary>Coverage and verification totals</summary>
        <div className="metrics">
          <Metric
            label="Experiments"
            value={`${metrics.experimentsCompleted ?? '—'} / ${metrics.experimentsDeclared ?? '—'}`}
            detail="Unique cases completed"
          />
          <Metric
            label="Failures"
            value={metrics.confirmedFailures ?? '—'}
            detail="Confirmed behavior"
          />
          <Metric
            label="Repairs"
            value={metrics.verifiedRepairs ?? '—'}
            detail="Independently verified"
          />
          <Metric
            label="Decisions"
            value={metrics.unresolvedDecisions ?? '—'}
            detail="Awaiting review"
          />
          <Metric
            label="Boundaries"
            value={`${metrics.boundariesReached ?? '—'} / ${metrics.boundariesDeclared ?? '—'}`}
            detail="Declared coverage"
          />
        </div>
      </details>

      <div className="stack">
        <Panel title="Agent workflow" label="01 / ORCHESTRATION">
          <div className="workflow">
            {displayAgents.map((agent) => (
              <div className="agent" key={agent.id}>
                <div className="eyebrow">{agent.name}</div>
                <strong>{agent.id}</strong>
                <Status value={agent.record?.status ?? 'unavailable'} />
                <p>{agent.record?.task ?? 'No invocation recorded'}</p>
                {agent.record?.completed != null && (
                  <small>{agent.record.completed} tasks completed</small>
                )}
                {agent.record?.action && <small>{agent.record.action}</small>}
                {agent.record?.handoff && <small>Handoff: {agent.record.handoff}</small>}
                {agent.record?.waitingReason && (
                  <small>Waiting: {agent.record.waitingReason}</small>
                )}
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Integration Status">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            {Object.entries(integrations).map(([name, active]) => (
              <div
                key={name}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px',
                  background: 'rgba(255,255,255,0.03)',
                  borderRadius: '4px',
                }}
              >
                <span style={{ textTransform: 'capitalize' }}>{name}</span>
                <Status value={active} />
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="topology" style={{ marginBottom: '20px' }}>
        <Panel title="Project Topology & Components">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
            {project.components.map((comp) => (
              <button
                key={comp.id}
                onClick={() => setSelectedComponentId(comp.id)}
                style={{
                  padding: '6px 12px',
                  background:
                    selectedComponentId === comp.id
                      ? 'var(--accent, #3b82f6)'
                      : 'rgba(255,255,255,0.05)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  color: 'inherit',
                }}
              >
                {comp.name} ({comp.kind})
              </button>
            ))}
          </div>
          {selectedComponentId && (
            <div
              style={{
                padding: '8px',
                background: 'rgba(0,0,0,0.2)',
                borderRadius: '4px',
                fontSize: '0.9em',
              }}
            >
              <strong>Active Component Evidence:</strong> Component {selectedComponentId} selected.
              Edges connected:{' '}
              {
                project.edges.filter(
                  (e) => e.from === selectedComponentId || e.to === selectedComponentId
                ).length
              }
              .
            </div>
          )}
        </Panel>
      </div>

      <div className="split">
        <Panel title="Current Experiment & Latest Incident">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <strong>Latest Experiment:</strong>{' '}
              {latestExperiment
                ? `${latestExperiment.class} (${latestExperiment.id})`
                : 'None declared'}
            </div>
            <div>
              <strong>Latest Incident:</strong>{' '}
              {latestIncident ? (
                <a
                  href={link('incidents', latestIncident.id)}
                  style={{ color: 'inherit', textDecoration: 'underline' }}
                >
                  {latestIncident.title} [{latestIncident.severity}]
                </a>
              ) : (
                'None recorded'
              )}
            </div>
          </div>
        </Panel>

        <Panel title="Recovery History">
          {receipts.length === 0 ? (
            <Empty
              title="No Recovery Receipts"
              description="No recovery attempts or receipts recorded yet."
            />
          ) : (
            <div
              className="evidence-table"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                maxHeight: '150px',
                overflowY: 'auto',
              }}
            >
              {receipts.map((r) => (
                <div
                  key={r.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: '0.9em',
                    padding: '4px 8px',
                    background: 'rgba(255,255,255,0.02)',
                    borderRadius: '3px',
                  }}
                >
                  <span>Run: {r.runId}</span>
                  <span style={{ opacity: 0.7 }}>Checkpoint: {r.checkpoint || 'N/A'}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Recorded Events">
        {events.length === 0 ? (
          <Empty title="No Events" description="Run has produced no events." />
        ) : (
          <EventList events={events} />
        )}
      </Panel>
    </div>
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
  const invariants = [
    ...new Set(filtered.flatMap((ex) => ex.evaluations.map((ev) => ev.invariant))),
  ].sort();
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
          style={{
            padding: '4px 8px',
            background: 'rgba(0,0,0,0.2)',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '4px',
            color: 'inherit',
          }}
        />
        <input
          type="text"
          placeholder="Filter invariant..."
          aria-label="Invariant"
          value={filterInvariant}
          onChange={(e) => setFilterInvariant(e.target.value)}
          style={{
            padding: '4px 8px',
            background: 'rgba(0,0,0,0.2)',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '4px',
            color: 'inherit',
          }}
        />
        <input
          type="text"
          placeholder="Filter outcome..."
          aria-label="Outcome"
          value={filterOutcome}
          onChange={(e) => setFilterOutcome(e.target.value)}
          style={{
            padding: '4px 8px',
            background: 'rgba(0,0,0,0.2)',
            border: '1px solid rgba(255,255,255,0.1)',
            borderRadius: '4px',
            color: 'inherit',
          }}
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
              {[...new Set(options)].sort().map((item) => (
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
        <div className="table-scroll" role="region" aria-label="Experiment results" tabIndex={0}>
          <table className="experiment-matrix">
            <thead>
              <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                <th style={{ padding: '8px' }}>ID</th>
                <th style={{ padding: '8px' }}>Class</th>
                <th style={{ padding: '8px' }}>Boundary</th>
                <th style={{ padding: '8px' }}>Revision</th>
                <th style={{ padding: '8px' }}>Seed</th>
                {invariants.map((invariant) => (
                  <th scope="col" key={invariant} style={{ padding: '8px' }}>
                    {invariant}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((ex) => (
                <tr
                  key={ex.id}
                  style={{
                    borderBottom: '1px solid rgba(255,255,255,0.05)',
                    cursor: 'pointer',
                    background:
                      selectedCell?.id === ex.id ? 'rgba(59, 130, 246, 0.1)' : 'transparent',
                  }}
                >
                  <td style={{ padding: '8px' }}>{ex.id}</td>
                  <td style={{ padding: '8px' }}>{ex.class}</td>
                  <td style={{ padding: '8px' }}>{ex.boundary}</td>
                  <td style={{ padding: '8px' }}>{ex.revision}</td>
                  <td style={{ padding: '8px' }}>{ex.seed}</td>
                  {invariants.map((invariant) => {
                    const ev = ex.evaluations.find((item) => item.invariant === invariant);
                    return (
                      <td key={invariant} style={{ padding: '8px' }}>
                        {ev ? (
                          <button
                            aria-label={invariant + ': ' + ev.outcome}
                            aria-pressed={
                              selection?.id === ex.id && selection.invariant === invariant
                            }
                            onClick={() => setSelection({ id: ex.id, invariant })}
                            style={{
                              display: 'inline-block',
                              marginRight: '4px',
                              padding: '2px 6px',
                              background: 'rgba(255,255,255,0.05)',
                              borderRadius: '3px',
                              fontSize: '0.85em',
                            }}
                          >
                            <Status value={ev.outcome} />
                          </button>
                        ) : (
                          'Not recorded'
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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

export function Incidents({
  incidents,
  link,
  selectedId,
  artifact,
  fullPage = false,
}: {
  incidents: Incident[];
  link: (view: string, id?: string) => string;
  selectedId: string | null;
  artifact: (id: string) => string | undefined;
  fullPage?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState('');
  const [sort, setSort] = useState<'title' | 'severity'>('title');
  const [descending, setDescending] = useState(false);
  const visible = incidents
    .filter(
      (item) =>
        (!severity || item.severity === severity) &&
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
      <header className="page-head">
        <div>
          <div className="eyebrow">Investigation / persisted evidence</div>
          <h1>Incident Explorer</h1>
          <p>Find recorded violations and trace them to the original execution.</p>
        </div>
      </header>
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
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <label className="filter-field">
                  Severity
                  <select value={severity} onChange={(event) => setSeverity(event.target.value)}>
                    <option value="">All severities</option>
                    {[...new Set(incidents.map((item) => item.severity))].sort().map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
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
                            href={link('incidents', item.id)}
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
            <article className="incident-detail" aria-labelledby="incident-title">
              <header className="incident-detail-header">
                <div>
                  <p className="eyebrow">Incident record</p>
                  <h2 id="incident-title">{selected.title}</h2>
                  <small className="muted">{selected.id}</small>
                </div>
                <Severity value={selected.severity} />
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
                </section>
              </div>
              <dl className="incident-meta">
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
                <a href={link(fullPage ? 'incidents' : 'incident', selected.id)}>
                  {fullPage ? 'Back to incident list' : 'Open full incident'}
                </a>
              </footer>
            </article>
          )}
        </div>
      )}
    </div>
  );
}

export function Repairs({
  candidates,
  selectedId,
  link,
  artifact,
  readArtifact,
}: {
  candidates: Candidate[];
  selectedId: string | null;
  link: (view: string, id?: string) => string;
  artifact: (artifactId: string) => string | undefined;
  readArtifact: (artifactId: string) => Promise<string>;
}) {
  const selectedCandidate = selectedId
    ? candidates.find((item) => item.id === selectedId)
    : candidates[0];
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
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {candidates.map((cand) => (
                <a
                  key={cand.id}
                  href={link('repairs', cand.id)}
                  aria-current={selectedCandidate?.id === cand.id || undefined}
                  style={{
                    padding: '8px',
                    background:
                      selectedCandidate?.id === cand.id
                        ? 'rgba(59, 130, 246, 0.2)'
                        : 'rgba(255,255,255,0.03)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: '4px',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontWeight: 'bold' }}>{cand.title}</div>
                  <div style={{ fontSize: '0.85em', opacity: 0.8 }}>{candidateVerdict(cand)}</div>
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
                <div>
                  <strong>Revision:</strong> <code>{selectedCandidate.revision}</code>
                </div>
                <div>
                  <strong>Vortex:</strong> {selectedCandidate.vortex ?? 'Unavailable'}
                </div>
                <div>Human review required; no automatic merge.</div>
                <a href={link('replay', selectedCandidate.incidentId)}>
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
                  <DiffReview content={diff.content} />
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
      <div className="diff-scroll" role="region" tabIndex={0} aria-label="Diff lines">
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
              <tr key={index} data-kind={kind}>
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
