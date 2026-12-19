import { useState } from 'react';
import type { Project, Run } from '../api/contract';
import { Empty, Panel, Status } from '../ui';

export function Campaigns({
  runs,
  projects,
  project,
  current,
  selectedId,
  sample,
  canStart,
  starting,
  error,
  link,
  start,
}: {
  runs: Run[];
  projects: Project[];
  project: Project | null;
  current?: Run;
  selectedId: string | null;
  sample: boolean;
  canStart: boolean;
  starting: boolean;
  error: string;
  link: (view: string, id?: string) => string;
  start: (mode: 'live' | 'fixture_test') => Promise<void>;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [mode, setMode] = useState<'live' | 'fixture_test'>('fixture_test');
  return (
    <div className="stack">
      <header className="page-head">
        <div>
          <h1>Campaigns</h1>
          <p>Review campaign history and configure an approved run.</p>
        </div>
        <a className="button" href={link('campaigns', selectedId === 'new' ? undefined : 'new')}>
          {selectedId === 'new' ? 'Back to campaigns' : 'Configure campaign'}
        </a>
      </header>
      {selectedId === 'new' && (
        <Panel title="Campaign configuration">
          <form
            className="campaign-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (confirmed && project && !sample && canStart && !starting) void start(mode);
            }}
          >
            <p>Only projects registered by the local control plane are selectable.</p>
            <label className="filter-field">
              Repository
              <select
                disabled={sample || !projects.length}
                value={project?.id ?? ''}
                onChange={(event) =>
                  window.location.assign(
                    '?view=campaigns&id=new&project=' + encodeURIComponent(event.target.value)
                  )
                }
              >
                {!projects.length && <option value="">No approved repository</option>}
                {projects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field">
              Execution mode
              <select
                value={mode}
                onChange={(event) => {
                  setConfirmed(false);
                  setMode(event.target.value === 'live' ? 'live' : 'fixture_test');
                }}
              >
                <option value="fixture_test">Approved fixture</option>
                <option value="live">Live</option>
              </select>
            </label>
            <p className="muted">
              Workflow, invariants, duration, schedule, budget, limits and delivery settings are not
              exposed by the current API.
            </p>
            <label>
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                disabled={sample || !project || !canStart}
              />{' '}
              Confirm this repository is authorized for {mode === 'live' ? 'live' : 'fixture'}{' '}
              execution.
            </label>
            <button
              disabled={!confirmed || !project || sample || !canStart || starting}
              type="submit"
            >
              {starting ? 'Starting campaign…' : 'Start campaign'}
            </button>
            {sample && <p className="muted">Sample mode is read-only.</p>}
            {!sample && !canStart && (
              <p>API run creation is unavailable. Start a registered campaign from the CLI.</p>
            )}
            {error && <p role="alert">{error}</p>}
          </form>
        </Panel>
      )}
      {runs.length ? (
        <div className="table-scroll campaign-list">
          <table>
            <thead>
              <tr>
                <th>Campaign</th>
                <th>Repository</th>
                <th>Outcome</th>
                <th>Started</th>
                <th>Runtime</th>
                <th>Scenarios</th>
                <th>Incidents</th>
                <th>Verified repairs</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((item) => (
                <tr key={item.id} data-selected={item.id === current?.id}>
                  <td>
                    <a
                      href={
                        sample
                          ? link('overview')
                          : '?view=overview&run=' + encodeURIComponent(item.id)
                      }
                    >
                      {item.id}
                    </a>
                  </td>
                  <td>
                    {projects.find((entry) => entry.id === item.projectId)?.name ?? item.projectId}
                  </td>
                  <td>
                    <Status value={item.status} />
                  </td>
                  <td>
                    <time dateTime={item.startedAt}>{item.startedAt.slice(0, 10)}</time>
                  </td>
                  <td>
                    {item.elapsedMs == null
                      ? 'Not reported'
                      : `${(item.elapsedMs / 1000).toFixed(1)} s`}
                  </td>
                  <td>{item.metrics.experimentsCompleted ?? 'Not reported'}</td>
                  <td>{item.metrics.confirmedFailures ?? 'Not reported'}</td>
                  <td>{item.metrics.verifiedRepairs ?? 'Not reported'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty title="No campaigns recorded">
          Register an approved project in <a href={link('settings')}>Settings</a>.
        </Empty>
      )}
    </div>
  );
}
