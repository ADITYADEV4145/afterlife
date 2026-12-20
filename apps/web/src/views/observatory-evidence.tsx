import { useEffect, useState } from 'react';
import { api, ApiError } from '../api/client';
import {
  repairHistorySchema,
  type RepairHistory as History,
  type BusinessState,
} from '../api/contract';
import { sample } from '../sample';
import { PersistedUniverses } from './persisted-universes';

function useEvidence<T>(
  id: string,
  isSample: boolean,
  load: (id: string, signal: AbortSignal) => Promise<T>,
  example: T
) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  useEffect(() => {
    if (isSample) return;
    const controller = new AbortController();
    void load(id, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ data });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({
            error:
              error instanceof ApiError && [404, 503].includes(error.status)
                ? 'Endpoint unavailable for this run.'
                : 'Could not load compatible evidence for this run.',
          });
      }
    );
    return () => controller.abort();
  }, [id, isSample, load]);
  return isSample ? { data: example } : state;
}

const sampleHistory = repairHistorySchema.parse({
  runId: sample.run.id,
  workflows: [
    {
      taskId: 'sample-task',
      runId: sample.run.id,
      origin: 'unknown',
      candidates: [
        {
          candidateId: sample.candidates[0].id,
          origin: 'unknown',
          startedAt: null,
          lifecycleTransitions: [
            { from: null, to: 'PROPOSED', occurredAt: sample.events[0].timestamp, reasonCodes: [] },
            {
              from: 'PROPOSED',
              to: 'NEEDS_HUMAN_REVIEW',
              occurredAt: sample.events.at(-1)?.timestamp,
              reasonCodes: ['SAMPLE_ONLY'],
            },
          ],
          checks: [{ name: 'Independent verification', status: 'Not recorded' }],
          blockingReasons: ['Illustrative record; not independently verified.'],
          phoenixCitationReview: null,
          tirionOperations: [],
          evidenceReturnedToTirion: 'none',
        },
      ],
    },
  ],
});
type Attempt = History['workflows'][number]['candidates'][number];

function AttemptEvidence({ attempt }: { attempt: Attempt }) {
  return (
    <article className="stack">
      <h3>
        <code>{attempt.candidateId}</code> · {attempt.origin.toUpperCase()}
      </h3>
      <ol>
        {attempt.lifecycleTransitions.map((step) => (
          <li key={step.to + step.occurredAt}>
            {step.from ?? 'Start'} → {step.to} · <time>{step.occurredAt}</time>{' '}
            {step.reasonCodes.join(', ')}
          </li>
        ))}
      </ol>
      <h4>Verification checklist</h4>
      {attempt.checks.length ? (
        <ul>
          {attempt.checks.map(({ name, status }) => (
            <li key={name}>
              {name}: {status}
            </li>
          ))}
        </ul>
      ) : (
        <p>Not recorded</p>
      )}
      <h4>Blocking reasons</h4>
      <p>{attempt.blockingReasons.join(' · ') || 'None recorded'}</p>
      <details>
        <summary>PHOENIX citation review</summary>
        {attempt.phoenixCitationReview ? (
          <pre>{JSON.stringify(attempt.phoenixCitationReview, null, 2)}</pre>
        ) : (
          <p>Not recorded</p>
        )}
      </details>
      <details>
        <summary>Tirion operations and prompt section digests</summary>
        {attempt.tirionOperations.length ? (
          <pre>{JSON.stringify(attempt.tirionOperations, null, 2)}</pre>
        ) : (
          <p>No Tirion operations recorded</p>
        )}
        {attempt.evidenceReturnedToTirion !== 'none' && (
          <pre>{JSON.stringify(attempt.evidenceReturnedToTirion, null, 2)}</pre>
        )}
      </details>
    </article>
  );
}

