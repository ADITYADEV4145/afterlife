import { useEffect, useReducer, useState } from 'react';
import evidence from '../../checkout-evidence.json';
import { beats, finalStep, initialReplay, replayReducer } from '../../replay';

const repo = 'https://github.com/ADITYADEV4145/afterlife';
const sources = repo + '/blob/' + evidence.original.sourceRevision;
const variants = [
  { label: 'Original', data: evidence.original },
  { label: 'Repaired fixture', data: evidence.candidate },
] as const;
const chapters = [
  {
    id: 'failure',
    tab: 'Failure',
    title: 'The payment went through. The app went down.',
    text: 'A customer hits checkout once. The ledger accepts the payment, but the application stops before it saves the order. Retrying can charge the same customer twice. The service is back up; the business operation is still wrong.',
    link: ['Replay the interruption', '#demo'],
  },
  {
    id: 'investigation',
    tab: 'Investigation',
    title: 'Give every failure an owner.',
    text: 'ATLAS maps the application. CHAOS selects a controlled interruption. PHOENIX prepares a candidate repair. ARGUS checks what happened independently, against the original business rules.',
    link: ['Read the architecture', sources + '/docs/architecture.md'],
  },
  {
    id: 'repair',
    tab: 'Repair',
    title: 'A candidate, not a free pass.',
    text: 'In live mode, Tirion can generate a proposed change in an isolated worktree. SonarQube evaluates the revision when configured. This replay uses the repository’s checked-in fixture patch; it does not show a live Tirion run or a passing quality gate.',
    link: [
      'Inspect the fixture patch',
      sources + '/packages/repair/fixtures/seeded-intent-idempotency.patch',
    ],
  },
  {
    id: 'verification',
    tab: 'Verification',
    title: 'Run the business operation again.',
    text: 'The deterministic verifier checks the settled ledger and order store after the same interruption. The patched checkout reuses the original payment and completes the order. This case is fixture evidence, not a production guarantee.',
    link: ['Inspect the recorded events', '#evidence'],
  },
  {
    id: 'recovery',
    tab: 'Recovery',
    title: 'The investigator can stop, too.',
    text: 'Omega checkpoints preserve workflow progress. The local worker recovery test stops and restarts the worker and checks that a completed operation is not repeated. That is distinct from the checkout-process interruption shown above.',
    link: ['Read the worker recovery evidence', sources + '/docs/recovery.md'],
  },
  {
    id: 'morning',
    tab: 'Morning',
    title: 'Wake up to the evidence.',
    text: 'The morning handover separates application failures, candidate status, and unresolved claims. This is an extract of the report returned for the original fixture campaign. No voice recording or delivery was verified for it.',
    link: ['Read report format', sources + '/docs/morning-report.md'],
  },
  {
    id: 'quickstart',
    tab: 'Quickstart',
    title: 'Start locally. No keys required.',
    text: 'Clone the repository, install the workspace, and launch the static replay. The public site reads provenance and snapshots without running a fixture or asking for a provider key.',
    link: ['Reproduce the checkout campaign', sources + '/docs/experiment-engine.md'],
  },
  {
    id: 'evidence',
    tab: 'Evidence',
    title: 'Follow the receipt.',
    text: 'Inspect the persisted execution order for each fixture variant. The historical campaign measurements and quality-gate status are separate from this playback. No performance benchmark is claimed here.',
    link: ['Read campaign acceptance and limitations', sources + '/docs/acceptance.md'],
  },
  {
    id: 'open-source',
    tab: 'Open source',
    title: 'Open the workbench.',
    text: 'AFTERLIFE is open source and part of WeMakeDevs Night Shift. Read the development guide, reproduce the fixture and open an issue or a proposed change.',
    link: ['View the repository', repo],
  },
] as const;

