import { useState } from 'react';
import { Status, Panel, Empty, Metric } from '../ui';
import type {
  Project,
  Run,
  RunEvent,
  Experiment,
  Incident,
  Candidate,
  Receipt,
} from '../api/contract';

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

      <div
        className="metrics"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '12px',
          marginBottom: '20px',
        }}
      >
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

      <Panel title="Recent Events">
        {events.length === 0 ? (
          <Empty title="No Events" description="Run has produced no events." />
        ) : (
          <div
            className="evidence-table"
            style={{
              maxHeight: '200px',
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
            }}
          >
            {events
              .slice(-15)
              .reverse()
              .map((ev) => (
                <div
                  key={ev.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '4px 8px',
                    background: 'rgba(255,255,255,0.01)',
                    borderRadius: '3px',
                    fontSize: '0.9em',
                  }}
                >
                  <div>
                    <span style={{ opacity: 0.6, marginRight: '8px' }}>[{ev.sequence}]</span>
                    <strong>{ev.title}</strong>
                    {ev.detail && (
                      <span style={{ opacity: 0.8, marginLeft: '8px' }}>- {ev.detail}</span>
                    )}
                  </div>
                  <span style={{ opacity: 0.5, fontSize: '0.8em' }}>
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
          </div>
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
  const [selectedCell, setSelectedCell] = useState<Experiment | null>(null);

  const filtered = experiments.filter((ex) => {
    if (filterClass && ex.class !== filterClass) return false;
    if (filterInvariant && !ex.evaluations.some((ev) => ev.invariant.includes(filterInvariant)))
      return false;
    if (filterOutcome && !ex.evaluations.some((ev) => ev.outcome === filterOutcome)) return false;
    return true;
  });

  return (
    <div className="stack">
      <h2>Experiments Matrix</h2>
      <div
        className="toolbar"
        style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}
      >
        <input
          type="text"
          placeholder="Filter class..."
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
      </div>

      {filtered.length === 0 ? (
        <Empty
          title="No Experiments Found"
          description="No experiments match the selected filters."
        />
      ) : (
        <div className="evidence-table" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid rgba(255,255,255,0.1)' }}>
                <th style={{ padding: '8px' }}>ID</th>
                <th style={{ padding: '8px' }}>Class</th>
                <th style={{ padding: '8px' }}>Boundary</th>
                <th style={{ padding: '8px' }}>Revision</th>
                <th style={{ padding: '8px' }}>Seed</th>
                <th style={{ padding: '8px' }}>Evaluations</th>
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
                  <td style={{ padding: '8px' }}>
                    {ex.evaluations.map((ev, i) => (
                      <button
                        key={i}
                        onClick={() => setSelectedCell(ex)}
                        style={{
                          display: 'inline-block',
                          marginRight: '4px',
                          padding: '2px 6px',
                          background: 'rgba(255,255,255,0.05)',
                          borderRadius: '3px',
                          fontSize: '0.85em',
                        }}
                      >
                        {ev.invariant}: {ev.outcome}
                      </button>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedCell && (
        <Panel title={`Experiment Detail: ${selectedCell.id}`}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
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

export function Incidents({
  incidents,
  link,
}: {
  incidents: Incident[];
  link: (view: string, id?: string) => string;
}) {
  return (
    <div className="stack">
      <h2>Incidents & Replays</h2>
      {incidents.length === 0 ? (
        <Empty
          title="No Incidents Recorded"
          description="No incident evidence is available for this selection."
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {incidents.map((inc) => (
            <Panel key={inc.id} title={`${inc.title} [Severity: ${inc.severity}]`}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div>
                  <strong>Reason:</strong> {inc.severityReason}
                </div>
                <div>
                  <strong>Fingerprint:</strong> <code>{inc.fingerprint}</code>
                </div>
                <div>
                  <strong>Invariant:</strong> {inc.invariant}
                </div>
                <div>
                  <strong>Reproduction:</strong> {inc.reproduction}
                </div>
                <div>
                  <strong>Evidence IDs:</strong> {inc.evidence.join(', ')}
                </div>
                <div style={{ marginTop: '8px' }}>
                  <a
                    href={link('replay', inc.id)}
                    style={{
                      padding: '6px 12px',
                      background: 'var(--accent, #3b82f6)',
                      color: '#fff',
                      borderRadius: '4px',
                      textDecoration: 'none',
                      display: 'inline-block',
                    }}
                  >
                    Open recorded replay
                  </a>
                </div>
              </div>
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}

export function Repairs({
  candidates,
  link,
  artifact,
  readArtifact,
}: {
  candidates: Candidate[];
  link: (view: string, id?: string) => string;
  artifact: (artifactId: string) => string | undefined;
  readArtifact: (artifactId: string) => Promise<string>;
}) {
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(null);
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
      <h2>Repairs & Candidates</h2>
      {candidates.length === 0 ? (
        <Empty title="No Candidates" description="No repair candidates generated." />
      ) : (
        <div className="split">
          <Panel title="Candidates">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {candidates.map((cand) => (
                <button
                  key={cand.id}
                  onClick={() => setSelectedCandidate(cand)}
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
                </button>
              ))}
            </div>
          </Panel>

          <Panel title="Candidate Detail & Verification Gate">
            {selectedCandidate ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div>
                  <strong>Investigation:</strong> {selectedCandidate.investigation}
                </div>
                <div>
                  <strong>Reason:</strong> {selectedCandidate.reason}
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
                  <div>
                    <strong>Safe Plaintext Diff:</strong>
                    <pre
                      style={{
                        background: '#000',
                        padding: '8px',
                        borderRadius: '4px',
                        overflowX: 'auto',
                        fontSize: '0.85em',
                        marginTop: '4px',
                      }}
                    >
                      {diff.content}
                    </pre>
                  </div>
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
