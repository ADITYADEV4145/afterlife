import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { observatory } from '../api/observatory';
import type {
  UniverseComparisonResponse,
  UniverseReplayBundle,
  UniverseObservation,
} from '../api/contract';

const descriptions = {
  normal: '● Original',
  interrupted: '◆ Interrupted',
  interrupted_retry: '↻ Interrupted + retry',
  repaired: '▲ Repaired',
  held_out: '□ Held out',
};
const metrics = {
  successfulPayments: 'Successful payments',
  committedOrders: 'Committed orders',
  inventoryChange: 'Inventory change',
  committedUnits: 'Committed units',
  confirmations: 'Confirmations',
} satisfies Record<keyof UniverseObservation['measurements'], string>;
const finalStage = '[final]';

function operationStages(events: UniverseReplayBundle['events'], boundary: string | null) {
  const repeats = new Map<string, number>();
  return new Map(
    events
      .filter((event) => event.scheduleBoundaryId === boundary)
      .map((event) => {
        const kind = typeof event.kind === 'string' ? event.kind : 'Recorded operation';
        const name = typeof event.boundaryId === 'string' ? kind + ' · ' + event.boundaryId : kind;
        const count = (repeats.get(name) ?? 0) + 1;
        repeats.set(name, count);
        return [name + ' #' + count, event] as const;
      })
  );
}

export function PersistedUniverses({ data }: { data: UniverseComparisonResponse }) {
  const { comparison, bundles } = data;
  const [loaded, setLoaded] = useState<Map<string, UniverseReplayBundle> | null>(null);
  const [position, setPosition] = useState(0);
  const [playingTo, setPlayingTo] = useState<number | null>(null);
  const [start, setStart] = useState(0);
  useEffect(() => {
    if (playingTo === null || position >= playingTo) return;
    const timer = window.setTimeout(() => setPosition(position + 1), 900);
    return () => window.clearTimeout(timer);
  }, [playingTo, position]);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.allSettled(
      bundles.map((ref) =>
        observatory.bundle(comparison.runId, comparison.sourceRunId, ref, controller.signal)
      )
    ).then((results) => {
      if (!controller.signal.aborted) {
        const result = new Map<string, UniverseReplayBundle>();
        for (const item of results)
          if (item.status === 'fulfilled') result.set(item.value.universe, item.value);
        setLoaded(result);
      }
    });
    return () => controller.abort();
  }, [comparison.runId, comparison.sourceRunId, bundles]);
  const { rows, stages } = useMemo(() => {
    const rows = comparison.rows.map((row) => ({
      row,
      operations: operationStages(loaded?.get(row.universe)?.events ?? [], row.boundaryId),
    }));
    return {
      rows,
      stages: [...new Set(rows.flatMap(({ operations }) => [...operations.keys()])), finalStage],
    };
  }, [comparison.rows, loaded]);
  const stage = stages[position];
  const last = stages.length - 1;
  const isFinal = stage === finalStage;
  const differs = rows.some(({ row }) => row.businessEquivalent === false);
  const firstInterruption = stages.findIndex((key) =>
    rows.some(
      ({ row, operations }) => row.status === 'interrupted' && [...operations.keys()].at(-1) === key
    )
  );
  function go(next: number) {
    setPlayingTo(null);
    setPosition(next);
  }
  return (
    <>
      <p>
        <strong>FIXTURE_TEST</strong> · {comparison.variant} · interruption boundary{' '}
        <code>{comparison.boundaryId}</code> · seed {comparison.seed}
      </p>
      {loaded === null ? (
        <p role="status">Loading recorded replay bundles…</p>
      ) : (
        loaded.size < bundles.length && (
          <p role="status">
            Some replay bundles are unavailable. Recorded final outcomes remain available.
          </p>
        )
      )}
      <label>
        Playback stage: {isFinal ? 'Final recorded outcomes' : stage}{' '}
        <input
          type="range"
          min={0}
          max={last}
          value={position}
          disabled={last === 0}
          onChange={(event) => go(Number(event.target.value))}
        />
      </label>
      <div className="row">
        {playingTo !== null && position < playingTo ? (
          <button onClick={() => setPlayingTo(null)}>Pause</button>
        ) : (
          <button
            disabled={last === 0}
            onClick={() => {
              if (position === last) setPosition(0);
              setPlayingTo(last);
            }}
          >
            Play
          </button>
        )}
        <button disabled={position === 0} onClick={() => go(position - 1)}>
          Previous event
        </button>
        <button disabled={position === last} onClick={() => go(position + 1)}>
          Next event
        </button>
        <button disabled={firstInterruption < 0} onClick={() => go(firstInterruption)}>
          Last operation before interruption
        </button>
        <button disabled={!differs} onClick={() => go(last)}>
          Recorded business divergence
        </button>
        <button onClick={() => go(last)}>Compare final states</button>
      </div>
      {last > 0 && (
        <div className="row">
          <label>
            Segment starts at{' '}
            <select value={start} onChange={(event) => setStart(Number(event.target.value))}>
              {stages.slice(0, -1).map((name, index) => (
                <option key={name} value={index}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={position <= start}
            onClick={() => {
              setPlayingTo(position);
              setPosition(start);
            }}
          >
            Replay to current stage
          </button>
        </div>
      )}
      <p>
        Operations align by recorded kind, boundary, and occurrence. Intermediate business snapshots
        and exact divergence or recovery frames are not recorded by this API.
      </p>
      <div className="universe-columns">
        {rows.map(({ row, operations }) => {
          const reference = bundles.find((bundle) => bundle.universe === row.universe);
          const event = operations.get(stage);
          return (
            <article key={row.universe + (row.boundaryId ?? '')} className="stack">
              <h3>{descriptions[row.universe]}</h3>
              <p>
                {row.status}
                {row.reason ? ' · ' + row.reason : ''}
                {row.boundaryId ? ' · ' + row.boundaryId : ''}
              </p>
              {isFinal ? (
                <>
                  <p>
                    Equivalent to original:{' '}
                    {row.businessEquivalent === null
                      ? 'Not recorded'
                      : row.businessEquivalent
                        ? 'Yes'
                        : 'No'}
                  </p>
                  <dl>
                    {Object.entries(metrics).map(([key, label]) => {
                      const field = key as keyof typeof metrics;
                      const observed = row.observed.measurements[field];
                      const expected = row.expected.measurements[field];
                      return (
                        <div key={key}>
                          <dt>{label}</dt>
                          <dd>
                            {observed ?? 'Not recorded'} · expected {expected ?? 'Not recorded'}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                  <details>
                    <summary>Recorded request states and invariant outcomes</summary>
                    <pre>
                      {JSON.stringify({ observed: row.observed, expected: row.expected }, null, 2)}
                    </pre>
                  </details>
                </>
              ) : event ? (
                <details>
                  <summary>{stage}</summary>
                  <pre>{JSON.stringify(event, null, 2)}</pre>
                </details>
              ) : (
                <p>No matching operation recorded.</p>
              )}
              {reference && (
                <a href={api.artifactUrl(comparison.runId, reference.artifactId)} download>
                  Download recorded replay bundle
                </a>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
