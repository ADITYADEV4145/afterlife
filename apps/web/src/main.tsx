import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope';
import '@fontsource-variable/bricolage-grotesque';
import './styles.css';
import './black-box.css';
import './workspace.css';
import './glass.css';
import './brand.css';
import './observatory.css';
import './dispatch.css';
import { gsap, useWorkspaceMotion } from './motion';
import { CommandMenu, type Command } from './commands';
import { Empty, Icon, MetricHint, Panel, RecordedCount, Status, type IconName } from './ui';
import { BrandMark } from './brand';
import { api, ApiError, subscribeEvents, mergeEvents } from './api/client';
import { observatory } from './api/observatory';
import { installSnapshotFetch, type SnapshotManifest } from './api/snapshot';
import type {
  CampaignExport,
  Candidate,
  Experiment,
  Health,
  Incident,
  Project,
  Receipt,
  Replay,
  Report,
  RepairHistory,
  Run,
  RunEvent,
  Supervisor,
  UniverseComparisonResponse,
} from './api/contract';
import { sample } from './sample';
import { Attention, NightSummary } from './views/overview';

const Activity = lazy(() =>
  import('./views/activity').then(({ Activity }) => ({ default: Activity }))
);
const Agents = lazy(() => import('./views/agents').then(({ Agents }) => ({ default: Agents })));
const Blackout = lazy(() =>
  import('./views/handovers').then(({ Blackout }) => ({ default: Blackout }))
);
const Campaigns = lazy(() =>
  import('./views/campaigns').then(({ Campaigns }) => ({ default: Campaigns }))
);
const CampaignEvidence = lazy(() =>
  import('./views/operations').then(({ CampaignEvidence }) => ({ default: CampaignEvidence }))
);
const Dispatch = lazy(() =>
  import('./views/dispatch').then(({ Dispatch }) => ({ default: Dispatch }))
);
const ShareStudio = lazy(() =>
  import('./views/share-studio').then(({ ShareStudio }) => ({ default: ShareStudio }))
);
const Experiments = lazy(() =>
  import('./views/operations').then(({ Experiments }) => ({ default: Experiments }))
);
const Incidents = lazy(() =>
  import('./views/operations').then(({ Incidents }) => ({ default: Incidents }))
);
const Integrations = lazy(() =>
  import('./views/integrations').then(({ Integrations }) => ({ default: Integrations }))
);
const MorningReport = lazy(() =>
  import('./views/handovers').then(({ MorningReport }) => ({ default: MorningReport }))
);
const Repairs = lazy(() =>
  import('./views/operations').then(({ Repairs }) => ({ default: Repairs }))
);
const AgentTopology = lazy(() => import('./views/topology'));
const ReplayView = lazy(() =>
  import('./views/replay').then(({ ReplayView }) => ({ default: ReplayView }))
);
const ParallelUniverses = lazy(() =>
  import('./views/observatory-evidence').then(({ ParallelUniverses }) => ({
    default: ParallelUniverses,
  }))
);
const RepairHistoryPanel = lazy(() =>
  import('./views/observatory-evidence').then(({ RepairHistory }) => ({ default: RepairHistory }))
);
const CampaignSurvival = lazy(() =>
  import('./views/campaign-survival').then(({ CampaignSurvival }) => ({
    default: CampaignSurvival,
  }))
);
const loadingView = <p role="status">Loading dashboard view…</p>;
type Index = { health: Health; projects: Project[]; runs: Run[] };
type Data = {
  run: Run;
  events: RunEvent[];
  experiments: Experiment[];
  incidents: Incident[];
  candidates: Candidate[];
  repairHistory: RepairHistory | null;
  supervisor: Supervisor | null;
  receipts: Receipt[];
  report: Report | null;
  issues: string[];
};
const nav: { id: string; label: string; icon?: IconName }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'incidents', label: 'Incidents' },
  { id: 'campaigns', label: 'Campaigns', icon: 'clock' },
  { id: 'repairs', label: 'Repairs' },
  { id: 'replay', label: 'Execution Replay' },
  { id: 'agents', label: 'Agent Survival', icon: 'activity' },
  { id: 'topology', label: 'Agent Topology', icon: 'activity' },
  { id: 'experiments', label: 'Experiments' },
  { id: 'events', label: 'Black Box', icon: 'terminal' },
  { id: 'verification', label: 'Verification', icon: 'shield' },
  { id: 'blackout', label: 'Blackout Mode' },
  { id: 'report', label: 'Morning Reports' },
  { id: 'dispatch', label: 'Dispatch', icon: 'arrow' },
  { id: 'share-studio', label: 'Share Studio', icon: 'arrow' },
  { id: 'integrations', label: 'Integrations', icon: 'plug' },
  { id: 'settings', label: 'Settings' },
];
const navGroups = [
  ['Workspace', ['overview', 'incidents', 'campaigns', 'repairs', 'replay', 'agents', 'topology']],
  ['Observability', ['events', 'experiments', 'verification', 'blackout']],
  ['Reporting', ['report', 'dispatch', 'share-studio']],
  ['Administration', ['integrations', 'settings']],
] as const;
const navigationShortcuts: Record<string, string> = {
  o: 'overview',
  i: 'incidents',
  c: 'campaigns',
  r: 'repairs',
  a: 'agents',
  m: 'report',
};
const details = (error: unknown) =>
  error instanceof Error ? error.message : 'The request failed.';

function LocalClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <time className="workspace-clock" dateTime={now.toISOString()}>
      {now.toLocaleTimeString(undefined, {
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      })}
    </time>
  );
}
const emptyData = (run: Run): Data => ({
  run,
  events: [],
  experiments: [],
  incidents: [],
  candidates: [],
  repairHistory: null,
  supervisor: null,
  receipts: [],
  report: null,
  issues: [],
});

