import { useEffect, useState } from 'react';
import type { Handover, ReportPrivacy } from '../api/contract';
import { Panel } from '../ui';

type Share = { id: string; expiresAt: string; visibility: ReportPrivacy };
const endpoint = '/api/v1/dispatch/shares';

export function DispatchShares({
  report,
  isSample,
  runId,
}: {
  report: Handover;
  isSample: boolean;
  runId: string;
}) {
  const [visibility, setVisibility] = useState<ReportPrivacy>('TEAM');
  const [hours, setHours] = useState(24);
  const [links, setLinks] = useState<Share[]>([]);
  const [issuedPaths, setIssuedPaths] = useState<Record<string, string>>({});
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(!isSample);

  useEffect(() => {
    if (isSample) return;
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Share list unavailable');
        const { items } = (await response.json()) as { items: Share[] };
        if (!controller.signal.aborted) setLinks(items);
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('The loopback API could not load active links.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [isSample]);

  async function change(link?: Share) {
    setBusy(true);
    try {
      const response = await fetch(link ? `${endpoint}/manage/${link.id}/revoke` : endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(link ? {} : { runId, visibility, hours }),
      });
      if (!response.ok) throw new Error('Share request failed');
      if (link) {
        setLinks((previous) => previous.filter((item) => item.id !== link.id));
        setStatus('Share link revoked.');
      } else {
        const { id, path, expiresAt } = (await response.json()) as Share & { path: string };
        setIssuedPaths((previous) => ({ ...previous, [id]: path }));
        setLinks((previous) => [...previous, { id, expiresAt, visibility }]);
        setStatus(
          'Share link created. Copy its URL now; it will not be shown again after reopening.'
        );
      }
    } catch {
      setStatus('The loopback API could not update this link.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Share links" label={report.source}>
      <div className="dispatch-form">
        <p className="muted">
          Private opens only in this browser. Team and Public are bearer links, with less detail.
          All links are served by this loopback API.
        </p>
        <label className="filter-field">
          Link visibility
          <select
            value={visibility}
            onChange={(event) => setVisibility(event.target.value as ReportPrivacy)}
          >
            <option value="PRIVATE">Private · owner browser only</option>
            <option value="TEAM">Team · summary and next action</option>
            <option value="PUBLIC">Public · aggregate counts only</option>
          </select>
        </label>
        <label className="filter-field">
          Link expiry
          <select value={hours} onChange={(event) => setHours(Number(event.target.value))}>
            <option value={1}>1 hour</option>
            <option value={24}>24 hours</option>
            <option value={168}>7 days</option>
          </select>
        </label>
        <button
          type="button"
          className="button"
          disabled={isSample || busy}
          onClick={() => void change()}
        >
          Create share link
        </button>
        {isSample && <small className="muted">Open a stored report to create a share link.</small>}
        {links.map((link) => {
          const path = issuedPaths[link.id];
          return (
            <div key={link.id} className="dispatch-actions">
              {path ? (
                <a href={path} target="_blank" rel="noreferrer">
                  Open {link.visibility.toLowerCase()} snapshot
                </a>
              ) : (
                <span>{link.visibility.toLowerCase()} snapshot</span>
              )}
              {path && (
                <button
                  className="button"
                  type="button"
                  onClick={() =>
                    void navigator.clipboard.writeText(new URL(path, location.origin).href).then(
                      () => setStatus('Share link copied.'),
                      () => setStatus('Clipboard unavailable; copy the snapshot URL.')
                    )
                  }
                >
                  Copy link
                </button>
              )}
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => void change(link)}
              >
                Revoke
              </button>
              <small className="muted">Expires {new Date(link.expiresAt).toLocaleString()}</small>
            </div>
          );
        })}
        <p role="status" className="dispatch-status">
          {status}
        </p>
      </div>
    </Panel>
  );
}
