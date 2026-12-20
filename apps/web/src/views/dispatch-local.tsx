import { useEffect, useRef, useState } from 'react';
import {
  voiceDurations,
  voiceScript,
  type Handover,
  type ReportPrivacy,
  type VoiceDuration,
} from '../api/contract';

const notificationPreference = 'afterlife.dispatch.browser';

function notify(tag: string) {
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      new Notification('Afterlife morning report', {
        body: 'Open the dashboard to view your handover.',
        tag,
      });
      return true;
    } catch {
      /* Mobile browsers may require a service worker. */
    }
  }
  return false;
}

export function savedNotificationPreference() {
  try {
    return localStorage.getItem(notificationPreference) === 'enabled';
  } catch {
    return false;
  }
}

export function useReportNotification(
  report: Handover,
  enabled: boolean,
  onStatus: (message: string) => void
) {
  const delivered = useRef(new Set<string>());
  useEffect(() => {
    if (
      !enabled ||
      report.source !== 'LIVE' ||
      !report.completion ||
      delivered.current.has(report.id)
    )
      return;
    delivered.current.add(report.id);
    try {
      const key = 'afterlife.dispatch.browser.last';
      const seen = new Set<string>(JSON.parse(localStorage.getItem(key) ?? '[]'));
      if (seen.has(report.id)) return;
      seen.add(report.id);
      localStorage.setItem(key, JSON.stringify([...seen].slice(-100)));
    } catch {
      /* Without local storage there is no cross-refresh deduplication. */
    }
    if (!notify('afterlife-morning-report'))
      onStatus('In-app notification: Your morning handover is ready.');
  }, [report.id, report.source, report.completion, enabled, onStatus]);
}

export function BrowserNotifications({
  enabled,
  setEnabled,
  onStatus,
}: {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  onStatus: (message: string) => void;
}) {
  function save(next: boolean) {
    setEnabled(next);
    try {
      localStorage.setItem(notificationPreference, next ? 'enabled' : 'disabled');
    } catch {
      /* This tab still retains the setting. */
    }
  }
  async function optIn() {
    if (enabled) {
      save(false);
      onStatus('Browser notifications disabled for Afterlife.');
      return;
    }
    try {
      if (
        typeof Notification !== 'undefined' &&
        (await Notification.requestPermission()) === 'granted'
      ) {
        save(true);
        onStatus('Browser notifications enabled on this device.');
        return;
      }
    } catch {
      /* Fall back to the in-app status. */
    }
    save(true);
    onStatus('Browser permission unavailable. In-app report alerts are enabled.');
  }
  function preview() {
    if (enabled && notify('afterlife-preview')) {
      onStatus('Browser notification shown on this device.');
      return;
    }
    onStatus('In-app notification: Open the dashboard to view your morning handover.');
  }
  return (
    <>
      <button className="button" type="button" onClick={() => void optIn()}>
        {enabled ? 'Disable browser notifications' : 'Enable browser notifications'}
      </button>
      <button className="button" type="button" onClick={preview}>
        Preview notification
      </button>
    </>
  );
}

export function VoiceBriefing({
  report,
  privacy,
  runId,
  isSample,
  onStatus,
}: {
  report: Handover;
  privacy: ReportPrivacy;
  runId: string;
  isSample: boolean;
  onStatus: (message: string) => void;
}) {
  const [seconds, setSeconds] = useState<VoiceDuration>(30);
  const [cloud, setCloud] = useState(false);
  const [busy, setBusy] = useState(false);
  const [audio, setAudio] = useState<string>();
  const player = useRef<HTMLAudioElement>(null);
  const transcript = voiceScript(report, privacy, seconds);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => {
    if (isSample) return;
    const controller = new AbortController();
    void fetch('/api/v1/dispatch/voice', { signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setCloud((await response.json()).status === 'CONFIGURED_UNVERIFIED');
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [isSample]);
  useEffect(() => {
    setAudio(undefined);
    setBusy(false);
    return () => {
      pending.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, [transcript]);

  function playDevice(prefix = '') {
    const speech = window.speechSynthesis;
    const voice = speech
      ?.getVoices()
      .find((entry) => entry.localService && entry.lang.startsWith('en'));
    if (!speech || !voice) {
      onStatus(prefix + 'No local English speech voice is available. Read or copy the transcript.');
      return;
    }
    player.current?.pause();
    const utterance = new SpeechSynthesisUtterance(transcript);
    utterance.voice = voice;
    utterance.onerror = () => onStatus('Device speech stopped. The transcript is still available.');
    speech.cancel();
    speech.speak(utterance);
    onStatus(prefix + 'Playing on this device.');
  }

  async function generate() {
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setAudio(undefined);
    try {
      const result = await fetch('/api/v1/dispatch/voice', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId, visibility: privacy, seconds }),
      });
      if (!result.ok) throw new Error('Cloud voice unavailable');
      const { audio, cached } = (await result.json()) as { audio: string; cached: boolean };
      if (!controller.signal.aborted) {
        setAudio('data:audio/mpeg;base64,' + audio);
        onStatus(cached ? 'Cached cloud audio is ready.' : 'Cloud audio is ready.');
      }
    } catch {
      if (!controller.signal.aborted) playDevice('Cloud voice unavailable. ');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="dispatch-form">
      <label className="filter-field">
        Briefing length
        <select
          value={seconds}
          onChange={(event) => setSeconds(Number(event.target.value) as VoiceDuration)}
        >
          {voiceDurations.map((length) => (
            <option key={length} value={length}>
              About {length} seconds
            </option>
          ))}
        </select>
      </label>
      <div className="dispatch-device">
        <strong>Transcript</strong>
        <pre>{transcript}</pre>
      </div>
      <small className="muted">
        {cloud
          ? 'ElevenLabs is configured but unverified. Generate cloud audio sends this transcript to ElevenLabs.'
          : 'ElevenLabs is not available for this preview. Device speech does not send the transcript.'}
      </small>
      <div className="dispatch-actions">
        <button className="button" type="button" onClick={() => playDevice()}>
          Play device speech
        </button>
        <button
          className="button"
          type="button"
          onClick={() => {
            window.speechSynthesis?.cancel();
            player.current?.pause();
          }}
        >
          Stop
        </button>
        {cloud && (
          <button className="button" type="button" disabled={busy} onClick={() => void generate()}>
            Generate cloud audio
          </button>
        )}
      </div>
      {audio && <audio ref={player} controls src={audio} aria-label="Cloud voice briefing" />}
    </div>
  );
}
