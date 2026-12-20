import { createElement, useEffect, useState } from 'react';
import {
  channelMessage,
  chatMessagePayload,
  handoverText,
  reportPrivacySchema,
  type Handover,
  type ReportPrivacy,
} from '../api/contract';
import {
  artifactLayouts,
  artifactUrl,
  downloadFile,
  evidenceLabel,
  reportArt,
  type ArtifactLayout,
} from '../dispatch-artifacts';
import { Empty, Panel } from '../ui';
import type { DispatchProps } from '../api/dispatch';

const channels = [
  {
    id: 'slack',
    name: 'Slack',
    state: 'UNCONFIGURED',
    detail: 'Block Kit preview. No connected workspace.',
  },
  {
    id: 'discord',
    name: 'Discord',
    state: 'UNCONFIGURED',
    detail: 'Embed preview. No connected webhook.',
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp Business',
    state: 'UNCONFIGURED',
    detail: 'An approved template and Business Cloud credentials are required.',
  },
  {
    id: 'email',
    name: 'Email',
    state: 'PREVIEW_ONLY',
    detail: 'Download the HTML email. No account connected.',
  },
  {
    id: 'messages',
    name: 'Apple Messages',
    state: 'MANUAL_SHARE_REQUIRED',
    detail: 'Copy and paste into Messages on your device.',
  },
  {
    id: 'browser',
    name: 'Browser notifications',
    state: 'PREVIEW_ONLY',
    detail: 'Only the local preview is available.',
  },
  {
    id: 'voice',
    name: 'Voice briefing',
    state: 'PREVIEW_ONLY',
    detail: 'Playback uses an installed device voice, when available.',
  },
  {
    id: 'image',
    name: 'Report images',
    state: 'PREVIEW_ONLY',
    detail: 'Download a public, redacted SVG. Nothing is published.',
  },
] as const;

const frequencies = [
  'Campaign completion',
  'Scheduled morning digest',
  'Critical unresolved incident',
  'Recovery failure',
  'Repair ready for review',
  'Weekly reliability summary',
] as const;
const defaults = {
  timezone: 'UTC',
  quietStart: '22:00',
  quietEnd: '07:00',
  morning: '08:00',
  privacy: 'TEAM' as ReportPrivacy,
  frequency: [] as string[],
};
type Preferences = typeof defaults;

function savedPreferences(): Preferences {
  try {
    const value = JSON.parse(localStorage.getItem('afterlife.dispatch.preferences') ?? '{}');
    const times = ['quietStart', 'quietEnd', 'morning'] as const;
    const result = { ...defaults };
    for (const key of times) {
      if (typeof value[key] === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value[key]))
        result[key] = value[key];
    }
    if (typeof value.timezone === 'string') {
      new Intl.DateTimeFormat('en', { timeZone: value.timezone });
      result.timezone = value.timezone;
    }
    result.privacy = reportPrivacySchema.safeParse(value.privacy).data ?? defaults.privacy;
    if (Array.isArray(value.frequency))
      result.frequency = frequencies.filter((name) => value.frequency.includes(name));
    return result;
  } catch {
    return defaults;
  }
}

export function Dispatch({ report }: DispatchProps) {
  if (!report?.handover) {
    return (
      <Empty
        title="Dispatch unavailable"
        description="No canonical Morning Report is recorded for this run."
      />
    );
  }
  return <DispatchWorkspace key={report.handover.id} report={report.handover} />;
}

