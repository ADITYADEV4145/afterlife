import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import evidence from '../../checkout-evidence.json';
import {
  fitStage,
  stageAtProgress,
  storyDistance,
  storyFrame,
  storyStops,
} from './night-shift-motion';
import './night-shift-stage.css';

const dashboard = 'https://afterlife-observatory.netlify.app/?sample=1&view=overview';

const fixedStage =
  '(min-width: 761px) and (min-height: 581px) and (prefers-reduced-motion: no-preference)';
const tabs = [
  { key: 'agents', target: 'agents-preview', label: 'Investigation', detail: 'The overnight crew' },
  {
    key: 'repair',
    target: 'repair-preview',
    label: 'Repair & verification',
    detail: 'Candidate vs. original',
  },
  { key: 'morning', target: 'morning-preview', label: 'Morning report', detail: 'The handover' },
] as const;
const targets = {
  main: 'hero',
  demo: 'replay',
  'agents-preview': 'agents',
  'repair-preview': 'repair',
  'morning-preview': 'morning',
} as const;
type Target = keyof typeof targets;
type StoryScroll = { top: number; stageTop: number };
const links = [
  { key: 'demo', label: 'Replay' },
  { key: 'agents-preview', label: 'Agents' },
  { key: 'repair-preview', label: 'Repair' },
  { key: 'morning-preview', label: 'Morning' },
] as const;

const agentNotes = [
  ['ATLAS', 'Maps checkout and identifies the payment boundary.'],
  ['CHAOS', 'Selects the controlled interruption.'],
  ['PHOENIX', 'Prepares a candidate change for review.'],
  ['ARGUS', 'Checks the application outcome independently.'],
] as const;
const settled = [evidence.original, evidence.candidate].map((variant) =>
  variant.snapshots.find(({ label }) => label === 'settled')
);
const repairTiles = [
  ['↳', 'Tirion', 'Live candidate not run'],
  ['◇', 'Fixture patch', 'Reconcile before retrying'],
  ['◎', 'SonarQube', `Gate: ${evidence.morningReport.sonar}`],
  ['↺', 'Independent replay', evidence.sourceMode],
  ['!', 'Original', `${settled[0]?.successfulPayments ?? 'Unavailable'} successful payments`],
  [
    '✓',
    'Repaired fixture',
    `${settled[1]?.successfulPayments ?? 'Unavailable'} successful payment`,
  ],
] as const;

