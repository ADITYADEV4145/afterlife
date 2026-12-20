import type { Experiment, Incident, Run } from '../api/contract';
import { Empty, Icon, MetricHint, RecordedCount, Status } from '../ui';

const briefingPrefix = {
  live: 'Last night:',
  fixture_test: 'Fixture campaign:',
  recorded_replay: 'Recorded replay:',
} satisfies Record<Run['mode'], string>;

export function NightSummary({ run, mode, sample }: { run: Run; mode: string; sample: boolean }) {
  const {
    experimentsCompleted,
    experimentsWithViolations,
    invariantViolations,
    repairsReadyForReview,
  } = run.metrics;
  const animate = !sample && run.mode !== 'recorded_replay';
  const metrics = [
    [
      experimentsCompleted,
      'experiments',
      'Experiment count',
      'Number of completed experiment cases.',
    ],
    [
      experimentsWithViolations,
      'broke an invariant',
      'Experiments with violations',
      'Distinct experiment cases with at least one recorded violated evaluation.',
    ],
    [
      invariantViolations,
      'invariant violations',
      'Invariant violations',
      'Number of violated invariant evaluations across all recorded attempts.',
    ],
    [
      repairsReadyForReview,
      'repairs ready for review',
      'Repairs ready for review',
      'Candidates with a final ready-for-review verdict.',
    ],
  ] as const;
  return (
    <section className="night-summary" aria-label="Night summary">
      <div className="row">
        <Icon name="activity" />
        <span>{sample ? 'Illustrative briefing' : 'Recorded run briefing'}</span>
        <Status
          value="neutral"
          label={mode}
          className={mode.includes('FIXTURE') ? 'mode-badge fixture-mode' : 'mode-badge'}
        />
      </div>
      <p>
        <strong>{sample ? 'Sample:' : briefingPrefix[run.mode]}</strong>{' '}
        {metrics.map(([value, label, missingLabel, definition], index) => (
          <span className="briefing-metric" key={label}>
            <MetricHint definition={definition}>
              {value == null ? (
                `${missingLabel} not recorded`
              ) : (
                <>
                  <RecordedCount value={value} animate={animate} /> {label}
                </>
              )}
            </MetricHint>
            {index < metrics.length - 1 && (
              <span className="briefing-separator" aria-hidden="true">
                ·
              </span>
            )}
          </span>
        ))}
      </p>
    </section>
  );
}

export function Attention({
  incidents,
  experiments,
  link,
}: {
  incidents: Incident[];
  experiments: Experiment[];
  link: (view: string, id?: string) => string;
}) {
  const groups = new Map<string, Incident[]>();
  for (const entry of incidents) {
    const group = groups.get(entry.invariant) ?? [];
    group.push(entry);
    groups.set(entry.invariant, group);
  }
  const byId = new Map(experiments.map((entry) => [entry.id, entry]));
  return (
    <section className="attention panel" aria-labelledby="attention-heading">
      <h2 id="attention-heading">Requires attention</h2>
      {!groups.size && <Empty title="No incident evidence recorded." />}
      {[...groups].map(([invariant, entries]) => {
        const [first, ...rest] = entries;
        if (!first) return null;
        const worst = rest.reduce(
          (highest, entry) =>
            (entry.violationCount ?? -1) > (highest.violationCount ?? -1) ? entry : highest,
          first
        );
        const experiment = worst.experimentId ? byId.get(worst.experimentId) : undefined;
        return (
          <article className="attention-group" key={invariant}>
            <div>
              <h3>
                {worst.invariantName ? (
                  <>
                    <code>{invariant}</code> {worst.invariantName}
                  </>
                ) : (
                  worst.title
                )}
              </h3>
              <p>{worst.invariantDescription ?? invariant}</p>
            </div>
            <div>
              <strong className="mono">{entries.length}</strong>{' '}
              {entries.length === 1 ? 'incident' : 'incidents'}
              <p>
                Worst experiment:{' '}
                {experiment ? (
                  `${experiment.class} · ${experiment.boundary}`
                ) : worst.experimentId ? (
                  <code>{worst.experimentId}</code>
                ) : (
                  'Not recorded'
                )}
                {worst.violationCount == null
                  ? ''
                  : ` · ${worst.violationCount} recorded violations`}
              </p>
            </div>
            <a className="button" href={link('incidents', worst.id)}>
              Open incident
            </a>
          </article>
        );
      })}
    </section>
  );
}
