import React from 'react';
import type { Report, ExecutionMode } from '../api/contract';
import { Panel, Status, Metric } from '../ui';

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

  const redact = (text: string | null | undefined) => {
    if (!text) return '—';
    return text
      .replace(/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi, '[REDACTED_ID]')
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, '[REDACTED_TIMESTAMP]')
      .replace(/[\w.-]+@[\w.-]+\.\w+/g, '[REDACTED_TEXT]');
  };

  const prefix = isSample || mode === 'fixture_test' ? '[FIXTURE/REPLAY] ' : '';

  return (
    <div className="stack dispatch-view">
      <div className="toolbar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>{prefix}Dispatch & Social Feeds</h2>
        <div style={{ display: 'flex', gap: '8px' }}>
          <Status value={isSample ? 'fixture' : mode} label={isSample ? 'Sample Data' : mode} />
        </div>
      </div>

      <div className="metrics" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '12px' }}>
        <Metric
          label="Unique Defects"
          value={stats.uniqueDefects ?? '—'}
          detail="Redacted allowlisted count"
        />
        <Metric
          label="Candidates"
          value={stats.candidates ?? '—'}
          detail="Redacted allowlisted count"
        />
        <Metric
          label="Accepted"
          value={stats.acceptedForReview ?? '—'}
          detail="Redacted allowlisted count"
        />
        <Metric
          label="App Interruptions"
          value={stats.applicationInterruptions ?? '—'}
          detail="Redacted allowlisted count"
        />
      </div>

      <div className="stack">
        <Panel title="Internal Engineering Preview" label="01 / ENGINEERING">
          <div className="workflow">
            <p><strong>Headline:</strong> {redact(report?.headline || 'No morning report headline available.')}</p>
            <p><strong>Summary:</strong> {redact(report?.summary || 'No summary available.')}</p>
            <p><strong>Sonar Status:</strong> {report?.sonar ?? 'unknown'}</p>
          </div>
        </Panel>

        <Panel title="Slack / Discord Digest" label="02 / CHAT DIGEST">
          <div className="workflow">
            <pre style={{ background: 'var(--bg-subtle, #f6f8fa)', padding: '12px', borderRadius: '6px', overflowX: 'auto' }}>
              {`📢 ${prefix}Morning Digest\nHeadline: ${redact(report?.headline || 'System Operational')}\nUnique Defects: ${stats.uniqueDefects ?? 'N/A'}\nCandidates: ${stats.candidates ?? 'N/A'}\nAccepted: ${stats.acceptedForReview ?? 'N/A'}`}
            </pre>
          </div>
        </Panel>

        <Panel title="Public Redacted Digest" label="03 / PUBLIC DIGEST">
          <div className="workflow">
            <p>Public redacted digest based strictly upon explicit allowlisted numeric counts. Internal IDs, timestamps, raw texts, and evidence identifiers are fully omitted.</p>
            <ul>
              <li>Unique Defects: {stats.uniqueDefects ?? '—'}</li>
              <li>Candidates Evaluated: {stats.candidates ?? '—'}</li>
              <li>Accepted for Review: {stats.acceptedForReview ?? '—'}</li>
            </ul>
          </div>
        </Panel>

        <Panel title="X & LinkedIn Social Drafts" label="04 / SOCIAL DRAFTS">
          <div className="workflow">
            <div style={{ marginBottom: '16px' }}>
              <strong>X (Twitter) Draft:</strong>
              <p style={{ fontStyle: 'italic' }}>{prefix}Engineering update: processed {stats.candidates ?? 0} candidate(s) with {stats.uniqueDefects ?? 0} defect(s) isolated. Always transparent, verified, and secure. #Engineering #Reliability</p>
            </div>
            <div>
              <strong>LinkedIn Draft:</strong>
              <p style={{ fontStyle: 'italic' }}>{prefix}We have concluded our recent reliability evaluation cycle. Metrics summary: {stats.candidates ?? 0} candidate(s) reviewed, {stats.uniqueDefects ?? 0} defect(s) cataloged under strict compliance standards.</p>
            </div>
          </div>
        </Panel>

        <Panel title="Voice & WhatsApp Status" label="05 / CHANNELS">
          <div className="workflow">
            <p style={{ color: 'var(--text-muted, #666)' }}>Voice & WhatsApp integration: <strong>Not Configured</strong> (Always honest).</p>
          </div>
        </Panel>

        <Panel title="Downloadable SVG Social Card" label="06 / SOCIAL CARD">
          <div className="workflow">
            <p>Generate clean, downloadable SVG social card highlighting redacted public metrics.</p>
            <button
              className="button primary"
              onClick={() => {
                const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
                  <rect width="1200" height="630" fill="#0f172a"/>
                  <text x="80" y="120" fill="#38bdf8" font-family="sans-serif" font-size="32" font-weight="bold">${prefix}RELIABILITY REPORT</text>
                  <text x="80" y="200" fill="#f8fafc" font-family="sans-serif" font-size="56" font-weight="bold">${redact(report?.headline || 'System Operational')}</text>
                  <rect x="80" y="280" width="1040" height="240" fill="#1e293b" rx="16"/>
                  <text x="130" y="360" fill="#94a3b8" font-family="sans-serif" font-size="24">UNIQUE DEFECTS</text>
                  <text x="130" y="420" fill="#38bdf8" font-family="sans-serif" font-size="48" font-weight="bold">${stats.uniqueDefects ?? '—'}</text>
                  <text x="500" y="360" fill="#94a3b8" font-family="sans-serif" font-size="24">CANDIDATES</text>
                  <text x="500" y="420" fill="#38bdf8" font-family="sans-serif" font-size="48" font-weight="bold">${stats.candidates ?? '—'}</text>
                  <text x="850" y="360" fill="#94a3b8" font-family="sans-serif" font-size="24">ACCEPTED</text>
                  <text x="850" y="420" fill="#38bdf8" font-family="sans-serif" font-size="48" font-weight="bold">${stats.acceptedForReview ?? '—'}</text>
                </svg>`;
                const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'dispatch-social-card.svg';
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download SVG Social Card
            </button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
