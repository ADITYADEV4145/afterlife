import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { Run } from '../api/contract';
import { AgentMark } from '../brand';
import { Panel, Status } from '../ui';

const roles = [
  ['ATLAS', 'Map', 'logo'],
  ['CHAOS', 'Experiment', 'bolt'],
  ['PHOENIX', 'Repair', 'git'],
  ['ARGUS', 'Verify', 'shield'],
] as const;
type AgentNode = Node<{ role: (typeof roles)[number]; record?: Run['agents'][number] }, 'agent'>;
const edges = roles.slice(1).map(([id], i) => ({
  id,
  source: roles[i][0],
  target: id,
  type: 'smoothstep',
  style: { stroke: '#566780', strokeWidth: 2, strokeDasharray: '4 4' },
  markerEnd: { type: MarkerType.ArrowClosed, color: '#8399b8', width: 16, height: 16 },
}));

function ObservationTime({ value }: { value?: string }) {
  return value ? (
    <time dateTime={value} title={value}>
      {new Date(value).toISOString().slice(11, 19)} UTC
    </time>
  ) : (
    <>Time not recorded</>
  );
}

function AgentCard({
  data: {
    role: [id, role],
    record,
  },
}: NodeProps<AgentNode>) {
  return (
    <div className="agent-node" data-role={id}>
      {id !== 'ATLAS' && (
        <Handle
          type="target"
          position={
            id === 'CHAOS' ? Position.Left : id === 'PHOENIX' ? Position.Top : Position.Right
          }
          isConnectable={false}
        />
      )}
      <div className="agent-node-title">
        <AgentMark id={id} size={34} />
        <div>
          <strong>{id}</strong>
          <span>{role}</span>
        </div>
      </div>
      <Status value={record?.status ?? 'unavailable'} label={record?.status ?? 'No invocation'} />
      <div className="agent-node-time">
        <ObservationTime value={record?.observedAt} />
      </div>
      {id !== 'ARGUS' && (
        <Handle
          type="source"
          position={
            id === 'ATLAS' ? Position.Right : id === 'CHAOS' ? Position.Bottom : Position.Left
          }
          isConnectable={false}
        />
      )}
    </div>
  );
}

const nodeTypes = { agent: AgentCard };

export default function AgentTopology({
  run,
  artifact,
}: {
  run: Run | null;
  artifact: (id: string) => string | undefined;
}) {
  const entries = roles.map((definition) => {
    const [id, role] = definition;
    return {
      id,
      role,
      definition,
      record: run?.agents.find((agent) => agent.id === id),
    };
  });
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
            nodeTypes={nodeTypes}
            nodes={entries.map(({ id, definition, record }, i): AgentNode => ({
              id,
              type: 'agent',
              position: { x: (i === 1 || i === 2 ? 1 : 0) * 205, y: i >= 2 ? 139 : 0 },
              data: { role: definition, record },
              ariaLabel: `${id}, ${definition[1]}: ${record?.status ?? 'no invocation recorded'}`,
            }))}
            edges={edges}
            fitView
            fitViewOptions={{ padding: 0.14, maxZoom: 1 }}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            zoomOnScroll={false}
          >
            <Background gap={20} color="#293039" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      </Panel>
      <Panel title="Persisted agent observations">
        <ol className="agent-facts">
          {entries.map(({ id, role, record }) => {
            const url = record?.evidence ? artifact(record.evidence) : undefined;
            return (
              <li key={id} data-role={id}>
                <h3>
                  {id} · {role}
                </h3>
                {record ? (
                  <>
                    <Status value={record.status} />
                    <p>
                      Last observed: <ObservationTime value={record.observedAt} />
                    </p>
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
