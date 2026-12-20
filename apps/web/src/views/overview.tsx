import type { Experiment, Incident, Run } from '../api/contract';
import { Empty, Icon, RecordedCount, Status } from '../ui';

export function NightSummary({ run, mode, sample }: { run: Run; mode: string; sample: boolean }) {
  const { experimentsCompleted, invariantViolations, repairsReadyForReview } = run.metrics;
  const animate = !sample && run.mode !== 'recorded_replay';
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
        <strong>{sample ? 'Sample:' : 'Last night:'}</strong>{' '}
        {experimentsCompleted == null ? (
          'experiment count not recorded'
        ) : (
          <>
            <RecordedCount value={experimentsCompleted} animate={animate} /> experiments
          </>
        )}
        ,{' '}
        {invariantViolations == null ? (
          'violation count not recorded'
        ) : (
          <>
            <RecordedCount value={invariantViolations} animate={animate} /> violations
          </>
        )}
        ,{' '}
        {repairsReadyForReview == null ? (
          'repair review readiness not recorded'
        ) : (
          <>
            <RecordedCount value={repairsReadyForReview} animate={animate} /> repairs ready for
            review
          </>
        )}
        .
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
        const worst = entries.reduce((highest, entry) =>
          (entry.violationCount ?? -1) > (highest.violationCount ?? -1) ? entry : highest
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
