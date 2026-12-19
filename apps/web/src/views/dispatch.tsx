import React, { useState } from 'react';
import type { Report, ExecutionMode } from '../api/contract';
import { Empty, Panel, Status, Metric } from '../ui';

export interface DispatchProps {
  report: Report | null;
  isSample: boolean;
  mode: ExecutionMode;
}

export function Dispatch({ report, isSample, mode }: DispatchProps) {
  const stats = report?.stats || {
    applicationInterruptions: null,
    workerInterruptions: null,
    uniqueDefects: null,
    repeatedFailures: null,
    candidates: null,
    acceptedForReview: null,
  };

  const watermark =
    isSample || mode === 'fixture_test'
      ? 'SAMPLE FIXTURE / FIXTURE TEST'
      : mode === 'recorded_replay'
        ? 'RECORDED REPLAY'
        : 'LIVE';

  const [copiedEmail, setCopiedEmail] = useState('');
  const [channel, setChannel] = useState('Slack');
  if (!report)
    return (
      <Empty
        title="Dispatch unavailable"
        description="No Morning Report is recorded for this run."
      />
    );

  // Public/social & SVG aggregate check & formatting
  const uniqueDefects =
    stats.uniqueDefects !== null && stats.uniqueDefects !== undefined
      ? stats.uniqueDefects
      : 'Not measured';
  const candidates =
    stats.candidates !== null && stats.candidates !== undefined ? stats.candidates : 'Not measured';
  const acceptedForReview =
    stats.acceptedForReview !== null && stats.acceptedForReview !== undefined
      ? stats.acceptedForReview
      : 'Not measured';
  const applicationInterruptions =
    stats.applicationInterruptions !== null && stats.applicationInterruptions !== undefined
      ? stats.applicationInterruptions
      : 'Not measured';
  const workerInterruptions = stats.workerInterruptions ?? 'Not measured';

  // SVG social card generation
  const downloadSvg = () => {
    const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
      <rect width="1200" height="630" fill="#0f172a"/>
      <text x="80" y="100" fill="#38bdf8" font-family="sans-serif" font-size="28" font-weight="bold">${watermark}</text>
      <text x="80" y="180" fill="#f8fafc" font-family="sans-serif" font-size="44" font-weight="bold">Reliability &amp; Execution Digest</text>
      <rect x="80" y="240" width="1040" height="300" fill="#1e293b" rx="16"/>
      <text x="130" y="320" fill="#94a3b8" font-family="sans-serif" font-size="22">UNIQUE DEFECTS</text>
      <text x="130" y="380" fill="#38bdf8" font-family="sans-serif" font-size="40" font-weight="bold">${uniqueDefects}</text>
      <text x="480" y="320" fill="#94a3b8" font-family="sans-serif" font-size="22">CANDIDATES</text>
      <text x="480" y="380" fill="#38bdf8" font-family="sans-serif" font-size="40" font-weight="bold">${candidates}</text>
      <text x="830" y="320" fill="#94a3b8" font-family="sans-serif" font-size="22">ACCEPTED</text>
      <text x="830" y="380" fill="#38bdf8" font-family="sans-serif" font-size="40" font-weight="bold">${acceptedForReview}</text>
      <text x="130" y="470" fill="#94a3b8" font-family="sans-serif" font-size="22">Worker interruptions: ${workerInterruptions}</text>
    </svg>`;
    const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'dispatch-social-card.svg';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handlePrivateEmailExport = async () => {
    try {
      const { render } = await import('@react-email/render');
      const emailElement = React.createElement(
        'div',
        { style: { fontFamily: 'sans-serif', padding: '20px', color: '#111' } },
        React.createElement('h2', null, 'Private Morning Report & Engineering Summary'),
        React.createElement('p', null, `Watermark: ${watermark}`),
        React.createElement('hr', null),
        report
          ? React.createElement(
              'div',
              null,
              React.createElement(
                'p',
                null,
                React.createElement('strong', null, 'Headline: '),
                report.headline
              ),
              React.createElement(
                'p',
                null,
                React.createElement('strong', null, 'Summary: '),
                report.summary
              ),
              React.createElement(
                'p',
                null,
                React.createElement('strong', null, 'Sonar: '),
                report.sonar
              )
            )
          : React.createElement('p', null, 'No report attached (real empty state).')
      );
      const html = await render(emailElement);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'private-morning-report.html';
      a.click();
      URL.revokeObjectURL(url);
      setCopiedEmail('Private email HTML generated via React-Email render successfully!');
    } catch (err) {
      setCopiedEmail('Error rendering private email: ' + String(err));
    }
  };

  return (
    <div className="stack dispatch-view">
      <div
        className="toolbar"
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
      >
        <h2>Dispatch & Social Feeds</h2>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <span
            style={{
              fontSize: '12px',
              padding: '4px 8px',
              background: 'var(--bg-subtle, #334155)',
              color: '#38bdf8',
              borderRadius: '4px',
              fontWeight: 'bold',
            }}
          >
            {watermark}
          </span>
          <Status value={isSample ? 'fixture' : mode} label={isSample ? 'Sample Data' : mode} />
        </div>
      </div>

      <div
        className="metrics"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '12px',
        }}
      >
        <Metric label="Unique Defects" value={uniqueDefects} detail="Allowlisted aggregate count" />
        <Metric label="Candidates" value={candidates} detail="Allowlisted aggregate count" />
        <Metric label="Accepted" value={acceptedForReview} detail="Allowlisted aggregate count" />
        <Metric
          label="App Interruptions"
          value={applicationInterruptions}
          detail="Allowlisted aggregate count"
        />
      </div>

      <div className="stack">
        <Panel
          title="Internal Engineering Preview & Private Email"
          label="01 / ENGINEERING & PRIVATE EMAIL"
        >
          <div className="workflow">
            {report ? (
              <>
                <p>
                  <strong>Headline:</strong> {report.headline}
                </p>
                <p>
                  <strong>Summary:</strong> {report.summary}
                </p>
                <p>
                  <strong>Sonar Status:</strong> {report.sonar}
                </p>
              </>
            ) : (
              <div
                style={{
                  padding: '24px',
                  textAlign: 'center',
                  color: 'var(--text-muted, #94a3b8)',
                }}
              >
                <p>
                  <strong>Real Empty State:</strong> No report attached.
                </p>
                <p style={{ fontSize: '13px' }}>
                  Private preview & email export handle null reports gracefully without fake
                  fallback data.
                </p>
              </div>
            )}
            <div
              style={{
                marginTop: '16px',
                display: 'flex',
                gap: '12px',
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              <button className="button primary" onClick={handlePrivateEmailExport}>
                Generate React-Email Private HTML Email
              </button>
              {copiedEmail && (
                <span style={{ fontSize: '13px', color: 'var(--success, #38bdf8)' }}>
                  {copiedEmail}
                </span>
              )}
            </div>
          </div>
        </Panel>

        <Panel title="Downloads (HTML & SVG Social Card)" label="02 / DOWNLOADS">
          <div className="workflow" style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <button className="button primary" onClick={downloadSvg}>
              Download SVG Social Card
            </button>
          </div>
        </Panel>

        <Panel title="Channel preview">
          <div className="workflow">
            <label className="filter-field">
              Channel
              <select value={channel} onChange={(event) => setChannel(event.target.value)}>
                <option>Slack</option>
                <option>Discord</option>
                <option>Email</option>
                <option>WhatsApp Business</option>
                <option>Voice briefing</option>
              </select>
            </label>
            {channel === 'Email' ? (
              <p>
                {report.headline} — {report.summary}
              </p>
            ) : channel === 'Slack' || channel === 'Discord' ? (
              <pre
                style={{
                  background: 'var(--bg-elevated)',
                  color: 'var(--text-primary)',
                  padding: '12px',
                  borderRadius: '6px',
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                }}
              >
                {`Reliability & Execution Digest\nSource: ${watermark}\nUnique defects: ${uniqueDefects}\nCandidates: ${candidates}\nAccepted for review: ${acceptedForReview}`}
              </pre>
            ) : (
              <p>Not configured. No delivery is available for this channel.</p>
            )}
            <p className="muted">
              {channel === 'Email'
                ? 'Private preview · manual export'
                : 'Preview only · nothing sent'}
            </p>
          </div>
        </Panel>

        <Panel title="Public Redacted Digest" label="04 / PUBLIC DIGEST">
          <div className="workflow">
            <p>
              Public redacted digest strictly featuring allowlisted nullable aggregate counts plus
              hardcoded labels. No report headline, timestamp, or IDs are exposed.
            </p>
            <ul>
              <li>Unique Defects: {uniqueDefects}</li>
              <li>Candidates Evaluated: {candidates}</li>
              <li>Accepted for Review: {acceptedForReview}</li>
            </ul>
          </div>
        </Panel>

        <Panel title="X & LinkedIn Social Drafts" label="05 / SOCIAL DRAFTS">
          <div className="workflow">
            <div style={{ marginBottom: '16px' }}>
              <strong>X (Twitter) Draft:</strong>
              <p style={{ fontStyle: 'italic' }}>
                [{watermark}] AFTERLIFE reliability digest. Candidates: {candidates}. Unique
                defects: {uniqueDefects}.
              </p>
            </div>
            <div>
              <strong>LinkedIn Draft:</strong>
              <p style={{ fontStyle: 'italic' }}>
                [{watermark}] AFTERLIFE reliability digest. Application interruptions:{' '}
                {applicationInterruptions}. Unique defects: {uniqueDefects}. Candidates accepted for
                review: {acceptedForReview}.
              </p>
            </div>
          </div>
        </Panel>

        <Panel title="Voice & WhatsApp Status" label="06 / CHANNELS">
          <div className="workflow">
            <p style={{ color: 'var(--text-muted, #666)' }}>
              Voice & WhatsApp integration: <strong>Not Configured</strong> (Voice/WhatsApp not
              configured).
            </p>
          </div>
        </Panel>
      </div>
    </div>
  );
}