function Mark() {
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <rect width="28" height="28" rx="8" fill="#191916" />
      <path
        d="M4 15h5l3-7 4 12 3-5h5"
        fill="none"
        stroke="#fff7e7"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function NightShiftStage({
  replay,
  morning,
  repo,
}: {
  replay: ReactNode;
  morning: ReactNode;
  repo: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const focusReplay = useRef(false);
  const [frame, setFrame] = useState({ t: navigator.webdriver ? 9 : 0, s: 0 });
  const [staticStage, setStaticStage] = useState<ReturnType<typeof stageAtProgress> | null>(null);
  useLayoutEffect(() => {
    const box = scroller.current;
    const design = page.current;
    if (!box || !design) return;
    const media = window.matchMedia(fixedStage);
    const still = navigator.webdriver;
    const maxScroll = () => Math.max(1, box.scrollHeight - box.clientHeight);
    const sections = links
      .map(({ key }) => ({
        stage: targets[key],
        element: document.getElementById(key),
      }))
      .reverse();
    let start = performance.now();
    let position = 0;
    let raf = 0;
    let restoreRaf = 0;
    let saveTimer = 0;

    function tick(now: number) {
      raf = 0;
      if (!media.matches) {
        const readingLine = innerHeight * 0.4;
        const section = sections.find(
          ({ element }) => element && element.getBoundingClientRect().top <= readingLine
        );
        setStaticStage(section?.stage ?? 'replay');
        return;
      }
      if (!box) return;
      const t = still ? 9 : (now - start) / 1000;
      const target = Math.max(0, Math.min(1, box.scrollTop / maxScroll()));
      position += (target - position) * 0.12;
      if (still || Math.abs(position - target) < 0.0003) position = target;
      setFrame({ t, s: position });
      if (t < 2.6 || position !== target) wake();
    }

    function wake() {
      if (!raf) raf = requestAnimationFrame(tick);
    }

    function fit() {
      if (!box || !design) return;
      if (media.matches) setStaticStage(null);
      const { zoom, viewport, inset } = fitStage(box.clientWidth, box.clientHeight);
      design.style.setProperty('--stage-zoom', String(zoom));
      design.style.setProperty('--story-height', `${storyDistance + viewport}px`);
      design.style.setProperty('--stage-inset', `${inset}px`);
      wake();
    }

    function followHash() {
      const key = window.location.hash.slice(1);
      if (!media.matches || !Object.hasOwn(targets, key) || !box) return;
      const target = key as Target;
      start = Math.min(start, performance.now() - 2600);
      box.scrollIntoView({ block: 'start', behavior: 'instant' });
      box.scrollTop = storyStops[targets[target]] * maxScroll();
      position = box.scrollTop / maxScroll();
      wake();
    }

    function savedScroll(): StoryScroll | undefined {
      return history.state?.nightShiftScroll as StoryScroll | undefined;
    }

    function saveScroll() {
      window.clearTimeout(saveTimer);
      if (!box || !media.matches) return;
      const saved = savedScroll();
      const top = window.scrollY;
      const stageTop = box.scrollTop;
      if (saved?.top === top && saved.stageTop === stageTop) return;
      history.replaceState(
        { ...history.state, nightShiftScroll: { top, stageTop } },
        '',
        location.href
      );
    }

    function onScroll() {
      wake();
      if (!media.matches) return;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(saveScroll, 150);
    }

    function restoreEntry() {
      window.clearTimeout(saveTimer);
      cancelAnimationFrame(restoreRaf);
      if (!box || !media.matches) return;
      restoreRaf = requestAnimationFrame(() => {
        const saved = savedScroll();
        if (!saved) {
          followHash();
          return;
        }
        window.scrollTo({ top: saved.top, behavior: 'instant' });
        box.scrollTop = saved.stageTop;
        position = box.scrollTop / maxScroll();
        wake();
      });
    }

    function jump(event: MouseEvent) {
      if (
        !box ||
        !media.matches ||
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const anchor = event.target instanceof Element && event.target.closest('a[href^="#"]');
      if (!anchor) return;
      saveScroll();
      const hash = anchor.getAttribute('href');
      const key = hash?.slice(1) ?? '';
      const fromStage = box.contains(anchor);
      if ((!fromStage && key !== 'demo') || !Object.hasOwn(targets, key)) return;
      const target = key as Target;
      event.preventDefault();
      const keyboardReplay = target === 'demo' && event.detail === 0;
      focusReplay.current = keyboardReplay;
      cancelAnimationFrame(restoreRaf);
      if (!fromStage || window.location.hash !== hash) history.pushState(null, '', hash);
      box.scrollIntoView({ block: 'start', behavior: 'instant' });
      box.scrollTo({
        top: storyStops[targets[target]] * maxScroll(),
        behavior: still || keyboardReplay ? 'instant' : 'smooth',
      });
      if (keyboardReplay) {
        start = Math.min(start, performance.now() - 2600);
        position = box.scrollTop / maxScroll();
        setFrame({ t: 9, s: position });
      }
    }

    const observer = new ResizeObserver(fit);
    observer.observe(box);
    box.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    media.addEventListener('change', fit);
    window.addEventListener('hashchange', restoreEntry);
    window.addEventListener('popstate', restoreEntry);
    document.addEventListener('click', jump);
    fit();
    followHash();
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(restoreRaf);
      observer.disconnect();
      window.clearTimeout(saveTimer);
      box.removeEventListener('scroll', onScroll);
      window.removeEventListener('scroll', onScroll);
      media.removeEventListener('change', fit);
      window.removeEventListener('hashchange', restoreEntry);
      window.removeEventListener('popstate', restoreEntry);
      document.removeEventListener('click', jump);
    };
  }, []);

  const { t, s } = frame;
  const motion = storyFrame(t, s);
  const active = stageAtProgress(s);
  const activePill = staticStage ?? active;
  useLayoutEffect(() => {
    if (!focusReplay.current || Math.abs(frame.s - storyStops.replay) > 0.001) return;
    focusReplay.current = false;
    scroller.current?.querySelector<HTMLElement>('#demo')?.focus({ preventScroll: true });
  }, [frame]);

  return (
    <div
      ref={scroller}
      className="night-shift"
      role="region"
      aria-label="The night shift interactive story"
      tabIndex={0}
    >
      <div ref={page} className="shift-design">
        <div className="shift-stage">
          <nav
            className="shift-nav"
            aria-label="Featured story"
            style={motion.nav}
            data-visible={motion.nav.opacity > 0}
          >
            <a className="shift-brand" href="#main" style={motion.brand}>
              <Mark /> AFTERLIFE
            </a>
            <div className="shift-pill">
              {links.map(({ key, label }) => (
                <a
                  key={key}
                  href={`#${key}`}
                  aria-current={activePill === targets[key] ? 'location' : undefined}
                >
                  {label}
                </a>
              ))}
            </div>
            <span className="shift-links">
              <a className="shift-source" href={dashboard}>
                Dashboard ↗
              </a>
              <a className="shift-source" href={repo}>
                GitHub ↗
              </a>
            </span>
          </nav>
          <section className="shift-hero" style={motion.hero} aria-labelledby="shift-title">
            <div className="shift-scene" style={motion.scene}>
              <div className="shift-sky" aria-hidden="true" />
              <div className="shift-grass" aria-hidden="true" />
            </div>
            <div className="shift-intro" data-visible={motion.badge.opacity > 0}>
              <p className="shift-badge" style={motion.badge}>
                <span aria-hidden="true">✦</span> WeMakeDevs Night Shift · Open source
              </p>
              <h1 id="shift-title">
                <span style={motion.headline[0]}>Your software dies</span>{' '}
                <span style={motion.headline[1]}>a thousand times tonight,</span>{' '}
                <span style={motion.headline[2]}>so it survives tomorrow.</span>
              </h1>
              <div
                className="shift-actions"
                style={motion.actions}
                data-visible={motion.actions.opacity > 0}
              >
                <p>
                  An autonomous reliability engineer that discovers failures, prepares repairs and
                  verifies recovery while you sleep.
                </p>
                <a className="shift-button" href="#demo">
                  Try the demo ↘
                </a>
                <a className="shift-button secondary" href={repo}>
                  View on GitHub ↗
                </a>
                <a className="shift-report-link" href="#morning-preview">
                  Read a morning report →
                </a>
              </div>
              <span className="shift-hint" style={motion.hint} aria-hidden="true">
                ↓
              </span>
            </div>
            <div
              className="shift-replay"
              style={motion.replay}
              data-visible={motion.replayActive && motion.replay.opacity > 0}
            >
              {replay}
            </div>
          </section>
          <h2
            className="shift-second"
            data-visible={motion.secondHeadline.some(({ opacity }) => opacity > 0)}
          >
            <span style={motion.secondHeadline[0]}>From interruption</span>{' '}
            <span style={motion.secondHeadline[1]}>to morning.</span>
          </h2>
          <div className="shift-picture" style={motion.landscape} aria-hidden="true">
            <div className="shift-rock" style={motion.rock} />
          </div>
          <div
            className="shift-foreground"
            style={{ ...motion.landscape, transform: motion.rock.transform }}
            aria-hidden="true"
          />
          <section
            className="shift-panel"
            aria-label="Investigation to handover"
            style={motion.panel}
            data-visible={motion.panel.opacity > 0}
          >
            <nav
              className="shift-tabs"
              aria-label="Story stages"
              style={motion.tabs}
              data-visible={motion.tabs.opacity > 0}
            >
              {tabs.map(({ key, target, label, detail }, index) => (
                <a
                  key={key}
                  href={`#${target}`}
                  aria-current={s >= 0.42 && active === key ? 'step' : undefined}
                >
                  <strong>{label}</strong>
                  <small>{detail}</small>
                  <i aria-hidden="true" style={{ width: `${motion.bars[index] * 100}%` }} />
                </a>
              ))}
            </nav>
            <div
              id="agents-preview"
              className="shift-copy shift-agents"
              style={motion.agents}
              data-visible={active === 'agents' && motion.agents.opacity > 0}
            >
              <p className="shift-kicker">The overnight investigation</p>
              <h3>Meet the crew.</h3>
              <p>
                Find the boundary that broke, prepare a candidate and check the result against the
                original business rule.
              </p>
              <a className="shift-button" href="#investigation">
                How the agents work →
              </a>
            </div>
            <div
              className="shift-glass"
              style={motion.glass}
              data-visible={motion.glass.opacity > 0}
            >
              <p className="shift-kicker">
                <Mark /> Investigation playbook
              </p>
              {agentNotes.map(([label, note], index) => (
                <div
                  className="shift-note"
                  key={label}
                  style={motion.notes[index]}
                  data-visible={motion.notes[index].opacity > 0}
                >
                  <strong>{label}</strong>
                  <p>{note}</p>
                </div>
              ))}
            </div>
            <div
              id="repair-preview"
              className="shift-copy"
              style={motion.repair}
              data-visible={active === 'repair' && motion.repair.opacity > 0}
            >
              <p className="shift-kicker">
                {evidence.mode} · {evidence.sourceMode}
              </p>
              <h3>A candidate, not a free pass.</h3>
              <p>
                Tirion can propose a live change and SonarQube can evaluate it when configured. This
                recording uses a checked-in patch; its proof is the independent checkout replay, not
                a live provider run.
              </p>
              <a className="shift-button" href="#evidence">
                Inspect the evidence →
              </a>
            </div>
            <div className="shift-tiles">
              {repairTiles.map(([icon, title, detail], index) => (
                <div
                  className="shift-tile"
                  key={title}
                  style={motion.tiles[index]}
                  data-visible={motion.tiles[index].opacity > 0}
                >
                  <span aria-hidden="true">{icon}</span>
                  <div>
                    <strong>{title}</strong>
                    <small>{detail}</small>
                  </div>
                </div>
              ))}
            </div>
            <div className="shift-wire" style={motion.wire} aria-hidden="true" />
            <div
              id="morning-preview"
              className="shift-copy"
              style={motion.morning}
              data-visible={active === 'morning'}
            >
              <p className="shift-kicker">
                {evidence.mode} · {evidence.sourceMode}
              </p>
              <h3>Wake up to the evidence.</h3>
              <p>
                The handover separates application failures from worker recovery and shows what
                still needs verification.
              </p>
              <a className="shift-button" href="#morning">
                Read the full morning chapter →
              </a>
            </div>
            <div
              className="shift-morning"
              style={motion.morning}
              data-visible={motion.morning.opacity > 0}
            >
              {morning}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
