import type { Run, RunAgentId, Supervisor } from '../api/contract';
import { AgentMark } from '../brand';
import { Status } from '../ui';

const agents: [RunAgentId, string][] = [
  ['ATLAS', 'Workflow analysis'],
  ['CHAOS', 'Interruption testing'],
  ['PHOENIX', 'Repair coordination'],
  ['ARGUS', 'Independent verification'],
  ['LOKI', 'Verification quality'],
  ['SUPERVISOR', 'Recovery observation'],
];

export function Agents({
  run,
  supervisor,
  selectedId,
  link,
}: {
  run?: Run;
  supervisor: Supervisor | null;
  selectedId: string | null;
  link: (view: string, id?: string) => string;
}) {
  const current = run?.agents.find((record) => record.id === selectedId);
  const selected = agents.find(([id]) => id === selectedId);
  const observer = selectedId === 'SUPERVISOR' ? supervisor : null;
  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1>Agents</h1>
          <p>Operational state reported by the selected campaign.</p>
        </div>
        <a className="button" href={link('topology')}>
          Open topology
        </a>
      </header>
      <div className="agent-workspace">
        <div>
          <p className="agent-table-hint muted" id="agent-table-hint">
            Scroll sideways for more columns →
          </p>
          <div
            className="table-scroll campaign-list agent-table"
            role="region"
            aria-label="Agent status table"
            aria-describedby="agent-table-hint"
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Current operation</th>
                  <th>State</th>
                  <th>Heartbeat</th>
                  <th>Completed</th>
                  <th>Failed</th>
                  <th>Recoveries</th>
                </tr>
              </thead>
              <tbody>
                {agents.map(([id, role]) => {
                  const record = run?.agents.find((entry) => entry.id === id);
                  const worker = id === 'SUPERVISOR' ? supervisor : null;
                  return (
                    <tr key={id} data-selected={selectedId === id}>
                      <td>
                        <a className="agent-name" href={link('agents', id)}>
                          <AgentMark id={id} />
                          <span>
                            {id}
                            <small>{role}</small>
                          </span>
                        </a>
                      </td>
                      <td>{record?.task ?? worker?.operation ?? 'Not reported'}</td>
                      <td>
                        <Status
                          value={record?.status ?? worker?.status ?? 'unknown'}
                          label={record?.status ?? worker?.status ?? 'Not reported'}
                        />
                      </td>
                      <td>{record?.heartbeatAt ?? 'Not reported'}</td>
                      <td>{record?.completed ?? 'Not reported'}</td>
                      <td>{record?.failed ?? 'Not reported'}</td>
                      <td>{record?.recoveries ?? 'Not reported'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        {selected && (
          <aside className="event-inspector panel">
            <div className="row">
              <h2>{selected[0]}</h2>
              <a href={link('agents')}>Close inspector</a>
            </div>
            <p>{selected[1]}</p>
            <dl>
              <dt>Current task</dt>
              <dd>{current?.task ?? observer?.operation ?? 'Not reported'}</dd>
              <dt>Last action</dt>
              <dd>{current?.action ?? 'Not reported'}</dd>
              <dt>Last checkpoint</dt>
              <dd>{current?.checkpoint ?? observer?.checkpoint ?? 'Not reported'}</dd>
              <dt>Handoff</dt>
              <dd>{current?.handoff ?? 'Not reported'}</dd>
              <dt>Last observed</dt>
              <dd>{current?.observedAt ?? 'Not reported'}</dd>
            </dl>
            <a href={link('events')}>Open event log</a>
          </aside>
        )}
      </div>
    </div>
  );
}
