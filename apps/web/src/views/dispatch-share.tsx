import { useState } from 'react';
import type { Handover, ReportPrivacy } from '../api/contract';
import { Panel } from '../ui';

type Share = { path: string; expiresAt: string; visibility: ReportPrivacy };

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
  const key = 'afterlife.dispatch.shares.' + runId;
  const [links, setLinks] = useState<Share[]>(() => {
    try {
      const saved: Share[] = JSON.parse(sessionStorage.getItem(key) ?? '[]');
      return saved.filter(
        (link) =>
          /^\/api\/v1\/dispatch\/shares\/[\w-]{43}$/.test(link.path) &&
          Date.parse(link.expiresAt) > Date.now()
      );
    } catch {
      return [];
    }
  });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  function remember(next: Share[]) {
    setLinks(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      setStatus('Keep this tab open to manage its links.');
    }
  }

  async function change(link?: Share) {
    setBusy(true);
    try {
      const response = await fetch(link ? link.path + '/revoke' : '/api/v1/dispatch/shares', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(link ? {} : { runId, visibility, hours }),
      });
      if (!response.ok) throw new Error('Share request failed');
      setStatus(link ? 'Share link revoked.' : 'Share link created.');
      if (link) remember(links.filter((item) => item !== link));
      else remember([...links, { ...(await response.json()), visibility } as Share]);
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
        {links.map((link) => (
          <div key={link.path} className="dispatch-actions">
            <a href={link.path} target="_blank" rel="noreferrer">
              Open {link.visibility.toLowerCase()} snapshot
            </a>
            <button
              className="button"
              type="button"
              onClick={() =>
                void navigator.clipboard.writeText(new URL(link.path, location.origin).href).then(
                  () => setStatus('Share link copied.'),
                  () => setStatus('Clipboard unavailable; copy the snapshot URL.')
                )
              }
            >
              Copy link
            </button>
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
        ))}
        <p role="status" className="dispatch-status">
          {status}
        </p>
      </div>
    </Panel>
  );
}