function Pulse({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      width="26"
      height="24"
      viewBox="0 0 28 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M1 13h6l4-10 5 18 4-8h7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Replay() {
  const [state, dispatch] = useReducer(replayReducer, initialReplay);
  const [view, setView] = useState<'both' | 'original' | 'candidate'>('both');
  useEffect(() => {
    if (!state.playing) return;
    const timer = window.setTimeout(() => dispatch('tick'), 1050);
    return () => window.clearTimeout(timer);
  }, [state]);
  const beat = beats[state.step];
  const snapshot = [
    'boundary:0:before_payment_commit',
    'boundary:0:after_payment_commit',
    'after_interruption',
    'after_restart',
    'settled',
  ][state.step];
  const shown = view === 'both' ? variants : [variants[view === 'original' ? 0 : 1]];
  return (
    <section id="demo" className="recorder glass" aria-labelledby="recorder-title">
      <div className="recorder-head">
        <div>
          <p className="eyebrow">
            <span className="indicator" /> {evidence.mode}
          </p>
          <h2 id="recorder-title">The checkout replay</h2>
        </div>
        <span className="capsule">{evidence.sourceMode}</span>
      </div>
      <div className="timeline" aria-hidden="true">
        {beats.map((item, index) => (
          <span
            key={item.marker}
            data-state={index === state.step ? 'active' : index < state.step ? 'past' : 'future'}
            data-break={index === 2}
          >
            <i />
            {['Order', 'Payment', 'Break', 'Restart', 'Check'][index]}
          </span>
        ))}
      </div>
      <div className="beat" aria-live="polite">
        <p className="eyebrow">{beat.marker}</p>
        <h3>{beat.title}</h3>
        <p>{beat.detail}</p>
      </div>
      <div className="comparison" aria-label="Recorded snapshot comparison">
        {shown.map(({ label, data }) => {
          const recorded = data.snapshots.find((entry) => entry.label === snapshot);
          return (
            <div
              className="outcome"
              key={label}
              data-result={state.step === finalStep ? data.outcome : undefined}
            >
              <span>{label}</span>
              <strong>
                {recorded?.successfulPayments ?? 'Unavailable'}{' '}
                <small>
                  successful {recorded?.successfulPayments === 1 ? 'payment' : 'payments'}
                </small>
              </strong>
              <p>
                {recorded?.orders ?? 'Unavailable'} {recorded?.orders === 1 ? 'order' : 'orders'}
                {state.step === finalStep
                  ? data.outcome === 'violated'
                    ? ' · duplicate charge'
                    : ' · previous payment reused'
                  : ' recorded'}
              </p>
            </div>
          );
        })}
      </div>
      <div className="replay-controls">
        <button
          type="button"
          className="light"
          onClick={() => dispatch(state.playing ? 'pause' : 'play')}
        >
          {state.playing
            ? 'Pause'
            : state.step === finalStep
              ? 'Play again'
              : state.step === 0
                ? 'Play'
                : 'Resume'}
        </button>
        <button type="button" onClick={() => dispatch('interrupt')}>
          Jump to interruption
        </button>
        <button type="button" onClick={() => dispatch('restart')}>
          Restart
        </button>
        <select
          aria-label="Compare versions"
          value={view}
          onChange={(event) => setView(event.target.value as typeof view)}
        >
          <option value="both">Compare versions</option>
          <option value="original">Original only</option>
          <option value="candidate">Repaired only</option>
        </select>
      </div>
      <p className="recorder-foot">
        <span>Stepped playback · Not real-time</span>
        <a href="#evidence">Inspect evidence ↗</a>
      </p>
    </section>
  );
}

function Evidence() {
  return (
    <div className="resources">
      {variants.map(({ label, data }) => (
        <details key={label}>
          <summary>
            {label} · {data.outcome}
          </summary>
          <dl className="provenance">
            <dt>Run</dt>
            <dd>{data.runId}</dd>
            <dt>Experiment</dt>
            <dd>{data.experimentId}</dd>
            <dt>Attempt</dt>
            <dd>{data.attemptId}</dd>
            <dt>Fixture revision</dt>
            <dd>{data.fixtureRevision}</dd>
            <dt>Source evidence SHA-256</dt>
            <dd>{data.evidenceDigest}</dd>
          </dl>
          <ol className="event-list" start={0}>
            {data.events.map((event) => (
              <li key={event.sequence} value={event.sequence}>
                <code>{event.type}</code>
                <small>
                  {event.boundary ?? event.snapshot ?? event.outcome ?? event.occurredAt}
                </small>
              </li>
            ))}
          </ol>
        </details>
      ))}
      <a href={sources + '/docs/coverage.md'}>How campaign coverage is measured ↗</a>
      <a href="https://sonarcloud.io/project/overview?id=ADITYADEV4145_afterlife">
        SonarQube project ↗
      </a>
    </div>
  );
}

function Morning() {
  const report = evidence.morningReport;
  return (
    <aside className="paper">
      <p className="eyebrow">The Morning After · {evidence.sourceMode} report</p>
      <h3>{report.headline}</h3>
      <p>{report.summary}</p>
      <dl className="report-counts">
        <div>
          <dt>Application interruptions</dt>
          <dd>{report.stats.applicationInterruptions ?? 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Application failure groups</dt>
          <dd>{report.stats.uniqueDefects ?? 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Worker interruptions</dt>
          <dd>{report.stats.workerInterruptions ?? 'Unavailable'}</dd>
        </div>
      </dl>
      <small>
        Quality gate: {report.sonar} ·{' '}
        <time dateTime={report.generatedAt}>{report.generatedAt}</time>
      </small>
    </aside>
  );
}

export function LandingStory() {
  const [active, setActive] = useState<string>(chapters[0].id);
  const stage = Math.max(
    0,
    chapters.findIndex(({ id }) => id === active)
  );
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.find(({ isIntersecting }) => isIntersecting);
        if (visible) setActive(visible.target.id);
      },
      { rootMargin: '-34% 0px -56% 0px' }
    );
    for (const chapter of chapters) {
      const element = document.getElementById(chapter.id);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="masthead">
        <a className="brand" href="#main">
          <Pulse /> AFTERLIFE
        </a>
        <a className="header-link" href="#investigation">
          How it works
        </a>
        <a className="header-link" href="#quickstart">
          Quickstart
        </a>
        <a className="header-end" href={repo}>
          GitHub ↗
        </a>
      </header>
      <main id="main">
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="indicator" /> Reliability after dark
            </p>
            <h1>
              Your software dies a thousand times tonight,
              <br /> <em>so it survives tomorrow.</em>
            </h1>
            <p className="lede">
              An autonomous reliability engineer that discovers failures, prepares repairs and
              verifies recovery while you sleep.
            </p>
            <div className="hero-actions">
              <a className="button light" href="#demo">
                Try the demo <span aria-hidden="true">↘</span>
              </a>
              <a className="button" href={repo}>
                View on GitHub <span aria-hidden="true">↗</span>
              </a>
            </div>
            <a className="report-link" href="#morning">
              Read a morning report <span aria-hidden="true">→</span>
            </a>
          </div>
          <Replay />
          <div className="hero-foot">
            <span>Open source · WeMakeDevs Night Shift</span>
            <a href="#failure">Follow the night shift ↓</a>
          </div>
        </section>
        <div className="story">
          <aside className="story-rail glass">
            <p className="eyebrow">
              <Pulse /> The night shift
            </p>
            <h2>
              From failure
              <br /> to morning.
            </h2>
            <div className="story-stage" aria-hidden="true">
              <svg viewBox="0 0 250 42" fill="none">
                <path d="M0 22h58l12-13 12 25 14-12h19m17 0h24l12-11 12 20 12-9h58" />
                <path
                  className="story-signal"
                  d="M0 22h58l12-13 12 25 14-12h19m17 0h24l12-11 12 20 12-9h58"
                  pathLength="9"
                  strokeDasharray={`${stage + 1} 9`}
                />
              </svg>
              <span>
                Chapter {String(stage + 1).padStart(2, '0')} · {chapters[stage].tab}
              </span>
            </div>
            <nav aria-label="Story chapters">
              {chapters.map((chapter, index) => (
                <a
                  key={chapter.id}
                  href={'#' + chapter.id}
                  onClick={() => setActive(chapter.id)}
                  aria-current={active === chapter.id ? 'location' : undefined}
                >
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  {chapter.tab}
                </a>
              ))}
            </nav>
          </aside>
          <div className="chapters">
            {chapters.map((chapter, index) => (
              <section
                id={chapter.id}
                className="chapter"
                key={chapter.id}
                aria-labelledby={chapter.id + '-title'}
              >
                <p className="eyebrow index">
                  {String(index + 1).padStart(2, '0')} / {chapter.tab}
                </p>
                <h2 id={chapter.id + '-title'}>{chapter.title}</h2>
                <p>{chapter.text}</p>
                {chapter.id === 'morning' && <Morning />}
                {chapter.id === 'quickstart' && (
                  <pre>
                    {'git clone ' +
                      repo +
                      '.git\ncd afterlife\nnpm ci --ignore-scripts\nnpm run dev -w @afterlife/site'}
                  </pre>
                )}
                {chapter.id === 'evidence' && <Evidence />}
                <a className="report-link" href={chapter.link[1]}>
                  {chapter.link[0]} <span aria-hidden="true">↗</span>
                </a>
                {chapter.id === 'open-source' && (
                  <p>
                    <a href={sources + '/docs/development.md'}>Developer guide</a> ·{' '}
                    <a href={sources + '/LICENSE'}>License</a>
                  </p>
                )}
              </section>
            ))}
          </div>
        </div>
      </main>
      <footer>
        <a className="brand" href="#main">
          <Pulse /> AFTERLIFE
        </a>
        <span>Built for the night shift.</span>
        <a href={repo}>Source on GitHub ↗</a>
      </footer>
    </>
  );
}
