import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { observatory } from '../api/observatory';
import type { CampaignKillPreview } from '../api/contract';

export function CampaignSurvival({
  enabled,
  recoveryLink,
}: {
  enabled: boolean;
  recoveryLink?: (runId: string) => string;
}) {
  const [ids, setIds] = useState<string[] | null>(null);
  const [id, setId] = useState('');
  const [workers, setWorkers] = useState<CampaignKillPreview | null>(null);
  const [confirmed, setConfirmed] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [affected, setAffected] = useState<string[]>([]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void observatory.campaigns(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted)
          setIds(
            data.flatMap(({ campaign }) => (typeof campaign.id === 'string' ? [campaign.id] : []))
          );
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setIds([]);
          setNotice(
            error instanceof ApiError && error.status === 404
              ? 'The supervised campaign endpoint is unavailable.'
              : 'Could not load supervised campaigns.'
          );
        }
      }
    );
    return () => controller.abort();
  }, [enabled]);

  async function review() {
    setBusy(true);
    setNotice('');
    setAffected([]);
    setWorkers(null);
    setConfirmed('');
    setAck(false);
    try {
      await observatory.campaign(id);
      setWorkers(await observatory.preview(id));
    } catch {
      setNotice('Could not load the campaign and current worker preview.');
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!enabled || busy || !workers?.length || !ack || confirmed !== id) return;
    setBusy(true);
    setWorkers(null);
    try {
      const result = await observatory.kill(
        id,
        confirmed,
        workers.map((worker) => worker.id)
      );
      setNotice(
        `Command acknowledged (202): ${result.id} · ${result.status}. This does not confirm recovery.`
      );
      setAffected([...new Set(workers.map(({ runId }) => runId))]);
    } catch (error) {
      setNotice(
        error instanceof ApiError && error.status === 409
          ? 'The preview is stale (409). Review the current workers and confirm again.'
          : 'Command acknowledgement unavailable. Check campaign evidence before trying again.'
      );
    } finally {
      setBusy(false);
      setConfirmed('');
      setAck(false);
    }
  }

  return (
    <section className="panel observatory-panel stack" aria-labelledby="supervised-campaign">
      <h2 id="supervised-campaign">Supervised campaign</h2>
      {!enabled ? (
        <p>Campaign interruption is unavailable without an enabled local demo.</p>
      ) : (
        <>
          {ids === null && <p role="status">Loading supervised campaigns…</p>}
          {ids?.length === 0 && !notice && <p>No supervised campaigns recorded.</p>}
          {!!ids?.length && (
            <div className="row">
              <label>
                Local supervisor campaign{' '}
                <select
                  value={id}
                  disabled={busy}
                  onChange={(event) => {
                    setId(event.target.value);
                    setWorkers(null);
                    setConfirmed('');
                    setAck(false);
                    setNotice('');
                    setAffected([]);
                  }}
                >
                  <option value="">Select campaign</option>
                  {ids.map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
              <button disabled={!id || busy} onClick={() => void review()}>
                Review workers
              </button>
            </div>
          )}
          {workers &&
            (workers.length ? (
              <form
                className="stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <h3>Workers that will be affected</h3>
                <ul>
                  {workers.map((worker) => (
                    <li key={worker.id}>
                      {worker.role} · PID {worker.pid} · {worker.phase} · run{' '}
                      <code>{worker.runId}</code> · worker <code>{worker.id}</code>
                    </li>
                  ))}
                </ul>
                <label>
                  <input
                    type="checkbox"
                    checked={ack}
                    onChange={(event) => setAck(event.target.checked)}
                  />{' '}
                  I confirm these workers should be interrupted.
                </label>
                <label>
                  Type campaign ID <code>{id}</code>{' '}
                  <input
                    value={confirmed}
                    onChange={(event) => setConfirmed(event.target.value)}
                    autoComplete="off"
                  />
                </label>
                <button type="submit" disabled={!ack || confirmed !== id || busy}>
                  KILL ALL AGENTS
                </button>
              </form>
            ) : (
              <p>No signalable workers were returned. No command can be submitted.</p>
            ))}
          {busy && <p role="status">Waiting for the local API…</p>}
          {notice && <p role="status">{notice}</p>}
          {recoveryLink &&
            affected.map((runId) => (
              <a key={runId} href={recoveryLink(runId)}>
                Inspect recorded recovery for {runId}
              </a>
            ))}
        </>
      )}
    </section>
  );
}
