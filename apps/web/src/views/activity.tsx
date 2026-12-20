import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { RunEvent } from '../api/contract';
import { Empty, Icon } from '../ui';

function lane(event: RunEvent) {
  return event.agent ?? 'Application';
}

function eventTone(event: RunEvent) {
  if (/interrupt|violat|fail|reject/.test(event.kind)) return 'danger';
  if (/recover|checkpoint/.test(event.kind)) return 'warning';
  if (event.kind === 'incident_resolved' && event.evidence) return 'success';
  return 'neutral';
}

export function Activity({
  events,
  compact = false,
  initialId,
  artifact,
  startedAt,
}: {
  events: RunEvent[];
  compact?: boolean;
  initialId?: string | null;
  artifact?: (id: string) => string | undefined;
  startedAt?: string;
}) {
  const [query, setQuery] = useState('');
  const [agent, setAgent] = useState('');
  const [range, setRange] = useState(compact ? 50 : 0);
  const [zoom, setZoom] = useState(1);
  const [frozen, setFrozen] = useState<RunEvent[] | null>(null);
  const [selection, setSelection] = useState(initialId ?? '');
  const [brush, setBrush] = useState<[number, number] | null>(null);
  const [dragStart, setDragStart] = useState<number | null>(null);
  const [copyState, setCopyState] = useState('');
  const scroll = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const source = frozen ?? events;
  const agents = useMemo(() => [...new Set(source.map(lane))], [source]);
  const filtered = useMemo(
    () =>
      source
        .filter(
          (event) =>
            (!agent || lane(event) === agent) &&
            (!query ||
              `${event.title} ${event.kind} ${event.id}`
                .toLowerCase()
                .includes(query.toLowerCase()))
        )
        .slice(brush || !range ? 0 : -range),
    [source, query, agent, range, brush]
  );
  const visible = brush
    ? filtered.filter(
        (event) =>
          Date.parse(event.timestamp) >= brush[0] && Date.parse(event.timestamp) <= brush[1]
      )
    : filtered;
  const selected = source.find((event) => event.id === selection);
  const virtual = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 38,
    getItemKey: (index) => visible[visible.length - index - 1].id,
  });
  const markers = visible.slice(-150);
  const time = (event: RunEvent) => Date.parse(event.timestamp);
  const first = brush?.[0] ?? (markers.length ? Math.min(...markers.map(time)) : 0);
  const last = brush?.[1] ?? (markers.length ? Math.max(...markers.map(time)) : first);
  const origin = Date.parse(startedAt ?? source[0]?.timestamp ?? '');
  const elapsed = (point: number) => `${((point - origin) / 1000).toFixed(2)} s`;
  const position = (point: number) =>
    3 + 94 * (last === first ? 0.5 : (point - first) / (last - first));
  const gaps = useMemo(() => {
    const result: [number, number][] = [];
    let interruption: number | undefined;
    for (const event of source) {
      const point = Date.parse(event.timestamp);
      if (['application_interrupted', 'fixture_process_interrupted'].includes(event.kind))
        interruption ??= point;
      if (event.kind === 'application_recovered' && interruption != null) {
        if (point >= first && interruption <= last)
          result.push([Math.max(first, interruption), Math.min(point, last)]);
        interruption = undefined;
      }
    }
    if (interruption != null && interruption <= last)
      result.push([Math.max(first, interruption), last]);
    return result;
  }, [source, first, last]);
  useEffect(() => {
    if (!frozen && !brush && track.current) {
      track.current.scrollTo({
        left: track.current.scrollWidth,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
      });
    }
  }, [events, frozen, brush]);
  function select(id: string) {
    setSelection(id);
    setCopyState('');
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('event', id);
    else {
      url.searchParams.delete('event');
      if (!compact) url.searchParams.delete('id');
    }
    window.history.replaceState({}, '', url);
  }
  function jump() {
    const incidents = visible.filter((event) => event.kind === 'invariant_violated');
    const previous = incidents
      .filter((event) => !selected || event.sequence < selected.sequence)
      .at(-1);
    select((previous ?? incidents.at(-1))?.id ?? '');
  }
  const related = selected
    ? source.filter(
        (event) =>
          event.id === selected.id ||
          (selected.operationId && event.operationId === selected.operationId) ||
          (selected.traceId && event.traceId === selected.traceId) ||
          (selected.evidence && event.evidence === selected.evidence) ||
          (selected.recoveryReceiptId && event.recoveryReceiptId === selected.recoveryReceiptId)
      )
    : [];
  const relatedIndex = related.findIndex((event) => event.id === selected?.id);
  function exportIndex() {
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            visible.map(({ sequence, timestamp, agent }) => ({ sequence, timestamp, agent })),
            null,
            2
          ),
        ],
        { type: 'application/json' }
      )
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'afterlife-event-index.json';
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section
      className={`activity panel${compact ? ' compact-signal' : ''}`}
      aria-labelledby="activity-title"
    >
      <header className="activity-heading">
        <div>
          <h2 id="activity-title">{compact ? 'Execution timeline' : 'Recorded events'}</h2>
          <p>
            {compact
              ? 'Execution Signal · elapsed campaign time. Markers show retained observations.'
              : 'Ordered by persisted sequence. Markers are observations, not inferred durations.'}
          </p>
        </div>
        <span className="signal-label">
          <Icon name="activity" /> {source.length} retained
        </span>
      </header>
      <div className="activity-tools">
        <input
          type="search"
          value={query}
          placeholder="Filter events…"
          aria-label="Filter events"
          onChange={(event) => {
            setQuery(event.target.value);
            setBrush(null);
          }}
        />
        <select
          aria-label="Execution lane"
          value={agent}
          onChange={(event) => {
            setAgent(event.target.value);
            setBrush(null);
          }}
        >
          <option value="">All lanes</option>
          {agents.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <select
          aria-label="Event range"
          value={range}
          onChange={(event) => {
            setRange(Number(event.target.value));
            setBrush(null);
          }}
        >
          <option value="25">Last 25</option>
          <option value="50">Last 50</option>
          <option value="150">Last 150</option>
          <option value="0">All retained</option>
        </select>
        <button disabled={!source.length} onClick={() => setFrozen(frozen ? null : events)}>
          {frozen ? 'Follow latest' : 'Pause updates'}
        </button>
        <button
          disabled={!visible.some((event) => event.kind === 'invariant_violated')}
          onClick={jump}
        >
          Jump to incident
        </button>
      </div>
      {markers.length > 0 ? (
        <div className="timeline-view">
          <div className="timeline-tools">
            <span>
              Elapsed {elapsed(first)}–{elapsed(last)} {brush ? '· Selected interval' : ''}
            </span>
            <details className="elapsed-range">
              <summary>Set elapsed range</summary>
              <label>
                Start (seconds){' '}
                <input
                  type="number"
                  step="0.001"
                  key={`start-${first}`}
                  defaultValue={(first - origin) / 1000}
                  onBlur={(event) => {
                    const point = origin + Math.round(event.currentTarget.valueAsNumber * 1000);
                    if (Number.isFinite(point) && point !== first && point <= last)
                      setBrush([point, last]);
                  }}
                />
              </label>
              <label>
                End (seconds){' '}
                <input
                  type="number"
                  step="0.001"
                  key={`end-${last}`}
                  defaultValue={(last - origin) / 1000}
                  onBlur={(event) => {
                    const point = origin + Math.round(event.currentTarget.valueAsNumber * 1000);
                    if (Number.isFinite(point) && point !== last && point >= first)
                      setBrush([first, point]);
                  }}
                />
              </label>
            </details>
            <button
              aria-label="Zoom out timeline"
              disabled={zoom === 1}
              onClick={() => setZoom(zoom - 1)}
            >
              −
            </button>
            <button
              aria-label="Zoom in timeline"
              disabled={zoom === 4}
              onClick={() => setZoom(zoom + 1)}
            >
              +
            </button>
            <button
              onClick={() => {
                setZoom(1);
                setBrush(null);
              }}
            >
              Reset
            </button>
          </div>
          <div
            className="timeline-scroll"
            ref={track}
            role="region"
            aria-label="Execution timeline lanes"
          >
            <div style={{ width: `${zoom * 100}%` }}>
              {[
                ...new Set([
                  ...(compact
                    ? ['Application', 'ATLAS', 'CHAOS', 'PHOENIX', 'ARGUS', 'Verification']
                    : []),
                  ...markers.map(lane),
                ]),
              ].map((name) => (
                <div
                  key={name}
                  className="timeline-lane"
                  data-observed={markers.some((event) => lane(event) === name)}
                >
                  <strong>{name}</strong>
                  <div
                    className="timeline-track"
                    onPointerDown={(event) => {
                      if (event.target === event.currentTarget) {
                        setDragStart(event.clientX);
                        event.currentTarget.setPointerCapture(event.pointerId);
                      }
                    }}
                    onPointerCancel={() => setDragStart(null)}
                    onPointerUp={(event) => {
                      if (dragStart != null && Math.abs(event.clientX - dragStart) > 8) {
                        const rect = event.currentTarget.getBoundingClientRect();
                        const sequence = (x: number) =>
                          Math.round(
                            first +
                              Math.max(
                                0,
                                Math.min(1, ((x - rect.left) / rect.width - 0.03) / 0.94)
                              ) *
                                (last - first)
                          );
                        setBrush([
                          sequence(Math.min(dragStart, event.clientX)),
                          sequence(Math.max(dragStart, event.clientX)),
                        ]);
                      }
                      setDragStart(null);
                    }}
                  >
                    {name === 'Application' &&
                      gaps.map(([start, end]) => (
                        <span
                          className="timeline-gap"
                          key={start}
                          style={{
                            left: `${position(start)}%`,
                            width: `${Math.min(100, position(end)) - position(start)}%`,
                          }}
                        />
                      ))}
                    {selected && time(selected) >= first && time(selected) <= last && (
                      <span
                        className="timeline-playhead"
                        style={{ left: `${position(time(selected))}%` }}
                      />
                    )}
                    {markers
                      .filter((event) => lane(event) === name)
                      .map((event) => (
                        <button
                          key={event.id}
                          className="timeline-marker"
                          data-tone={eventTone(event)}
                          style={{ left: `${position(time(event))}%` }}
                          aria-pressed={selection === event.id}
                          title={`#${event.sequence} · ${event.title} · ${event.timestamp}`}
                          aria-label={`#${event.sequence} ${event.title}`}
                          onClick={() => select(event.id)}
                        />
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <Empty title="No matching events">
          Clear filters or select a campaign with recorded events.{' '}
          {brush && <button onClick={() => setBrush(null)}>Clear selected interval</button>}
        </Empty>
      )}
      {selected && (
        <aside className="event-inspector" aria-label="Event details">
          <div className="row">
            <h3>{selected.title}</h3>
            <button onClick={() => select('')}>Close event</button>
          </div>
          <p>
            #{selected.sequence} · {lane(selected)} ·{' '}
            <time dateTime={selected.timestamp}>{selected.timestamp}</time>
          </p>
          <dl>
            <dt>Event type</dt>
            <dd>{selected.kind}</dd>
            <dt>Operation</dt>
            <dd>{selected.operationId ?? 'Not reported'}</dd>
            <dt>Checkpoint</dt>
            <dd>{selected.checkpoint ?? 'Not reported'}</dd>
            <dt>Trace</dt>
            <dd>{selected.traceId ?? 'Not reported'}</dd>
          </dl>
          {!compact && (
            <>
              <details>
                <summary>Redacted event JSON</summary>
                <pre>
                  {JSON.stringify(
                    {
                      sequence: selected.sequence,
                      timestamp: selected.timestamp,
                      agent: selected.agent,
                      kind: selected.kind,
                    },
                    null,
                    2
                  )}
                </pre>
              </details>
              <div className="row">
                <button
                  disabled={relatedIndex <= 0}
                  onClick={() => select(related[relatedIndex - 1].id)}
                >
                  Previous related event
                </button>
                <button
                  disabled={relatedIndex >= related.length - 1}
                  onClick={() => select(related[relatedIndex + 1].id)}
                >
                  Next related event
                </button>
              </div>
            </>
          )}
          <div className="row">
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.href);
                  setCopyState('Reference copied');
                } catch {
                  setCopyState('Clipboard unavailable');
                }
              }}
            >
              Copy reference
            </button>
            {selected.evidence && artifact?.(selected.evidence) && (
              <a href={artifact(selected.evidence)} download>
                Download evidence
              </a>
            )}
            <span role="status">{copyState}</span>
          </div>
        </aside>
      )}
      {compact && visible.length > 0 && (
        <details>
          <summary>Execution history (text)</summary>
          <ol>
            {visible.slice(-150).map((event) => (
              <li key={event.id}>
                <button onClick={() => select(event.id)}>{event.title}</button> · {lane(event)} ·{' '}
                <time dateTime={event.timestamp}>{event.timestamp}</time> ·{' '}
                {event.evidence ?? event.recoveryReceiptId ?? 'No artifact or receipt recorded'}
              </li>
            ))}
          </ol>
        </details>
      )}
      {compact && visible.length > 0 && (
        <details className="execution-recent">
          <summary>Latest retained activity</summary>
          <ul>
            {visible
              .slice(-3)
              .reverse()
              .map((event) => (
                <li key={event.id}>
                  <button onClick={() => select(event.id)}>{event.title}</button> · {lane(event)} ·{' '}
                  <time dateTime={event.timestamp} title={event.timestamp}>
                    {event.timestamp.slice(11, 19)} UTC
                  </time>{' '}
                  · {event.evidence ?? event.recoveryReceiptId ?? 'No artifact recorded'}
                </li>
              ))}
          </ul>
        </details>
      )}
      {!compact && (
        <>
          <div className="event-index" ref={scroll} role="region" aria-label="Text event history">
            <ol style={{ height: virtual.getTotalSize(), position: 'relative' }}>
              {virtual.getVirtualItems().map(({ index, start, key }) => {
                const event = visible[visible.length - 1 - index];
                return (
                  <li key={key} style={{ position: 'absolute', insetInline: 0, top: start }}>
                    <button onClick={() => select(event.id)}>
                      <span>#{event.sequence}</span>
                      <strong>{event.title}</strong>
                      <time dateTime={event.timestamp}>{event.timestamp.slice(11, 19)}</time>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="activity-tools">
            <button disabled={!visible.length} onClick={exportIndex}>
              Export sanitized index
            </button>
          </div>
        </>
      )}
    </section>
  );
}
