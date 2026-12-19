import type { RunEvent } from './api/contract';

function executionTransitions(events: RunEvent[]) {
  let interrupted = false;
  return [...events]
    .sort((a, b) => a.sequence - b.sequence)
    .flatMap(({ kind, evidence }) => {
      if (kind === 'application_interrupted' && !interrupted) {
        interrupted = true;
        return ['interrupted'] as const;
      }
      if (kind === 'application_recovered' && interrupted) {
        interrupted = false;
        return ['recovered'] as const;
      }
      if (kind === 'incident_resolved' && evidence && !interrupted) return ['resolved'] as const;
      return [];
    });
}

export function ExecutionLine({ events }: { events: RunEvent[] }) {
  const transitions = executionTransitions(events).slice(-12);
  const span = 120 / (transitions.length + 1);
  let color = events.length ? 'var(--accent-cyan)' : 'var(--border-active)';
  let down = transitions[0] === 'recovered';
  const segments = [...transitions, null].map((state, index) => {
    const x = span * index;
    const node = down ? null : (
      <path
        key={index}
        d={`M${x} 6H${x + span - (state === 'interrupted' ? 2 : 0)}`}
        stroke={state === 'interrupted' ? 'var(--semantic-red)' : color}
      />
    );
    if (state === 'interrupted') down = true;
    if (state === 'recovered') {
      down = false;
      color = 'var(--semantic-red)';
    }
    if (state === 'resolved') color = 'var(--semantic-green)';
    return node;
  });
  const state = transitions.at(-1);
  return (
    <div className="execution-rail">
      <span>
        EXECUTION TRACE /{' '}
        {state === 'resolved'
          ? 'RESOLUTION RECORDED'
          : state === 'recovered'
            ? 'RECOVERY OBSERVED'
            : state === 'interrupted'
              ? 'INTERRUPTION OBSERVED'
              : events.length
                ? 'EVENTS RECORDED'
                : 'NO EVENTS RECORDED'}
      </span>
      <svg viewBox="0 0 120 12" preserveAspectRatio="none" aria-hidden="true">
        {segments}
      </svg>
    </div>
  );
}