function LiveRun({
  initial,
  children,
}: {
  initial: Run;
  children: (data: Data, connection: string, refresh: () => void) => React.ReactNode;
}) {
  const [data, setData] = useState(() => emptyData(initial));
  const [connection, setConnection] = useState('connecting');
  const [refreshCount, refresh] = useState(0);
  useEffect(() => {
    const id = initial.id;
    const controller = new AbortController();
    const signal = controller.signal;
    let unsubscribe: (() => void) | undefined;
    let timer: number | undefined;
    let inFlight = false;
    let queued = false;
    async function read() {
      if (inFlight) {
        queued = true;
        return;
      }
      inFlight = true;
      const issues: string[] = [];
      async function attempt<T>(label: string, request: Promise<T>, fallback: T) {
        try {
          return await request;
        } catch (error) {
          issues.push(label + ': ' + details(error));
          return fallback;
        }
      }
      const [
        run,
        events,
        experiments,
        incidents,
        candidates,
        repairHistory,
        supervisor,
        receipts,
        report,
      ] = await Promise.all([
        attempt('Summary', api.summary(id, signal), initial),
        attempt('Events', api.events(id, undefined, signal), null),
        attempt('Experiments', api.experiments(id, signal), null),
        attempt('Incidents', api.incidents(id, signal), null),
        attempt('Repairs', api.candidates(id, signal), null),
        attempt('Repair history', api.repairHistory(id, signal), null),
        attempt('Worker', api.supervisor(id, signal), null),
        attempt('Recovery receipts', api.receipts(id, signal), null),
        attempt('Morning report', api.report(id, signal), null),
      ]);
      inFlight = false;
      if (signal.aborted) return;
      setData((previous) => ({
        run,
        events: mergeEvents(previous.events, events?.items ?? []).slice(-5000),
        experiments: experiments?.items ?? [],
        incidents: incidents?.items ?? [],
        candidates: candidates?.items ?? [],
        repairHistory,
        supervisor,
        receipts: receipts?.items ?? [],
        report,
        issues,
      }));
      if (
        import.meta.env.VITE_AFTERLIFE_SNAPSHOT !== '1' &&
        import.meta.env.VITE_AFTERLIFE_CAPTURE !== '1' &&
        !unsubscribe &&
        run.mode !== 'recorded_replay'
      ) {
        unsubscribe = subscribeEvents(id, events?.items.at(-1)?.id, {
          status: setConnection,
          onEvent: (event) => {
            setData((previous) => ({
              ...previous,
              events: mergeEvents(previous.events, [event]).slice(-5000),
            }));
            window.clearTimeout(timer);
            timer = window.setTimeout(() => void read(), 300);
          },
        });
      }
      if (queued) {
        queued = false;
        void read();
      }
    }
    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      unsubscribe?.();
    };
  }, [initial, refreshCount]);
  return children(
    data,
    import.meta.env.VITE_AFTERLIFE_SNAPSHOT === '1' || data.run.mode === 'recorded_replay'
      ? 'read only'
      : connection,
    () => refresh((previous) => previous + 1)
  );
}

