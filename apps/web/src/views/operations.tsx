import React, { useState } from 'react';
import { Icon, Status, Panel, Empty, Metric } from '../ui';
import { Project, Run, RunEvent, Experiment, Incident, Replay, Candidate, Supervisor, Receipt, Report } from '../api/contract';

interface ViewLinkProps {
  link: (view: string, id?: string) => string;
}

export function Overview({
  run,
  project,
  events,
  experiments,
  incidents,
  receipts,
  link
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
        <Empty title="No Project Loaded" description="Provide project and run data to view operations overview." />
      </div>
    );
  }

  const agents = run?.agents || [];
  const defaultAgents = [
    { id: 'supervisor', name: 'Supervisor', status: 'offline', task: 'No invocation recorded' },
    { id: 'planner', name: 'Planner', status: 'offline', task: 'No invocation recorded' },
    { id: 'executor', name: 'Executor', status: 'offline', task: 'No invocation recorded' },
    { id: 'verifier', name: 'Verifier', status: 'offline', task: 'No invocation recorded' }
  ];

  const displayAgents = defaultAgents.map(def => {
    const found = agents.find(a => a.id.toLowerCase().includes(def.id) || a.id === def.id);
    return found ? { ...def, ...found } : def;
  });

  const metrics = run?.metrics || {
    experimentsCompleted: 0,
    experimentsDeclared: 0,
    confirmedFailures: 0,
    verifiedRepairs: 0,
    unresolvedDecisions: 0,
    boundariesReached: 0,
    boundariesDeclared: 0
  };

  const integrations = run?.integrations || { omega: false, tirion: false, vortex: false, sonar: false };

  const latestExperiment = experiments[experiments.length - 1];
  const latestIncident = incidents[incidents.length - 1];

  return (
    <div className="workflow">
      <div className="toolbar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <h2>{project.name} Operations Overview</h2>
        <div style={{ display: 'flex', gap: '8px' }}>
          <Status value={run?.status === 'running' ? 'active' : run ? 'healthy' : 'offline'} label={run?.status || 'No Run'} />
        </div>
      </div>

      <div className="metrics" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '12px', marginBottom: '20px' }}>
        <Metric label="Experiments" value={`${metrics.experimentsCompleted} / ${metrics.experimentsDeclared}`} />
        <Metric label="Failures" value={metrics.confirmedFailures} />
        <Metric label="Repairs" value={metrics.verifiedRepairs} />
        <Metric label="Decisions" value={metrics.unresolvedDecisions} />
        <Metric label="Boundaries" value={`${metrics.boundariesReached} / ${metrics.boundariesDeclared}`} />
      </div>

      <div className="split" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '20px' }}>
        <Panel title="Active Agents">
          <div className="agent" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {displayAgents.map(agent => (
              <div key={agent.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px', background: 'rgba(255,255,255,0.03)', borderRadius: '4px' }}>
                <div>
                  <strong>{agent.id}</strong>: <span style={{ opacity: 0.8 }}>{agent.task || 'No invocation recorded'}</span>
                </div>
                <Status value={agent.status as any || 'offline'} label={agent.status || 'offline'} />
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Integration Status">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            {Object.entries(integrations).map(([name, active]) => (
              <div key={name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px', background: 'rgba(255,255,255,0.03)', borderRadius: '4px' }}>
                <span style={{ textTransform: 'capitalize' }}>{name}</span>
                <Status value={active ? 'healthy' : 'offline'} label={active ? 'Connected' : 'Offline'} />
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="topology" style={{ marginBottom: '20px' }}>
        <Panel title="Project Topology & Components">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
            {project.components.map(comp => (
              <button
                key={comp.id}
                onClick={() => setSelectedComponentId(comp.id)}
                style={{
                  padding: '6px 12px',
                  background: selectedComponentId === comp.id ? 'var(--accent, #3b82f6)' : 'rgba(255,255,255,0.05)',
                  border: '1px solid rgba(255,255,255,0.1)',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  color: 'inherit'
                }}
              >
                {comp.name} ({comp.kind})
              </button>
            ))}
          </div>
          {selectedComponentId && (
            <div style={{ padding: '8px', background: 'rgba(0,0,0,0.2)', borderRadius: '4px', fontSize: '0.9em' }}>
              <strong>Active Component Evidence:</strong> Component {selectedComponentId} selected. Edges connected: {project.edges.filter(e => e.from === selectedComponentId || e.to === selectedComponentId).length}.
            </div>
          )}
        </Panel>
      </div>

      <div className="split" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', marginBottom: '20px' }}>
        <Panel title="Current Experiment & Latest Incident">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div>
              <strong>Latest Experiment:</strong> {latestExperiment ? `${latestExperiment.class} (${latestExperiment.id})` : 'None declared'}
            </div>
            <div>
              <strong>Latest Incident:</strong> {latestIncident ? (
                <a href={link('incidents', latestIncident.id)} style={{ color: 'inherit', textDecoration: 'underline' }}>
                  {latestIncident.title} [{latestIncident.severity}]
                </a>
              ) : 'None recorded'}
            </div>
          </div>
        </Panel>

        <Panel title="Recovery History">
          {receipts.length === 0 ? (
            <Empty title="No Recovery Receipts" description="No recovery attempts or receipts recorded yet." />
          ) : (
            <div className="evidence-table" style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '150px', overflowY: 'auto' }}>
              {receipts.map(r => (
                <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9em', padding: '4px 8px', background: 'rgba(255,255,255,0.02)', borderRadius: '3px' }}>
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
          <div className="evidence-table" style={{ maxHeight: '200px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {events.slice(-15).reverse().map(ev => (
              <div key={ev.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 8px', background: 'rgba(255,255,255,0.01)', borderRadius: '3px', fontSize: '0.9em' }}>
                <div>
                  <span style={{ opacity: 0.6, marginRight: '8px' }}>[{ev.sequence}]</span>
                  <strong>{ev.title}</strong>
                  {ev.details && <span style={{ opacity: 0.8, marginLeft: '8px' }}>- {ev.details}</span>}
                </div>
                <span style={{ opacity: 0.5, fontSize: '0.8em' }}>{new Date(ev.timestamp).toLocaleTimeString()}</span>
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
  link
}: {
  experiments: Experiment[];
  link: (view: string, id?: string) => string;
}) {
  const [filterClass, setFilterClass] = useState<string>('');
  const [filterInvariant, setFilterInvariant] = useState<string>('');
  const [filterOutcome, setFilterOutcome] = useState<string>('');
  const [selectedCell, setSelectedCell] = useState<any | null>(null);

  const filtered = experiments.filter(ex => {
    if (filterClass && ex.class !== filterClass) return false;
    if (filterInvariant && !ex.evaluations.some(ev => ev.invariant.includes(filterInvariant))) return false;
    if (filterOutcome && !ex.evaluations.some(ev => ev.outcome === filterOutcome)) return false;
    return true;
  });

  return (
    <div className="workflow">
      <h2>Experiments Matrix</h2>
      <div className="toolbar" style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
        <input
          type="text"
          placeholder="Filter class..."
          value={filterClass}
          onChange={e => setFilterClass(e.target.value)}
          style={{ padding: '4px 8px', background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '4px', color: 'inherit' }}
        />
        <input
          type="text"
          placeholder="Filter invariant..."
          value={filterInvariant}
          onChange={e => setFilterInvariant(e.target.value)}
          style={{ padding: '4px 8px', background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '4px', color: 'inherit' }}
        />
        <input
          type="text"
          placeholder="Filter outcome..."
          value={filterOutcome}
          onChange={e => setFilterOutcome(e.target.value)}
          style={{ padding: '4px 8px', background: 'rgba(0,0,0,0.2)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '4px', color: 'inherit' }}
        />
      </div>

      {filtered.length === 0 ? (
        <Empty title="No Experiments Found" description="No experiments match the selected filters." />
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
              {filtered.map(ex => (
                <tr
                  key={ex.id}
                  onClick={() => setSelectedCell(ex)}
                  style={{ borderBottom: '1px solid rgba(255,255,255,0.05)', cursor: 'pointer', background: selectedCell?.id === ex.id ? 'rgba(59, 130, 246, 0.1)' : 'transparent' }}
                >
                  <td style={{ padding: '8px' }}>{ex.id}</td>
                  <td style={{ padding: '8px' }}>{ex.class}</td>
                  <td style={{ padding: '8px' }}>{ex.boundary}</td>
                  <td style={{ padding: '8px' }}>{ex.revision}</td>
                  <td style={{ padding: '8px' }}>{ex.seed}</td>
                  <td style={{ padding: '8px' }}>
                    {ex.evaluations.map((ev, i) => (
                      <span key={i} style={{ display: 'inline-block', marginRight: '4px', padding: '2px 6px', background: 'rgba(255,255,255,0.05)', borderRadius: '3px', fontSize: '0.85em' }}>
                        {ev.invariant}: {ev.outcome}
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedCell && (
        <Panel title={`Experiment Detail: ${selectedCell.id}`} style={{ marginTop: '16px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div><strong>Configuration:</strong> <code>{JSON.stringify(selectedCell.configuration)}</code></div>
            <div><strong>Expected:</strong> {selectedCell.expected}</div>
            <div><strong>Observed Attempts:</strong> {selectedCell.attempts.length}</div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {selectedCell.attempts.map((att: any, idx: number) => (
                <div key={idx} style={{ padding: '6px', background: 'rgba(0,0,0,0.2)', borderRadius: '4px', fontSize: '0.9em' }}>
                  Attempt {att.id || idx}: Status <strong>{att.status}</strong>, Observed: {att.observed}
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
  link
}: {
  incidents: Incident[];
  link: (view: string, id?: string) => string;
}) {
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(null);

  return (
    <div className="workflow">
      <h2>Incidents & Replays</h2>
      {incidents.length === 0 ? (
        <Empty title="No Incidents Recorded" description="System operating without registered incidents." />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {incidents.map(inc => (
            <Panel key={inc.id} title={`${inc.title} [Severity: ${inc.severity}]`}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div><strong>Reason:</strong> {inc.severityReason}</div>
                <div><strong>Fingerprint:</strong> <code>{inc.fingerprint}</code></div>
                <div><strong>Invariant:</strong> {inc.invariant}</div>
                <div><strong>Reproduction:</strong> {inc.reproduction}</div>
                <div><strong>Evidence IDs:</strong> {inc.evidence.join(', ')}</div>
                <div style={{ marginTop: '8px' }}>
                  <a
                    href={link('repairs', inc.id)}
                    style={{ padding: '6px 12px', background: 'var(--accent, #3b82f6)', color: '#fff', borderRadius: '4px', textDecoration: 'none', display: 'inline-block' }}
                  >
                    View Repairs & Replay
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
  readArtifact
}: {
  candidates: Candidate[];
  link: (view: string, id?: string) => string;
  artifact: (artifactId: string) => string | undefined;
  readArtifact: (artifactId: string) => Promise<string>;
}) {
  const [selectedCandidate, setSelectedCandidate] = useState<Candidate | null>(null);
  const [artifactContent, setArtifactContent] = useState<string | null>(null);

  const handleSelect = async (cand: Candidate) => {
    setSelectedCandidate(cand);
    if (cand.patch) {
      const content = await readArtifact(cand.patch);
      setArtifactContent(content);
    } else {
      setArtifactContent(null);
    }
  };

  return (
    <div className="workflow">
      <h2>Repairs & Candidates</h2>
      {candidates.length === 0 ? (
        <Empty title="No Candidates" description="No repair candidates generated." />
      ) : (
        <div className="split" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
          <Panel title="Candidates">
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {candidates.map(cand => (
                <div
                  key={cand.id}
                  onClick={() => handleSelect(cand)}
                  style={{
                    padding: '8px',
                    background: selectedCandidate?.id === cand.id ? 'rgba(59, 130, 246, 0.2)' : 'rgba(255,255,255,0.03)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    borderRadius: '4px',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ fontWeight: 'bold' }}>{cand.title}</div>
                  <div style={{ fontSize: '0.85em', opacity: 0.8 }}>Verdict: {cand.verdict}</div>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="Candidate Detail & Verification Gate">
            {selectedCandidate ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div><strong>Investigation:</strong> {selectedCandidate.investigation}</div>
                <div><strong>Reason:</strong> {selectedCandidate.reason}</div>
                <div>
                  <strong>Mandatory Evidence Gate & Verification:</strong>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>
                    {selectedCandidate.verification.map((v, idx) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 8px', background: 'rgba(0,0,0,0.2)', borderRadius: '3px', fontSize: '0.9em' }}>
                        <span>{v.label} {v.mandatory && <span style={{ color: '#ef4444' }}>*</span>}</span>
                        <Status value={v.status as any} label={v.status} />
                      </div>
                    ))}
                  </div>
                </div>

                {artifactContent && (
                  <div>
                    <strong>Safe Plaintext Diff:</strong>
                    <pre style={{ background: '#000', padding: '8px', borderRadius: '4px', overflowX: 'auto', fontSize: '0.85em', marginTop: '4px' }}>
                      {artifactContent}
                    </pre>
                  </div>
                )}
              </div>
            ) : (
              <Empty title="Select a Candidate" description="Choose a candidate from the left panel to inspect verification and diffs." />
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
