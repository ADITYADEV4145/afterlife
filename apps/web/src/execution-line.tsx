import type { RunEvent } from './api/contract';

const labels = {
  interrupted: 'Process interrupted',
  recovered: 'Process recovered',
  resolved: 'Incident resolved',
} as const;

function executionTransitions(events: RunEvent[]) {
  let interrupted = false;
  return [...events]
    .sort((a, b) => a.sequence - b.sequence)
    .flatMap<{ event: RunEvent; phase: keyof typeof labels }>((event) => {
      if (event.kind === 'application_interrupted' && !interrupted) {
        interrupted = true;
        return [{ event, phase: 'interrupted' as const }];
      }
      if (event.kind === 'application_recovered' && interrupted) {
        interrupted = false;
        return [{ event, phase: 'recovered' as const }];
      }
      if (event.kind === 'incident_resolved' && event.evidence && !interrupted)
        return [{ event, phase: 'resolved' as const }];
      return [];
    });
}

export function ExecutionLine({ events }: { events: RunEvent[] }) {
  const transitions = executionTransitions(events).slice(-3);
  const phase = transitions.at(-1)?.phase;
  const status =
    phase === 'resolved'
      ? 'RESOLUTION RECORDED'
      : phase === 'recovered'
        ? 'RECOVERY OBSERVED'
        : phase === 'interrupted'
          ? 'INTERRUPTION OBSERVED'
          : events.length
            ? 'EVENTS RECORDED'
            : 'NO EVENTS RECORDED';

  return (
    <section className="execution-rail" aria-label="Execution trace">
      <p>EXECUTION TRACE / {status}</p>
      {transitions.length ? (
        <ol
          className="trace-stops"
          style={{ gridTemplateColumns: `repeat(${transitions.length}, minmax(0, 1fr))` }}
        >
          {transitions.map(({ event, phase }) => (
            <li key={event.id} data-phase={phase}>
              <div className="trace-wire" aria-hidden="true">
                <span />
              </div>
              <span className="trace-caption">
                {labels[phase]} <span>#{event.sequence}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <div className="trace-baseline" data-active={events.length > 0} />
      )}
    </section>
  );
}