function App({ snapshot }: { snapshot?: SnapshotManifest['capture'] }) {
  const params = new URLSearchParams(window.location.search);
  const selectedView = params.get('view');
  const view =
    selectedView === 'incident' || nav.some((item) => item.id === selectedView)
      ? selectedView
      : 'overview';
  const isSample = params.get('sample') === '1';
  const content = useRef<HTMLElement>(null);
  const runParam = params.get('run');
  useWorkspaceMotion(content, [view, runParam, isSample], (element) => {
    element.dataset.entranceMotion = 'enabled';
    gsap.fromTo(
      element,
      { y: 4, opacity: 0.72 },
      {
        y: 0,
        opacity: 1,
        duration: 0.22,
        clearProps: 'opacity,transform',
        ease: 'power2.out',
      }
    );
    return () => {
      delete element.dataset.entranceMotion;
    };
  });
  const [index, setIndex] = useState<Index | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignExport[] | null>(null);
  const [campaignError, setCampaignError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [snapshotLinkError, setSnapshotLinkError] = useState('');
  const [retry, setRetry] = useState(0);
  const [startError, setStartError] = useState('');
  const [starting, setStarting] = useState(false);
  const [appearance, setAppearance] = useState(() => localStorage.getItem('afterlife-theme'));
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches
  );
  const theme =
    appearance === 'light' || appearance === 'dark' ? appearance : systemDark ? 'dark' : 'light';
  const toggleTheme = () => setAppearance(theme === 'light' ? 'dark' : 'light');
  const [compact, setCompact] = useState(
    () => localStorage.getItem('afterlife-compact') === 'true'
  );
  const [drawer, setDrawer] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [groups, setGroups] = useState(
    () => new Set((localStorage.getItem('afterlife-groups') ?? '').split(',').filter(Boolean))
  );
  const [recent, setRecent] = useState(() =>
    (localStorage.getItem('afterlife-commands') ?? '').split('\n').filter(Boolean)
  );
  const toggleSidebar = () =>
    window.matchMedia('(max-width: 768px)').matches ? setDrawer(!drawer) : setCompact(!compact);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(preference.matches);
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    if (appearance === 'light' || appearance === 'dark')
      localStorage.setItem('afterlife-theme', appearance);
    localStorage.setItem('afterlife-compact', String(compact));
    localStorage.setItem('afterlife-groups', [...groups].join(','));
  }, [theme, appearance, compact, groups]);

  useEffect(() => {
    if (!snapshot) return;
    const handleSnapshotLink = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      ) {
        return;
      }
      const anchor = event.target.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const url = new URL(anchor.href, window.location.href);
      if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) return;

      event.preventDefault();
      const openedWindow = anchor.hasAttribute('download') ? null : window.open('', '_blank');
      if (openedWindow) openedWindow.opener = null;
      void fetch(url.pathname + url.search)
        .then(async (response) => {
          if (!response.ok) {
            const data: unknown = await response.json().catch(() => undefined);
            const code =
              typeof data === 'object' && data !== null && 'error' in data
                ? String((data as { error: unknown }).error)
                : undefined;
            throw new Error(`HTTP ${response.status}${code === undefined ? '' : `: ${code}`}`);
          }
          return response.blob();
        })
        .then((body) => {
          const objectUrl = URL.createObjectURL(body);
          if (anchor.hasAttribute('download')) {
            const download = document.createElement('a');
            download.href = objectUrl;
            download.download =
              anchor.download || url.pathname.split('/').at(-1) || 'snapshot-artifact';
            document.body.append(download);
            download.click();
            download.remove();
          } else if (openedWindow) {
            openedWindow.location.href = objectUrl;
          } else {
            window.location.assign(objectUrl);
          }
          window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
          setSnapshotLinkError('');
        })
        .catch((error: unknown) => {
          openedWindow?.close();
          setSnapshotLinkError(details(error));
        });
    };
    document.addEventListener('click', handleSnapshotLink);
    return () => document.removeEventListener('click', handleSnapshotLink);
  }, [snapshot]);

  useEffect(() => {
    if (isSample) return;
    const controller = new AbortController();
    const signal = controller.signal;
    Promise.all([api.health(signal), api.projects(signal), api.runs(signal)])
      .then(([health, projects, runs]) => {
        if (!signal.aborted) {
          setIndex({ health, projects: projects.items, runs: runs.items });
          setLoadError('');
        }
      })
      .catch((error: unknown) => {
        if (!signal.aborted) setLoadError(details(error));
      });
    return () => controller.abort();
  }, [isSample, retry]);

  const explicitRun = params.get('run');
  const selected = isSample
    ? sample.run
    : explicitRun
      ? index?.runs.find((item) => item.id === explicitRun)
      : undefined;
  const projectId = selected?.projectId ?? params.get('project') ?? index?.projects[0]?.id;
  const project = isSample
    ? sample.project
    : (index?.projects.find((item) => item.id === projectId) ?? null);
  const initial =
    selected ??
    (!explicitRun && !isSample
      ? index?.runs.find((run) => run.projectId === projectId)
      : undefined);
  const loadCampaigns =
    !isSample &&
    index?.health.localDemoEnabled === true &&
    (view === 'blackout' || view === 'agents');
  useEffect(() => {
    if (!loadCampaigns) return;
    const controller = new AbortController();
    const { signal } = controller;
    void observatory.campaigns(signal).then(
      (data) => {
        if (!signal.aborted) setCampaigns(data);
      },
      (error: unknown) => {
        if (signal.aborted) return;
        setCampaigns([]);
        setCampaignError(
          error instanceof ApiError && error.status === 404
            ? 'The supervised campaign endpoint is unavailable.'
            : 'Could not load supervised campaigns.'
        );
      }
    );
    return () => controller.abort();
  }, [loadCampaigns]);
  const incidentId = params.get('id');
  const eventId = params.get('event') ?? undefined;
  const setEvent = useCallback((id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('event', id);
    window.history.replaceState({}, '', url.href);
  }, []);
  const link = useCallback(
    (next: string, id?: string, runId?: string) => {
      const nextParams = new URLSearchParams({ view: next });
      const targetRun = runId ?? initial?.id;
      if (isSample) nextParams.set('sample', '1');
      else if (targetRun) nextParams.set('run', targetRun);
      else if (projectId) nextParams.set('project', projectId);
      if (id) nextParams.set('id', id);
      return '?' + nextParams;
    },
    [initial, isSample, projectId]
  );
  useEffect(() => {
    let prefix = 0;
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen((open) => !open);
        return;
      }
      if (event.key === 'Escape') setDrawer(false);
      if (
        commandOpen ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        (event.target instanceof Element &&
          event.target.closest('input,select,textarea,[contenteditable]'))
      )
        return;
      if (event.key === '?') setShortcuts(true);
      if (event.key === '/') {
        event.preventDefault();
        const search = document.querySelector<HTMLInputElement>('main input[type="search"]');
        if (search) search.focus();
        else setCommandOpen(true);
      }
      const target = navigationShortcuts[event.key.toLowerCase()];
      if (target && Date.now() - prefix < 900) window.location.assign(link(target));
      prefix = event.key.toLowerCase() === 'g' ? Date.now() : 0;
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [commandOpen, link]);
  async function start(mode: 'live' | 'fixture_test') {
    if (!project || starting || isSample) return;
    setStartError('');
    setStarting(true);
    try {
      const run = await api.startRun({
        mode,
        projectId: project.id,
        idempotencyKey: crypto.randomUUID(),
      });
      window.location.assign('?view=overview&run=' + encodeURIComponent(run.id));
    } catch (error) {
      setStartError(details(error));
      setStarting(false);
    }
  }
  function render(data: Data | null, connection: string, refresh: () => void) {
    const run = data?.run;
    const runCampaign =
      run && campaigns?.find(({ workers }) => workers.some(({ runId }) => runId === run.id));
    const runCampaignId =
      typeof runCampaign?.campaign.id === 'string' ? runCampaign.campaign.id : undefined;
    const campaignStatus = runCampaign?.campaign.status;
    const terminalCampaignStatus =
      campaignStatus === 'completed' ||
      campaignStatus === 'cancelled' ||
      campaignStatus === 'failed'
        ? campaignStatus
        : undefined;
    const mode = isSample
      ? 'SAMPLE FIXTURE'
      : view === 'replay' || run?.mode === 'recorded_replay'
        ? 'RECORDED REPLAY'
        : run?.mode === 'fixture_test'
          ? 'TEST FIXTURE'
          : connection === 'error'
            ? 'DISCONNECTED'
            : index && !loadError
              ? 'LIVE'
              : 'UNAVAILABLE';
    const artifact = (id: string, runId = run?.id) =>
      isSample
        ? sample.artifacts[id]
          ? 'data:text/plain;charset=utf-8,' + encodeURIComponent(sample.artifacts[id])
          : undefined
        : runId
          ? api.artifactUrl(runId, id)
          : undefined;
    const readArtifact = async (id: string) => {
      if (isSample && sample.artifacts[id]) return sample.artifacts[id];
      const url = artifact(id);
      if (!url) throw new Error('No artifact recorded.');
      const res = await fetch(`${url}?format=diff`);
      if (!res.ok || !res.body) throw new Error('Artifact unavailable.');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let bytes = 0;
      let value = '';
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          bytes += chunk.value.length;
          if (bytes > 256000) throw new Error('Artifact exceeds inline limit.');
          value += decoder.decode(chunk.value, { stream: true });
        }
        return value + decoder.decode();
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    };
    const incident =
      data?.incidents.find((item) => item.id === incidentId) ??
      (!incidentId ? data?.incidents[0] : undefined);
    const commands: Command[] = [
      ...nav.map((item) => ({
        label: item.label,
        group: 'Navigate',
        run: () => window.location.assign(link(item.id)),
      })),
      ...(data?.incidents ?? []).map((item) => ({
        label: item.title,
        group: 'Incident',
        run: () => window.location.assign(link('incidents', item.id)),
      })),
      ...(data?.candidates ?? []).map((item) => ({
        label: item.title,
        group: 'Repair',
        run: () => window.location.assign(link('repairs', item.id)),
      })),
      ...(isSample ? [sample.run] : (index?.runs ?? [])).map((item) => ({
        label: item.id,
        group: 'Campaign',
        run: () =>
          window.location.assign(
            isSample
              ? link('campaigns', item.id)
              : '?view=campaigns&run=' + encodeURIComponent(item.id)
          ),
      })),
      {
        label: 'Open repository settings',
        group: 'Workspace',
        run: () => window.location.assign(link('settings')),
      },
      {
        label: 'Configure a campaign',
        group: 'Workspace',
        run: () => window.location.assign(link('campaigns', 'new')),
      },
      {
        label: 'Change theme',
        group: 'Workspace',
        run: toggleTheme,
      },
      { label: 'Toggle sidebar', group: 'Workspace', run: toggleSidebar },
      { label: 'Keyboard shortcuts', group: 'Workspace', run: () => setShortcuts(true) },
      {
        label: 'Copy current link',
        group: 'Workspace',
        run: () => {
          void navigator.clipboard?.writeText(window.location.href).catch(() => undefined);
        },
      },
    ];
    const recentCommands = recent.flatMap((label) => {
      const command = commands.find((entry) => entry.label === label);
      return command ? [{ ...command, group: 'Recent' }] : [];
    });
    const remember = (command: Command) => ({
      ...command,
      run: () => {
        const next = [command.label, ...recent.filter((label) => label !== command.label)].slice(
          0,
          4
        );
        localStorage.setItem('afterlife-commands', next.join('\n'));
        setRecent(next);
        command.run();
      },
    });
    return (
      <div className="shell" data-compact={compact} data-drawer={drawer}>
        <a href="#content" className="skip-link">
          Skip to content
        </a>
        <aside className="sidebar">
          <a className="brand" href={link('overview')}>
            <BrandMark size={30} />
            <span className="nav-label brand-wordmark">AFTERLIFE</span>
            <small className="nav-label recorder-brand-caption">Recovery workspace</small>
          </a>
          <a className="sidebar-context" href={link('settings')}>
            {project?.name ?? 'No repository connected'}
          </a>
          <button
            className="sidebar-search"
            aria-label="Open command menu"
            onClick={() => setCommandOpen(true)}
          >
            <Icon name="terminal" />
            <span className="nav-label">Search</span>
            <kbd className="nav-label">⌘ K</kbd>
          </button>
          <nav className="nav" aria-label="Mission control">
            {navGroups.map(([group, ids]) => (
              <details
                className="nav-group"
                key={group}
                open={!groups.has(group) || ids.some((id) => id === view)}
              >
                <summary
                  onClick={(event) => {
                    event.preventDefault();
                    setGroups((previous) => {
                      const next = new Set(previous);
                      if (next.has(group)) next.delete(group);
                      else next.add(group);
                      return next;
                    });
                  }}
                >
                  {group}
                </summary>
                {nav
                  .filter((item) => ids.some((id) => item.id === id))
                  .map((item) => (
                    <a
                      key={item.id}
                      href={link(item.id)}
                      className={`nav-item ${view === item.id ? 'active' : ''}`}
                      aria-current={view === item.id ? 'page' : undefined}
                      aria-label={item.label}
                      title={compact ? item.label : undefined}
                    >
                      <Icon name={item.icon ?? (item.id as IconName)} />
                      <span className="nav-label">{item.label}</span>
                    </a>
                  ))}
              </details>
            ))}
          </nav>
        </aside>
        {drawer && (
          <button
            className="mobile-scrim"
            aria-label="Close navigation"
            onClick={() => setDrawer(false)}
          />
        )}
        <div className="workspace">
          <header className="topbar">
            <div className="row">
              <button
                className="topbar-action"
                aria-label="Toggle navigation"
                onClick={toggleSidebar}
              >
                <Icon name="menu" />
              </button>
              <div className="topbar-context" aria-label="Workspace breadcrumb">
                {project?.name ?? 'Workspace'} /{' '}
                <strong>
                  {view === 'incident'
                    ? 'Incident detail'
                    : nav.find((item) => item.id === view)?.label}
                </strong>
              </div>
            </div>
            <div className="row">
              <Status
                className={mode.includes('FIXTURE') ? 'mode-badge fixture-mode' : 'mode-badge'}
                value={
                  isSample
                    ? 'warning'
                    : ['UNAVAILABLE', 'DISCONNECTED'].includes(mode)
                      ? 'offline'
                      : mode === 'LIVE'
                        ? 'active'
                        : 'unknown'
                }
                label={mode}
              />
              <Status
                value={connection}
                label={
                  isSample
                    ? 'Sample · no stream'
                    : connection === 'error'
                      ? 'Disconnected · retrying'
                      : connection === 'open'
                        ? 'Stream connected'
                        : connection
                }
              />
              <button
                className="topbar-action"
                aria-label="Search workspace"
                onClick={() => setCommandOpen(true)}
              >
                <Icon name="terminal" />
              </button>
              <button
                className="topbar-action"
                aria-label={theme === 'light' ? 'Dark appearance' : 'Light appearance'}
                onClick={toggleTheme}
              >
                <Icon name={theme === 'light' ? 'moon' : 'sun'} />
              </button>
            </div>
            <a href={isSample ? '?view=overview' : '?sample=1&view=overview'}>
              {isSample ? 'Return to live' : 'Open sample'}
            </a>
          </header>
          <div className="observatory-context row">
            {!isSample && !!index?.projects.length && (
              <label>
                Repository{' '}
                <select
                  value={projectId ?? ''}
                  onChange={(event) => {
                    window.location.assign(
                      '?' + new URLSearchParams({ view: 'overview', project: event.target.value })
                    );
                  }}
                >
                  {index.projects.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Campaign{' '}
              <select
                value={run?.id ?? ''}
                disabled={isSample || !index?.runs.length}
                onChange={(event) => {
                  window.location.assign(
                    link(
                      view === 'incident' ? 'incidents' : (view ?? 'overview'),
                      undefined,
                      event.target.value
                    )
                  );
                }}
              >
                {isSample ? (
                  <option value={sample.run.id}>Sample checkout</option>
                ) : (
                  <>
                    {!run && <option value="">No campaign selected</option>}
                    {index?.runs
                      .filter((item) => item.projectId === projectId)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.status} · {item.mode.toUpperCase()} · {item.id}
                        </option>
                      ))}
                  </>
                )}
              </select>
            </label>
            <LocalClock />
          </div>
          <main id="content" className="content" data-recorder-view={view} ref={content}>
            {isSample && (
              <div className="notice">
                <strong>Sample fixture</strong> · Illustrative evidence only. No live execution,
                supervisor or sponsor connection.
              </div>
            )}
            {snapshot && (
              <div className="notice" role="note">
                <strong>Read-only snapshot</strong> · FIXTURE_TEST · recorded local KILL ALL AGENTS
                run 7b87d804, captured{' '}
                <time dateTime={snapshot.capturedAt}>
                  {new Date(snapshot.capturedAt).toLocaleString()}
                </time>
                . Live campaigns and KILL ALL AGENTS are disabled here.{' '}
                <a href="https://github.com/ADITYADEV4145/afterlife#run-the-dashboard-locally">
                  Run it locally
                </a>{' '}
                ·{' '}
                <a href={`?view=blackout&run=${encodeURIComponent(snapshot.runId)}`}>
                  View recovery
                </a>
              </div>
            )}
            {snapshot && snapshotLinkError && (
              <div className="notice" role="alert">
                <strong>Snapshot artifact unavailable.</strong> {snapshotLinkError}
              </div>
            )}
            {!isSample && loadError && (
              <div className="notice" role="alert">
                <strong>Backend unavailable.</strong> {loadError} Start the local AFTERLIFE API,
                then <button onClick={() => setRetry(retry + 1)}>Retry</button>.
              </div>
            )}
            {!isSample && !index && !loadError && <p role="status">Connecting to the local API…</p>}
            {view === 'overview' && (
              <>
                <header className="page-head">
                  <div>
                    <p className="recorder-kicker">Run telemetry</p>
                    <h1>Mission control</h1>
                    <p className="muted">
                      {project ? (
                        <>
                          {project.name} · <code>{run?.revision ?? 'No revision reported'}</code>
                        </>
                      ) : (
                        'Select a repository to inspect its reliability evidence.'
                      )}
                    </p>
                  </div>
                  <div className="row">
                    <a className="button" href={link('campaigns')}>
                      Campaigns
                    </a>
                    <a className="button primary-action" href={link('campaigns', 'new')}>
                      Configure campaign
                    </a>
                  </div>
                </header>
                {run && <NightSummary run={run} mode={mode} sample={isSample} />}
                <dl className="operational-summary">
                  {(
                    [
                      ['Campaign', run?.status, 'Recorded execution status of the selected run.'],
                      [
                        'Runtime',
                        run?.elapsedMs == null ? null : `${(run.elapsedMs / 1000).toFixed(1)} s`,
                        'Time from run creation to the recorded workflow finish.',
                      ],
                      [
                        'Scenarios',
                        run?.metrics.experimentsCompleted,
                        'Number of completed experiment cases.',
                      ],
                      [
                        'Failure groups',
                        run?.metrics.confirmedFailures,
                        'Number of distinct recorded application failure groups.',
                      ],
                      [
                        'Verified repairs',
                        run?.metrics.verifiedRepairs,
                        'Number of candidates with a verified verdict on this run.',
                      ],
                      [
                        'Review decisions',
                        run?.metrics.unresolvedDecisions,
                        'Number of candidates with a pending or inconclusive verdict on this run.',
                      ],
                    ] as const
                  ).map(([label, value, definition]) => (
                    <div
                      key={label}
                      data-critical={label === 'Failure groups' && Number(value) > 0}
                    >
                      <dt>
                        <MetricHint definition={definition}>{label}</MetricHint>
                      </dt>
                      <dd>
                        {typeof value === 'number' ? (
                          <RecordedCount
                            key={run?.id}
                            value={value}
                            animate={!isSample && run?.mode !== 'recorded_replay'}
                          />
                        ) : (
                          <span
                            className={label === 'Runtime' && value !== null ? 'mono' : undefined}
                          >
                            {value ?? 'Not reported'}
                          </span>
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
                {!data ? (
                  <Empty
                    title={
                      explicitRun
                        ? 'Selected run unavailable'
                        : index
                          ? 'No runs recorded'
                          : 'Run history unavailable'
                    }
                  >
                    {!index
                      ? 'A running local API is needed for live execution.'
                      : 'Register an approved project and start a run from Settings.'}{' '}
                    <a href={link('settings')}>Open Settings</a>
                  </Empty>
                ) : (
                  <>
                    <Suspense fallback={<p role="status">Loading Execution Signal…</p>}>
                      <Activity
                        key={run?.id}
                        compact
                        events={data.events}
                        artifact={artifact}
                        startedAt={run?.startedAt}
                        initialId={eventId}
                      />
                    </Suspense>
                    <Attention
                      incidents={data.incidents}
                      experiments={data.experiments}
                      link={link}
                    />
                    <div className="overview-context">
                      <span>
                        Agent activity: {run?.currentAgent ?? 'No current agent reported'}
                      </span>
                      <nav aria-label="Campaign evidence">
                        <a href={link('agents')}>Agents</a>
                        <a href={link('events')}>Event log</a>
                        <a href={link('blackout')}>Recovery</a>
                        <a href={link('integrations')}>Integrations</a>
                      </nav>
                    </div>
                  </>
                )}
              </>
            )}
            {data?.issues.length ? (
              <details className="notice">
                <summary>Some evidence is unavailable ({data.issues.length})</summary>
                <ul>
                  {data.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              </details>
            ) : null}
            {view === 'experiments' && (
              <Suspense fallback={loadingView}>
                <Experiments experiments={data?.experiments ?? []} link={link} />
              </Suspense>
            )}
            {view === 'campaigns' && (
              <Suspense fallback={loadingView}>
                <Campaigns
                  runs={isSample ? [sample.run] : (index?.runs ?? [])}
                  projects={isSample ? [sample.project] : (index?.projects ?? [])}
                  project={project}
                  current={run}
                  selectedId={incidentId}
                  sample={isSample}
                  canStart={index?.health.runCreationEnabled !== false}
                  starting={starting}
                  error={startError}
                  link={link}
                  start={start}
                />
                {run && project && incidentId !== 'new' && (
                  <CampaignEvidence run={run} project={project} link={link} />
                )}
              </Suspense>
            )}
            {view === 'events' && (
              <>
                <header className="page-head">
                  <div>
                    <h1>Black Box</h1>
                    <p>Inspect the retained evidence stream and export a sanitized event index.</p>
                  </div>
                </header>
                <Suspense fallback={loadingView}>
                  <Activity
                    key={run?.id}
                    events={data?.events ?? []}
                    initialId={eventId ?? incidentId}
                    artifact={artifact}
                    startedAt={run?.startedAt}
                  />
                </Suspense>
              </>
            )}
            {(view === 'incidents' || view === 'incident') && (
              <Suspense fallback={loadingView}>
                <Incidents
                  incidents={data?.incidents ?? []}
                  link={link}
                  selectedId={incidentId}
                  artifact={artifact}
                  fullPage={view === 'incident'}
                  events={data?.events ?? []}
                />
              </Suspense>
            )}
            {(view === 'repairs' || view === 'verification') && (
              <>
                {view === 'repairs' && run && (
                  <Suspense fallback={<p role="status">Loading repair history view…</p>}>
                    <RepairHistoryPanel
                      key={run.id}
                      history={data?.repairHistory ?? null}
                      isSample={isSample}
                    />
                  </Suspense>
                )}
                <Suspense fallback={loadingView}>
                  <Repairs
                    candidates={data?.candidates ?? []}
                    selectedId={incidentId}
                    link={link}
                    artifact={artifact}
                    readArtifact={readArtifact}
                  />
                </Suspense>
              </>
            )}
            {view === 'replay' && run && (
              <Suspense fallback={<p role="status">Loading universe comparison…</p>}>
                <ParallelUniverses key={run.id} id={run.id} isSample={isSample} />
              </Suspense>
            )}
            {view === 'replay' &&
              (run && incident ? (
                <Recording
                  key={run.id + incident.id}
                  runId={run.id}
                  incident={incident}
                  eventId={eventId}
                  onEvent={setEvent}
                  artifact={artifact}
                  isSample={isSample}
                />
              ) : (
                <Empty title="Recording unavailable">
                  Select an incident with persisted evidence.{' '}
                  <a href={link('incidents')}>Open Incidents</a>
                </Empty>
              ))}
            {view === 'blackout' && (
              <>
                {!isSample && index?.health.localDemoEnabled && (
                  <Suspense fallback={<p role="status">Loading campaign controls…</p>}>
                    <CampaignSurvival
                      key={run?.id}
                      enabled
                      campaigns={campaigns}
                      campaignError={campaignError}
                      runCampaignId={runCampaignId}
                      recoveryLink={(runId) => link('blackout', undefined, runId)}
                    />
                  </Suspense>
                )}
                <Suspense fallback={loadingView}>
                  <WorkerControl
                    key={run?.id ?? 'none'}
                    run={run}
                    supervisor={data?.supervisor ?? null}
                    receipts={data?.receipts ?? []}
                    events={isSample ? [] : (data?.events ?? [])}
                    experiments={data?.experiments ?? []}
                    terminalCampaignStatus={terminalCampaignStatus}
                    allowed={!isSample && !!index?.health.localDemoEnabled}
                    refresh={refresh}
                  />
                </Suspense>
              </>
            )}
            {view === 'report' && (
              <Suspense fallback={loadingView}>
                <MorningReport
                  report={data?.report ?? null}
                  artifact={artifact}
                  source={mode}
                  events={data?.events ?? []}
                  candidates={data?.candidates ?? []}
                  link={link}
                />
              </Suspense>
            )}
            {view === 'topology' && (
              <Suspense fallback={<p role="status">Loading agent topology…</p>}>
                <AgentTopology run={run ?? null} artifact={artifact} />
              </Suspense>
            )}
            {view === 'agents' && (
              <>
                <Suspense fallback={<p role="status">Loading campaign controls…</p>}>
                  <CampaignSurvival
                    key={run?.id}
                    enabled={!isSample && index?.health.localDemoEnabled === true}
                    campaigns={campaigns}
                    campaignError={campaignError}
                    runCampaignId={runCampaignId}
                    recoveryLink={(runId) => link('blackout', undefined, runId)}
                  />
                </Suspense>
                <Suspense fallback={loadingView}>
                  <Agents
                    run={run}
                    supervisor={data?.supervisor ?? null}
                    selectedId={incidentId}
                    link={link}
                  />
                </Suspense>
              </>
            )}
            {view === 'integrations' && (
              <Suspense fallback={loadingView}>
                <Integrations run={run} sample={isSample} link={link} />
              </Suspense>
            )}
            {view === 'dispatch' && (
              <Suspense fallback={loadingView}>
                <Dispatch
                  report={data?.report ?? null}
                  isSample={isSample}
                  mode={run?.mode ?? 'live'}
                />
              </Suspense>
            )}
            {view === 'share-studio' && (
              <Suspense fallback={loadingView}>
                <ShareStudio
                  key={run?.id}
                  run={run}
                  runs={isSample ? [sample.run] : (index?.runs ?? [])}
                  report={data?.report ?? null}
                  isSample={isSample}
                  sampleReplay={
                    isSample
                      ? sample.replay.find((item) => item.incidentId === data?.report?.incident?.id)
                      : undefined
                  }
                  campaignLink={(id) => link('share-studio', undefined, id)}
                />
              </Suspense>
            )}
            {view === 'settings' && (
              <>
                <header className="page-head">
                  <h1>Settings</h1>
                </header>
                <Panel title="Control plane readiness">
                  <dl className="readiness-list">
                    <div>
                      <dt>API</dt>
                      <dd>
                        {isSample
                          ? 'Not contacted in sample mode'
                          : index
                            ? index.health.status
                            : loadError
                              ? 'Unavailable'
                              : 'Connecting'}
                      </dd>
                    </div>
                    <div>
                      <dt>Local Blackout demo</dt>
                      <dd>
                        {!isSample && index?.health.localDemoEnabled
                          ? 'Enabled by supervisor API'
                          : 'Not enabled'}
                      </dd>
                    </div>
                    <div>
                      <dt>Omega worker</dt>
                      <dd>
                        {isSample
                          ? 'Unavailable in sample mode'
                          : (data?.supervisor?.status ?? 'Unavailable')}
                      </dd>
                    </div>
                    <div>
                      <dt>Tirion</dt>
                      <dd>
                        {isSample
                          ? 'Unavailable in sample mode'
                          : (run?.integrations.tirion ?? 'Unavailable')}
                      </dd>
                    </div>
                    <div>
                      <dt>SonarQube</dt>
                      <dd>
                        {isSample
                          ? 'Unavailable in sample mode'
                          : (run?.integrations.sonar ?? 'unknown')}
                      </dd>
                    </div>
                  </dl>
                </Panel>
                <Panel title="Project and run">
                  {isSample ? (
                    <p>
                      Sample mode is read-only. <a href="?view=settings">Open live settings</a>.
                    </p>
                  ) : !index ? (
                    <p>Connect to the local API to load registered projects.</p>
                  ) : (
                    <div className="stack">
                      <label>
                        Project{' '}
                        <select
                          value={project?.id ?? ''}
                          onChange={(event) =>
                            window.location.assign(
                              '?view=settings&project=' + encodeURIComponent(event.target.value)
                            )
                          }
                        >
                          {index.projects.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Run{' '}
                        <select
                          value={run?.id ?? ''}
                          onChange={(event) =>
                            window.location.assign(
                              event.target.value
                                ? '?view=overview&run=' + encodeURIComponent(event.target.value)
                                : '?view=settings&project=' + encodeURIComponent(project?.id ?? '')
                            )
                          }
                        >
                          <option value="">Select a run</option>
                          {index.runs
                            .filter((item) => item.projectId === project?.id)
                            .map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.id} · {item.mode}
                              </option>
                            ))}
                        </select>
                      </label>
                      {index.health.runCreationEnabled === false ? (
                        <p>
                          API run creation is unavailable. Start a registered campaign from the CLI.
                        </p>
                      ) : (
                        <div className="row">
                          <button
                            disabled={!project || starting}
                            onClick={() => void start('live')}
                          >
                            Start live experiment
                          </button>
                          <button
                            disabled={!project || starting}
                            onClick={() => void start('fixture_test')}
                          >
                            Start approved fixture run
                          </button>
                        </div>
                      )}
                      {startError && <p role="alert">{startError}</p>}
                    </div>
                  )}
                </Panel>
              </>
            )}
          </main>
        </div>
        {commandOpen && (
          <CommandMenu
            commands={[...recentCommands, ...commands].map(remember)}
            onClose={() => setCommandOpen(false)}
          />
        )}
        {shortcuts && (
          <CommandMenu
            commands={Object.entries(navigationShortcuts).map(([key, target]) => ({
              label: nav.find((item) => item.id === target)?.label ?? target,
              group: `G then ${key.toUpperCase()}`,
              run: () => window.location.assign(link(target)),
            }))}
            onClose={() => setShortcuts(false)}
          />
        )}
      </div>
    );
  }
  if (isSample)
    return render({ ...sample, repairHistory: null, issues: [] }, 'sample', () => undefined);
  if (!initial)
    return render(
      null,
      index && !loadError ? 'API connected · no stream' : 'API unavailable',
      () => undefined
    );
  return (
    <LiveRun key={initial.id} initial={initial}>
      {render}
    </LiveRun>
  );
}

function WorkerControl({
  run,
  supervisor,
  receipts,
  events,
  experiments,
  terminalCampaignStatus,
  allowed,
  refresh,
}: {
  run?: Run;
  supervisor: Supervisor | null;
  receipts: Receipt[];
  events: RunEvent[];
  experiments: Experiment[];
  terminalCampaignStatus?: 'completed' | 'cancelled' | 'failed';
  allowed: boolean;
  refresh: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canMutate = !!(
    allowed &&
    run &&
    run.mode !== 'recorded_replay' &&
    supervisor?.enabled &&
    supervisor.runId === run.id &&
    supervisor.workerId
  );
  async function action(kind: 'interrupt' | 'restore') {
    if (!canMutate || !run || !supervisor?.workerId || pending) return;
    setPending(true);
    setError(null);
    try {
      await api.blackout(run.id, kind, {
        workerId: supervisor.workerId,
        idempotencyKey: crypto.randomUUID(),
      });
    } catch (failure) {
      setError(details(failure));
    } finally {
      refresh();
      setPending(false);
    }
  }
  return (
    <Blackout
      run={run}
      events={events}
      experiments={experiments}
      terminalCampaignStatus={terminalCampaignStatus}
      supervisor={supervisor}
      receipts={receipts}
      canMutate={canMutate}
      action={(kind) => void action(kind)}
      error={error}
      pending={pending}
    />
  );
}

function Recording({
  runId,
  incident,
  eventId,
  onEvent,
  artifact,
  isSample,
}: {
  runId: string;
  incident: Incident;
  eventId?: string;
  onEvent: (id: string) => void;
  artifact: (id: string) => string | undefined;
  isSample: boolean;
}) {
  const [recording, setRecording] = useState<Replay | null>(null);
  const [universeResult, setUniverseResult] = useState<{
    runId: string;
    response: UniverseComparisonResponse;
  } | null>(null);
  const universes = !isSample && universeResult?.runId === runId ? universeResult.response : null;
  const [error, setError] = useState('');
  useEffect(() => {
    if (isSample) return;
    const controller = new AbortController();
    api
      .replay(runId, incident.id, controller.signal)
      .then(setRecording)
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(details(failure));
      });
    api
      .universes(runId, controller.signal)
      .then((response) => setUniverseResult({ runId, response }))
      .catch(() => undefined);
    return () => controller.abort();
  }, [runId, incident.id, isSample]);
  const replay = isSample
    ? sample.replay.find((item) => item.incidentId === incident.id)
    : recording;
  if (!replay)
    return (
      <Empty title={error ? 'Recording unavailable' : 'Loading recording'}>
        {error || 'Waiting for persisted frames.'}
      </Empty>
    );
  return (
    <Suspense fallback={<p role="status">Loading replay view…</p>}>
      <ReplayView
        incident={incident}
        replay={replay}
        universes={universes}
        eventId={eventId}
        onEvent={onEvent}
        artifact={artifact}
        newRunHref="?view=settings"
      />
    </Suspense>
  );
}

const root = createRoot(document.getElementById('root')!);

async function mount() {
  if (import.meta.env.VITE_AFTERLIFE_SNAPSHOT !== '1') {
    root.render(<App />);
    return;
  }

  try {
    const response = await fetch('/snapshot/manifest.json');
    if (!response.ok) throw new Error(`Manifest request failed (${response.status}).`);
    const manifest = (await response.json()) as SnapshotManifest;
    installSnapshotFetch(manifest);
    root.render(<App snapshot={manifest.capture} />);
  } catch (error) {
    root.render(
      <main className="content">
        <div className="notice" role="alert">
          <strong>Snapshot unavailable.</strong>{' '}
          {error instanceof Error ? error.message : String(error)}
        </div>
      </main>
    );
  }
}

void mount();