function DispatchWorkspace({ report }: { report: Handover }) {
  const [channelIndex, setChannelIndex] = useState(0);
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [layout, setLayout] = useState<ArtifactLayout>('Social');
  const [preferences, setPreferences] = useState(savedPreferences);
  const [status, setStatus] = useState('');
  const [showPayload, setShowPayload] = useState(false);
  const channel = channels[channelIndex] ?? channels[0];
  const privacy = channel.name === 'Report images' ? 'PUBLIC' : preferences.privacy;
  const message = channelMessage(channel.id, handoverText(report, privacy));
  const previewPayload =
    channel.id === 'slack' || channel.id === 'discord'
      ? chatMessagePayload(channel.id, message)
      : { channel: channel.id, message };

  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  function updatePreferences(next: Preferences) {
    setPreferences(next);
    try {
      localStorage.setItem('afterlife.dispatch.preferences', JSON.stringify(next));
    } catch {
      setStatus('Preferences could not be saved on this device.');
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied preview. No message was sent.');
    } catch {
      setStatus('Clipboard unavailable. Select and copy the preview text.');
    }
  }

  async function email() {
    try {
      const { render } = await import('@react-email/render');
      const html = await render(
        createElement(
          'main',
          null,
          createElement('p', null, evidenceLabel(report.source) + ' · PRIVATE'),
          createElement('h1', null, report.headline),
          createElement(
            'pre',
            { style: { whiteSpace: 'pre-wrap' } },
            handoverText(report, 'PRIVATE')
          )
        )
      );
      downloadFile('private-morning-report.html', 'text/html', html);
      setStatus('Private email downloaded. No message was sent.');
    } catch {
      setStatus('Could not render the email. Try copying the preview instead.');
    }
  }

  function play() {
    const speech = window.speechSynthesis;
    const voice = speech
      ?.getVoices()
      .find((entry) => entry.localService && entry.lang.startsWith('en'));
    if (!speech || !voice) {
      setStatus('No local English speech voice is available. The briefing can be read or copied.');
      return;
    }
    const utterance = new SpeechSynthesisUtterance(message);
    utterance.voice = voice;
    utterance.onerror = () => setStatus('The device could not play this briefing.');
    speech.cancel();
    speech.speak(utterance);
    setStatus('Playing on this device.');
  }

  return (
    <div className="stack dispatch-view">
      <header className="page-head">
        <div className="eyebrow">Morning handover · Dispatch</div>
        <h1>Prepare the morning dispatch</h1>
        <p>Choose a channel, review exactly what it includes, and export when it is ready.</p>
      </header>
      <div className="dispatch-grid">
        <div className="stack">
          <Panel title="Channels" label="DELIVERY OFF">
            <div className="dispatch-form">
              <label className="filter-field">
                Channel
                <select
                  value={channel.name}
                  onChange={(event) => {
                    setChannelIndex(
                      channels.findIndex((entry) => entry.name === event.target.value)
                    );
                    setStatus('');
                  }}
                >
                  {channels.map((entry) => (
                    <option key={entry.name}>{entry.name}</option>
                  ))}
                </select>
              </label>
              <dl className="dispatch-readiness">
                <div>
                  <dt>Connection</dt>
                  <dd>{channel.state.replaceAll('_', ' ').toLowerCase()}</dd>
                </div>
                <div>
                  <dt>Destination</dt>
                  <dd>Not connected</dd>
                </div>
                <div>
                  <dt>Last successful delivery</dt>
                  <dd>Not verified</dd>
                </div>
                <div>
                  <dt>Recent failures</dt>
                  <dd>No delivery history connected</dd>
                </div>
              </dl>
              <p className="muted">{channel.detail}</p>
            </div>
          </Panel>
          <Panel title="Delivery preferences" label="LOCAL DRAFT">
            <div className="dispatch-form">
              <label className="filter-field">
                Privacy
                <select
                  value={preferences.privacy}
                  onChange={(event) =>
                    updatePreferences({
                      ...preferences,
                      privacy: reportPrivacySchema.parse(event.target.value),
                    })
                  }
                >
                  <option value="PRIVATE">Private · engineering detail</option>
                  <option value="TEAM">Team · concise handover</option>
                  <option value="PUBLIC">Public · aggregate only</option>
                </select>
              </label>
              <label className="filter-field">
                Timezone
                <select
                  value={preferences.timezone}
                  onChange={(event) =>
                    updatePreferences({ ...preferences, timezone: event.target.value })
                  }
                >
                  {[
                    ...new Set([
                      'UTC',
                      preferences.timezone,
                      ...Intl.supportedValuesOf('timeZone'),
                    ]),
                  ].map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </label>
              <div className="dispatch-times">
                {(
                  [
                    ['quietStart', 'Quiet from'],
                    ['quietEnd', 'Quiet until'],
                    ['morning', 'Morning digest'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="filter-field">
                    {label}
                    <input
                      type="time"
                      required
                      value={preferences[key]}
                      onChange={(event) => {
                        if (event.target.value)
                          updatePreferences({ ...preferences, [key]: event.target.value });
                      }}
                    />
                  </label>
                ))}
              </div>
              <fieldset className="dispatch-events">
                <legend>Notification triggers</legend>
                {frequencies.map((frequency) => (
                  <label key={frequency}>
                    <input
                      type="checkbox"
                      checked={preferences.frequency.includes(frequency)}
                      onChange={(event) =>
                        updatePreferences({
                          ...preferences,
                          frequency: event.target.checked
                            ? [...preferences.frequency, frequency]
                            : preferences.frequency.filter((entry) => entry !== frequency),
                        })
                      }
                    />
                    {frequency}
                  </label>
                ))}
              </fieldset>
              <small className="muted">
                Settings are saved on this device. They do not schedule or send messages.
              </small>
            </div>
          </Panel>
        </div>
        <div className="stack">
          <Panel title="Message preview" label={evidenceLabel(report.source)}>
            <div className="dispatch-form">
              <div className="dispatch-preview-controls">
                <div>
                  <span className="eyebrow">Selected report</span>
                  <p>{report.headline}</p>
                </div>
                <div role="group" aria-label="Preview device" className="dispatch-actions">
                  <button
                    className="button"
                    type="button"
                    aria-pressed={device === 'desktop'}
                    onClick={() => setDevice('desktop')}
                  >
                    Desktop
                  </button>
                  <button
                    className="button"
                    type="button"
                    aria-pressed={device === 'mobile'}
                    onClick={() => setDevice('mobile')}
                  >
                    Mobile
                  </button>
                </div>
              </div>
              <div className={`dispatch-device ${device}`}>
                <div className="dispatch-device-bar">
                  <strong>{channel.name}</strong>
                  <span>{privacy} · PREVIEW</span>
                </div>
                <pre>{message}</pre>
              </div>
              {channel.state === 'UNCONFIGURED' && (
                <p className="muted">Not configured. No delivery is available for this channel.</p>
              )}
              <div className="dispatch-actions">
                <button className="button primary" type="button" onClick={() => void copy(message)}>
                  Copy preview
                </button>
                <button
                  className="button"
                  type="button"
                  aria-expanded={showPayload}
                  aria-controls="dispatch-test-payload"
                  onClick={() => {
                    setShowPayload(!showPayload);
                    setStatus(
                      showPayload ? '' : 'Send test rendered locally. No delivery was attempted.'
                    );
                  }}
                >
                  Run send test (preview only)
                </button>
                {channel.name === 'Voice briefing' && (
                  <>
                    <button className="button" type="button" onClick={play}>
                      Play briefing
                    </button>
                    <button
                      className="button"
                      type="button"
                      onClick={() => window.speechSynthesis?.cancel()}
                    >
                      Stop
                    </button>
                  </>
                )}
              </div>
              <div id="dispatch-test-payload" hidden={!showPayload} className="dispatch-device">
                <pre>{JSON.stringify(previewPayload, null, 2)}</pre>
              </div>
              <button className="button" type="button" onClick={() => void email()}>
                Generate React-Email Private HTML Email
              </button>
              <p role="status" className="dispatch-status">
                {status}
              </p>
            </div>
          </Panel>
          <Panel title="Public Redacted Digest" label="ATTACHMENT PREVIEW">
            <div className="dispatch-form">
              <p className="muted">
                Only source, outcome and aggregate counts are included. Repository and evidence
                identifiers stay private.
              </p>
              <label className="filter-field">
                Image layout
                <select
                  value={layout}
                  onChange={(event) => {
                    if (Object.hasOwn(artifactLayouts, event.target.value))
                      setLayout(event.target.value as ArtifactLayout);
                  }}
                >
                  {Object.entries(artifactLayouts).map(([name, [width, height]]) => (
                    <option key={name} value={name}>
                      {name} · {width} × {height}
                    </option>
                  ))}
                </select>
              </label>
              <img
                className="dispatch-artifact"
                src={artifactUrl(report, layout)}
                alt={`Redacted ${layout.toLowerCase()} report card, ${evidenceLabel(report.source)}`}
              />
              <button
                className="button"
                type="button"
                onClick={() => void copy(handoverText(report, 'PUBLIC'))}
              >
                Copy public text
              </button>
              <button
                className="button"
                type="button"
                onClick={() =>
                  downloadFile(
                    `afterlife-${layout.toLowerCase()}.svg`,
                    'image/svg+xml',
                    reportArt(report, layout)
                  )
                }
              >
                Download SVG {layout} Card
              </button>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