export function RepairHistory({
  history,
  isSample,
}: {
  history: History | null;
  isSample: boolean;
}) {
  const data = isSample ? sampleHistory : history;
  const attempts = data?.workflows.flatMap(({ candidates }) => candidates);
  const [selected, setSelected] = useState('');
  const [comparison, setComparison] = useState('');
  const first = attempts?.find((item) => item.candidateId === selected) ?? attempts?.[0];
  const second = attempts?.find((item) => item.candidateId === comparison);
  return (
    <section className="panel observatory-panel stack" aria-label="Repair history">
      <h2>Repair history {isSample && <small>· SAMPLE</small>}</h2>
      {!attempts ? (
        <p role="status">
          No repair history available yet. Sonar status, if recorded, is in the candidate evidence
          below.
        </p>
      ) : !first ? (
        <p>No repair attempts recorded.</p>
      ) : (
        <>
          {attempts.length > 1 && (
            <div className="row">
              <label>
                Attempt{' '}
                <select
                  value={first.candidateId}
                  onChange={(event) => setSelected(event.target.value)}
                >
                  {attempts.map(({ candidateId }) => (
                    <option key={candidateId}>{candidateId}</option>
                  ))}
                </select>
              </label>
              <label>
                Compare attempt{' '}
                <select value={comparison} onChange={(event) => setComparison(event.target.value)}>
                  <option value="">Select another attempt</option>
                  {attempts
                    .filter(({ candidateId }) => candidateId !== first.candidateId)
                    .map(({ candidateId }) => (
                      <option key={candidateId}>{candidateId}</option>
                    ))}
                </select>
              </label>
            </div>
          )}
          <div className="universe-columns">
            <AttemptEvidence attempt={first} />
            {second && second !== first && <AttemptEvidence attempt={second} />}
          </div>
        </>
      )}
    </section>
  );
}

const stageNames = [
  'Authorize payment',
  'Interruption boundary',
  'Recovery boundary',
  'Final observation',
];
const sampleUniverses = {
  runId: sample.run.id,
  universes: [
    {
      kind: 'interrupted',
      ...sample.replay[0].original,
      frames: sample.replay[0].original.frames.map((frame, index) => ({
        ...frame,
        stage: stageNames[index],
      })),
    },
    {
      kind: 'repaired',
      revision: 'sample-candidate',
      outcome: 'Illustrative comparison only',
      frames: sample.replay[0].original.frames.map((frame, index) =>
        index === 3
          ? {
              ...frame,
              id: 'sample-order-restored',
              stage: stageNames[index],
              kind: 'order_recorded',
              title: 'Order present after recovery',
              detail: 'Illustrative business state only.',
              state: { orderCount: 1 },
            }
          : { ...frame, stage: stageNames[index] }
      ),
    },
  ],
} as const;
const labels = {
  normal: '● Original',
  interrupted: '◆ Interrupted',
  interrupted_retry: '↻ Interrupted + retry',
  repaired: '▲ Repaired',
  held_out: '□ Held out',
};
const dimensions: [keyof BusinessState, string][] = [
  ['paymentLedger', 'Payments'],
  ['orderCount', 'Orders'],
  ['confirmationCount', 'Notifications'],
  ['inventory', 'Inventory'],
  ['applicationState', 'Application state'],
];

function alignUniverses(data: typeof sampleUniverses) {
  const stages = [
    ...new Set(data.universes.flatMap(({ frames }) => frames.map(({ stage }) => stage))),
  ];
  const columns = data.universes.map((variant) => {
    let state: Partial<BusinessState> = {};
    const byStage = new Map<string, (typeof variant.frames)[number][]>();
    for (const frame of variant.frames) {
      const bucket = byStage.get(frame.stage);
      if (bucket) bucket.push(frame);
      else byStage.set(frame.stage, [frame]);
    }
    return {
      ...variant,
      rows: stages.map((stage) => {
        const frames = byStage.get(stage) ?? [];
        for (const frame of frames) state = { ...state, ...frame.state };
        return { frames, state };
      }),
    };
  });
  const divergence = stages.findIndex((_, index) =>
    dimensions.some(([field]) => {
      const values = columns
        .filter(({ rows }) => rows[index].frames.some((frame) => frame.state?.[field] != null))
        .map(({ rows }) => JSON.stringify(rows[index].state[field]));
      return new Set(values).size > 1;
    })
  );
  return { stages, columns, divergence };
}

