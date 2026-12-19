import { Background, Controls, ReactFlow } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { Run } from '../api/contract';
import { Panel, Status } from '../ui';

const roles = [
  ['ATLAS', 'Map'],
  ['CHAOS', 'Experiment'],
  ['PHOENIX', 'Repair'],
  ['ARGUS', 'Verify'],
] as const;
const edges = roles.slice(1).map(([id], i) => ({ id, source: roles[i][0], target: id }));

export default function AgentTopology({
  run,
  artifact,
}: {
  run: Run | null;
  artifact: (id: string) => string | undefined;
}) {
  const entries = roles.map(([id, role]) => ({
    id,
    role,
    record: run?.agents.find((agent) => agent.id === id),
  }));
  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <div className="eyebrow">Control plane / architecture</div>
          <h1>Agent Topology</h1>
          <p>Configured role dependencies. Links do not represent observed handoffs.</p>
        </div>
      </header>
      <Panel title="Workflow map">
        <div className="topology-canvas">
          <ReactFlow
            className="dark"
            nodes={entries.map(({ id, role }, i) => ({
              id,
              position: { x: (i % 2) * 200, y: i * 67 },
              data: { label: `${id} · ${role}` },
            }))}
            edges={edges}
            fitView
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            zoomOnScroll={false}
          >
            <Background />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </Panel>
      <Panel title="Persisted agent observations">
        <ol className="agent-facts">
          {entries.map(({ id, role, record }) => {
            const url = record?.evidence ? artifact(record.evidence) : undefined;
            return (
              <li key={id}>
                <h3>
                  {id} · {role}
                </h3>
                {record ? (
                  <>
                    <Status value={record.status} />
                    <p>Task: {record.task ?? 'Not recorded'}</p>
                    <p>Completed: {record.completed ?? 'Not measured'}</p>
                    <p>Last action: {record.action ?? 'Not recorded'}</p>
                    <p>Handoff: {record.handoff ?? 'Not recorded'}</p>
                    <p>Waiting reason: {record.waitingReason ?? 'Not recorded'}</p>
                    {url && <a href={url}>Open {id} evidence</a>}
                  </>
                ) : (
                  <p>No invocation recorded</p>
                )}
              </li>
            );
          })}
        </ol>
      </Panel>
    </div>
  );
}
