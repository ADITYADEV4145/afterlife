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
}: {
  events: RunEvent[];
  compact?: boolean;
  initialId?: string | null;
  artifact?: (id: string) => string | undefined;
}) {
  const [query, setQuery] = useState('');
  const [agent, setAgent] = useState('');
  const [range, setRange] = useState(50);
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
        .slice(-range),
    [source, query, agent, range]
  );
  const visible = brush
    ? filtered.filter((event) => event.sequence >= brush[0] && event.sequence <= brush[1])
    : filtered;
  const selected = source.find((event) => event.id === selection);
  const virtual = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 38,
    getItemKey: (index) => visible[visible.length - index - 1].id,
  });
  const markers = visible.slice(-150);
  const first = markers[0]?.sequence ?? 0;
  const last = markers.at(-1)?.sequence ?? first;
  const position = (sequence: number) =>
    3 + 94 * (last === first ? 0.5 : (sequence - first) / (last - first));
  const gaps: [number, number][] = [];
  let interruption: number | undefined;
  for (const event of markers) {
    if (event.kind === 'application_interrupted') interruption ??= event.sequence;
    if (event.kind === 'application_recovered' && interruption != null) {
      gaps.push([interruption, event.sequence]);
      interruption = undefined;
    }
  }
  if (interruption != null) gaps.push([interruption, last + 1]);
  useEffect(() => {
    if (!frozen && track.current) {
      track.current.scrollTo({
        left: track.current.scrollWidth,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
      });
    }
  }, [events, frozen]);
  function jump() {
    const incidents = visible.filter((event) => event.kind === 'invariant_violated');
    const previous = incidents
      .filter((event) => !selected || event.sequence < selected.sequence)
      .at(-1);
    setSelection((previous ?? incidents.at(-1))?.id ?? '');
  }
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
    <section className="activity panel" aria-labelledby="activity-title">
      <header className="activity-heading">
        <div>
          <h2 id="activity-title">{compact ? 'Execution timeline' : 'Recorded events'}</h2>
          <p>Ordered by persisted sequence. Markers are observations, not inferred durations.</p>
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
          <option value="5000">All retained</option>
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
              Sequence #{first}–{last} {brush ? '· Selected interval' : ''}
            </span>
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
              {[...new Set(markers.map(lane))].map((name) => (
                <div key={name} className="timeline-lane">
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
                    {selected && selected.sequence >= first && selected.sequence <= last && (
                      <span
                        className="timeline-playhead"
                        style={{ left: `${position(selected.sequence)}%` }}
                      />
                    )}
                    {markers
                      .filter((event) => lane(event) === name)
                      .map((event) => (
                        <button
                          key={event.id}
                          className="timeline-marker"
                          data-tone={eventTone(event)}
                          style={{ left: `${position(event.sequence)}%` }}
                          aria-pressed={selection === event.id}
                          title={`#${event.sequence} · ${event.title} · ${event.timestamp}`}
                          aria-label={`#${event.sequence} ${event.title}`}
                          onClick={() => setSelection(event.id)}
                        />
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <Empty
          title="No matching events"
          description="Clear filters or select a campaign with recorded events."
        />
      )}
      {selected && (
        <aside className="event-inspector" aria-label="Event details">
          <div className="row">
            <h3>{selected.title}</h3>
            <button onClick={() => setSelection('')}>Close event</button>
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
          <div className="row">
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(selected.id);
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
      {!compact && (
        <>
          <div className="event-index" ref={scroll} role="region" aria-label="Text event history">
            <ol style={{ height: virtual.getTotalSize(), position: 'relative' }}>
              {virtual.getVirtualItems().map(({ index, start, key }) => {
                const event = visible[visible.length - 1 - index];
                return (
                  <li key={key} style={{ position: 'absolute', insetInline: 0, top: start }}>
                    <button onClick={() => setSelection(event.id)}>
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