export function ParallelUniverses({ id, isSample }: { id: string; isSample: boolean }) {
  const { data, error } = useEvidence(id, isSample, api.universes, undefined);
  if (isSample) return <SampleUniverses />;
  return (
    <section className="panel observatory-panel stack" aria-label="Parallel Universes">
      <h2>Parallel Universes</h2>
      {error ? (
        <p role="status">{error} Individual recorded replays remain separate.</p>
      ) : !data ? (
        <p role="status">Loading universe evidence…</p>
      ) : (
        <PersistedUniverses data={data} />
      )}
    </section>
  );
}

function SampleUniverses() {
  const [position, setPosition] = useState(0);
  const [through, setThrough] = useState<number | null>(null);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState<number | null>(null);
  useEffect(() => {
    if (through === null || position >= through) return;
    const timer = window.setTimeout(() => setPosition(position + 1), 900);
    return () => window.clearTimeout(timer);
  }, [position, through]);
  const { stages, columns, divergence } = alignUniverses(sampleUniverses);
  const last = stages.length - 1;
  const matching = (kinds: string[]) =>
    stages.findIndex((_, index) =>
      columns.some(({ rows }) => rows[index].frames.some(({ kind }) => kinds.includes(kind)))
    );
  function go(next: number) {
    setThrough(null);
    setPosition(next);
  }
  const jump = (label: string, index: number) => (
    <button disabled={index < 0} onClick={() => go(index)}>
      {label}
    </button>
  );
  return (
    <section className="panel observatory-panel stack" aria-label="Parallel Universes">
      <h2>
        Parallel Universes <small>· SAMPLE</small>
      </h2>
      {last < 0 ? (
        <p>No comparison stages recorded.</p>
      ) : (
        <>
          <label>
            Playback stage: {stages[position]}{' '}
            <input
              type="range"
              min={0}
              max={last}
              value={position}
              onChange={(event) => go(Number(event.target.value))}
            />
          </label>
          <div className="row">
            {through !== null && position < through ? (
              <button onClick={() => setThrough(null)}>Pause</button>
            ) : (
              <button
                disabled={last === 0}
                onClick={() => {
                  if (position === last) setPosition(0);
                  setThrough(last);
                }}
              >
                Play
              </button>
            )}
            {jump('Previous event', position - 1)}
            {jump('Next event', position < last ? position + 1 : -1)}
            {jump(
              'Jump to interruption',
              matching(['application_interrupted', 'fixture_process_interrupted'])
            )}
            {jump('First divergence', divergence)}
            {jump(
              'Jump to recovery',
              matching(['application_recovered', 'worker.recovery_receipt'])
            )}
            {jump('Compare final states', last)}
          </div>
          <div className="row">
            <label>
              Segment start{' '}
              <select value={start} onChange={(event) => setStart(Number(event.target.value))}>
                {stages.map((stage, index) => (
                  <option key={stage} value={index}>
                    {stage}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Segment end{' '}
              <select value={end ?? last} onChange={(event) => setEnd(Number(event.target.value))}>
                {stages.map((stage, index) => (
                  <option key={stage} value={index}>
                    {stage}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={start >= (end ?? last)}
              onClick={() => {
                setPosition(start);
                setThrough(end ?? last);
              }}
            >
              Replay segment
            </button>
          </div>
          {position === divergence && (
            <p>
              <strong>First observed divergence:</strong> recorded business states differ at this
              stage.
            </p>
          )}
          <div className="universe-columns">
            {columns.map(({ kind, outcome, rows, revision }) => (
              <article className="stack" key={kind}>
                <h3>{labels[kind]}</h3>
                <p>
                  {outcome} · <code>{revision}</code>
                </p>
                <dl>
                  {dimensions.map(([field, label]) => (
                    <div key={field}>
                      <dt>{label}</dt>
                      <dd>
                        {rows[position].state[field] == null
                          ? 'Not recorded'
                          : JSON.stringify(rows[position].state[field])}
                      </dd>
                    </div>
                  ))}
                </dl>
                {rows[position].frames.length ? (
                  rows[position].frames.map((frame) => (
                    <details key={frame.id}>
                      <summary>{frame.title}</summary>
                      <pre>{JSON.stringify(frame, null, 2)}</pre>
                    </details>
                  ))
                ) : (
                  <p>No event recorded for this stage.</p>
                )}
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
