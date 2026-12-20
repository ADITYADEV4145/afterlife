import { useEffect, useMemo, useState } from 'react';
import type { Incident, Replay, UniverseComparisonResponse } from '../api/contract';
import {
  changedFields,
  findAlignedFrame,
  normalizeAndDedupFrames,
  reconstructState,
} from '../replay';
import { Empty, Icon, Panel, Status } from '../ui';

export interface ReplayViewProps {
  incident: Incident;
  replay: Replay;
  universes?: UniverseComparisonResponse | null;
  eventId?: string;
  onEvent?: (id: string) => void;
  artifact?: (id: string) => string | undefined;
  newRunHref: string;
}

type Side = 'original' | 'candidate';
const jumps = [
  ['First violation', /violation|violated/i],
  ['Interruption', /interrupt|crash/i],
  ['Recovery', /recover|restart/i],
  ['Verification', /verif/i],
] as const;

export function ReplayView({
  incident,
  replay,
  universes,
  eventId,
  onEvent,
  artifact,
  newRunHref,
}: ReplayViewProps) {
  const timelines = useMemo(() => {
    try {
      return {
        original: normalizeAndDedupFrames(replay.original.frames),
        candidate: normalizeAndDedupFrames(replay.candidate?.frames ?? []),
        invalid: false,
      };
    } catch {
      return { original: [], candidate: [], invalid: true };
    }
  }, [replay]);
  const [side, setSide] = useState<Side>(() =>
    timelines.candidate.some((item) => item.id === eventId) ? 'candidate' : 'original'
  );
  const [positions, setPositions] = useState<Partial<Record<Side, string>>>({});
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [copied, setCopied] = useState('');
  const [compare, setCompare] = useState(false);
  const frames = timelines[side];
  const found = frames.findIndex((item) => item.id === (positions[side] ?? eventId));
  const currentIndex = Math.max(0, found);
  const current = frames[currentIndex];
  const choose = (index: number) => {
    const next = frames[Math.max(0, Math.min(index, frames.length - 1))];
    if (!next) return;
    setPositions((previous) => ({ ...previous, [side]: next.id }));
    onEvent?.(next.id);
  };
  useEffect(() => {
    if (!playing) return;
    const next = frames[currentIndex + 1];
    if (!next) return;
    const timeout = window.setTimeout(() => {
      setPositions((previous) => ({ ...previous, [side]: next.id }));
      onEvent?.(next.id);
      if (currentIndex + 1 === frames.length - 1) setPlaying(false);
    }, 1000 / speed);
    return () => window.clearTimeout(timeout);
  }, [playing, speed, currentIndex, frames, side, onEvent]);
  const state = current ? reconstructState(frames, current.id) : null;
  const opposite: Side = side === 'original' ? 'candidate' : 'original';
  const aligned = current ? findAlignedFrame(current, timelines[opposite]) : undefined;
  const comparison = aligned ? reconstructState(timelines[opposite], aligned.id) : null;
  const difference = state && comparison ? changedFields(state, comparison) : [];
  const sequentialChange =
    currentIndex > 0 && state
      ? changedFields(reconstructState(frames, frames[currentIndex - 1]?.id), state)
      : [];
  const firstViolation = frames.find((item) => jumps[0][1].test(item.kind));
  const comparisonRows = universes?.comparison.rows ?? [];
  const universeColumns = [
    ...(['normal', 'interrupted', 'interrupted_retry', 'repaired'] as const).flatMap((universe) => {
      const row = comparisonRows.find((entry) => entry.universe === universe);
      return row === undefined ? [] : [{ label: universe, row }];
    }),
    ...comparisonRows
      .filter((row) => row.universe === 'held_out')
      .map((row) => ({ label: `held_out · ${row.boundaryId}`, row })),
  ];
  async function copyLink() {
    if (!current) return;
    const url = new URL(window.location.href);
    url.searchParams.set('event', current.id);
    try {
      await navigator.clipboard.writeText(url.href);
      setCopied('Link copied');
    } catch {
      setCopied('Copy the URL from your address bar after selecting this event.');
    }
  }
  return (
    <div className="replay-grid stack">
      <header className="page-head">
        <div>
          <p className="eyebrow">Incident time travel / {incident.fingerprint}</p>
          <h1>{incident.title}</h1>
          <p className="muted">{incident.severityReason}</p>
        </div>
        <div className="row">
          <Status value="warning" label="RECORDED REPLAY" />
          <a className="button" href={newRunHref}>
            New live experiment
          </a>
        </div>
      </header>
      {universes && (
        <Panel title="Parallel universes" label="FIXTURE_TEST">
          <div className="table-scroll" role="region" aria-label="Parallel universe comparison">
            <table className="experiment-matrix">
              <thead>
                <tr>
                  <th scope="col">Measure</th>
                  {universeColumns.map((column) => (
                    <th scope="col" key={column.label}>
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Status</th>
                  {universeColumns.map(({ label, row }) => (
                    <td key={label}>
                      <Status
                        value={row.status}
                        label={
                          row.status === 'not_run'
                            ? `${row.status}: ${row.reason ?? 'not available'}`
                            : row.status
                        }
                      />
                    </td>
                  ))}
                </tr>
                {(
                  [
                    ['Successful payments', 'successfulPayments'],
                    ['Committed orders', 'committedOrders'],
                    ['Inventory change', 'inventoryChange'],
                    ['Committed units', 'committedUnits'],
                    ['Confirmations', 'confirmations'],
                  ] as const
                ).map(([label, measurement]) => (
                  <tr key={measurement}>
                    <th scope="row">{label} (observed / reference)</th>
                    {universeColumns.map(({ label: columnLabel, row }) => (
                      <td key={columnLabel}>
                        {row.observed.measurements[measurement] ?? '—'} /{' '}
                        {row.expected.measurements[measurement] ?? '—'}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <th scope="row">Persisted request states</th>
                  {universeColumns.map(({ label, row }) => (
                    <td key={label}>
                      <span>
                        {row.observed.persistedRequestStates
                          .map(({ intentId, status }) => `${intentId}: ${status}`)
                          .join(', ') || '—'}
                      </span>
                      <p className="muted">
                        Reference:{' '}
                        {row.expected.persistedRequestStates
                          .map(({ intentId, status }) => `${intentId}: ${status}`)
                          .join(', ') || '—'}
                      </p>
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Business equivalent to normal</th>
                  {universeColumns.map(({ label, row }) => (
                    <td key={label}>
                      <Status
                        value={
                          row.businessEquivalent === null
                            ? 'not_run'
                            : row.businessEquivalent
                              ? 'passed'
                              : 'violated'
                        }
                        label={
                          row.businessEquivalent === null
                            ? 'not measured'
                            : String(row.businessEquivalent)
                        }
                      />
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Invariant outcomes</th>
                  {universeColumns.map(({ label, row }) => (
                    <td key={label}>
                      <div className="row">
                        {Object.entries(row.observed.invariantResults).map(([id, outcome]) => (
                          <Status key={id} value={outcome} label={`${id} ${outcome}`} />
                        ))}
                        {Object.keys(row.observed.invariantResults).length === 0 && '—'}
                      </div>
                      <p className="muted">
                        Reference:{' '}
                        {Object.entries(row.expected.invariantResults)
                          .map(([id, outcome]) => `${id} ${outcome}`)
                          .join(', ') || '—'}
                      </p>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      <Panel title="Recording" label={incident.severity.toUpperCase()}>
        <p>
          <strong>{incident.invariant}</strong> · {incident.reproduction}
        </p>
        <p className="muted">
          {replay.configuration} · {replay.reason}
        </p>
        <div className="row">
          <button
            aria-pressed={side === 'original'}
            onClick={() => {
              setPlaying(false);
              setSide('original');
            }}
          >
            Original · {replay.original.revision} · {replay.original.outcome}
          </button>
          {replay.candidate ? (
            <button
              aria-pressed={side === 'candidate'}
              onClick={() => {
                setPlaying(false);
                setSide('candidate');
              }}
            >
              Candidate · {replay.candidate.revision} · {replay.candidate.outcome}
            </button>
          ) : (
            <Status value="unavailable" label="Candidate not evaluated" />
          )}
        </div>
      </Panel>
      {!current ? (
        <Empty title="Recording unavailable">
          {timelines.invalid
            ? 'The recording has contradictory event identities.'
            : 'No persisted events for this revision.'}
        </Empty>
      ) : (
        <>
          <Panel title="Timeline" label={`EVENT ${currentIndex + 1} / ${frames.length}`}>
            <div className="controls">
              <button
                type="button"
                onClick={() => {
                  setPlaying(false);
                  choose(0);
                }}
              >
                Reset
              </button>
              <button
                type="button"
                aria-label="Previous event"
                disabled={!currentIndex}
                onClick={() => choose(currentIndex - 1)}
              >
                ←
              </button>
              <button
                type="button"
                disabled={!playing && currentIndex === frames.length - 1}
                onClick={() => setPlaying(!playing)}
              >
                {playing ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                aria-label="Next event"
                disabled={currentIndex === frames.length - 1}
                onClick={() => choose(currentIndex + 1)}
              >
                →
              </button>
              <label>
                Speed{' '}
                <select value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
                  {[0.5, 1, 2, 4].map((item) => (
                    <option key={item} value={item}>
                      {item}×
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={() => void copyLink()}>
                <Icon name="link" /> Copy event link
              </button>
              {copied && <span role="status">{copied}</span>}
            </div>
            <label className="stack mono">
              Timeline scrubber
              <input
                type="range"
                min={0}
                max={frames.length - 1}
                value={currentIndex}
                onChange={(event) => {
                  setPlaying(false);
                  choose(event.target.valueAsNumber);
                }}
              />
            </label>
            <div className="row">
              {jumps.map(([label, matcher]) => {
                const index = frames.findIndex((item) => matcher.test(item.kind));
                return (
                  <button
                    key={label}
                    disabled={index < 0}
                    onClick={() => {
                      setPlaying(false);
                      choose(index);
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            {firstViolation && (
              <p className="replay-divergence">
                <Status value="violated" label="First observed divergence" />
                <span>
                  <code>#{firstViolation.sequence}</code> · {firstViolation.title}
                </span>
              </p>
            )}
          </Panel>
          <div className="split">
            <Panel title={current.title} label={current.timestamp} className="stack">
              <p>{current.detail ?? 'No additional description was recorded.'}</p>
              {!!current.boundary && <p className="mono">Boundary: {current.boundary}</p>}
              <div className="business-state">
                {state &&
                  Object.entries(state).map(([key, value]) => (
                    <div className="state-cell" key={key}>
                      <small>{stateLabel(key)}</small>
                      <strong>
                        {value === null ? (
                          'Not measured'
                        ) : typeof value === 'object' ? (
                          <pre>{JSON.stringify(value, null, 2)}</pre>
                        ) : (
                          String(value)
                        )}
                      </strong>
                    </div>
                  ))}
              </div>
            </Panel>
            <Panel title="State difference" label="EVIDENCE">
              <button aria-pressed={compare} onClick={() => setCompare(!compare)}>
                {compare ? 'Hide aligned state' : 'Show aligned state'}
              </button>
              {compare && (
                <div className="business-state">
                  {comparison ? (
                    Object.entries(comparison).map(([key, value]) => (
                      <div className="state-cell" key={key}>
                        <small>{stateLabel(key)}</small>
                        <strong>
                          {value == null ? (
                            'Not measured'
                          ) : typeof value === 'object' ? (
                            <pre>{JSON.stringify(value, null, 2)}</pre>
                          ) : (
                            String(value)
                          )}
                        </strong>
                      </div>
                    ))
                  ) : (
                    <p>No aligned recording for this event.</p>
                  )}
                </div>
              )}
              <p>
                Changed from previous event:{' '}
                {sequentialChange.length
                  ? sequentialChange.map(stateLabel).join(', ')
                  : 'None observed.'}
              </p>
              <p>
                {aligned
                  ? `Compared with ${opposite} event #${aligned.sequence}: ${difference.length ? difference.map(stateLabel).join(', ') : 'No observed field differences.'}`
                  : 'No matching operation or boundary was recorded on the other revision.'}
              </p>
              <ul>
                {incident.evidence.map((id) => {
                  const href = artifact?.(id);
                  return (
                    <li key={id}>
                      {href ? (
                        <a href={href} download>
                          {id}
                        </a>
                      ) : (
                        id
                      )}
                    </li>
                  );
                })}
              </ul>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

function stateLabel(key: string) {
  return (
    (
      {
        paymentLedger: 'Payment ledger',
        orderCount: 'Orders',
        inventory: 'Inventory',
        confirmationCount: 'Confirmations',
        applicationState: 'Application',
      } as Record<string, string>
    )[key] ?? key
  );
}
