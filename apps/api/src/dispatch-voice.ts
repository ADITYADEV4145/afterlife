import { createHash } from 'node:crypto';
import {
  voiceScript,
  type Handover,
  type ReportPrivacy,
  type VoiceDuration,
} from '@afterlife/dashboard-contract';
import { dispatchProvider, type DispatchProvider } from './dispatch-provider.js';

export function elevenLabsProvider(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch = fetch
): DispatchProvider {
  const key = env.ELEVENLABS_API_KEY;
  const voiceId = env.AFTERLIFE_ELEVENLABS_VOICE_ID ?? 'JBFqnCBsd6RMkjVDRZzb';
  const local = dispatchProvider({ channel: 'voice' });
  if (!key || !/^[A-Za-z0-9]{1,64}$/.test(voiceId)) return local;
  const model = 'eleven_multilingual_v2';
  const url = new URL(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_64`
  );
  const cache = new Map<string, Promise<Uint8Array>>();
  const maxBytes = 2 * 1024 * 1024;

  async function generate(transcript: string) {
    const response = await fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { 'xi-api-key': key!, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: transcript, model_id: model }),
    });
    const reader = response.body?.getReader();
    if (
      !response.ok ||
      !response.headers.get('content-type')?.startsWith('audio/mpeg') ||
      !reader
    ) {
      await reader?.cancel();
      throw new Error('Voice provider did not return audio');
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw new Error('Voice response too large');
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    if (!size) throw new Error('Voice response was empty');
    return Buffer.concat(chunks, size);
  }

  return {
    ...local,
    readiness: 'CONFIGURED_UNVERIFIED',
    async synthesize(report: Handover, privacy: ReportPrivacy, length: VoiceDuration) {
      const transcript = voiceScript(report, privacy, length);
      const digest = createHash('sha256')
        .update(JSON.stringify([voiceId, model, transcript]))
        .digest('hex');
      const cached = cache.get(digest);
      if (cached) return { transcript, audio: await cached, cached: true };
      if (cache.size >= 8) cache.delete(cache.keys().next().value!);
      const pending = generate(transcript);
      cache.set(digest, pending);
      try {
        return { transcript, audio: await pending, cached: false };
      } catch (error) {
        if (cache.get(digest) === pending) cache.delete(digest);
        throw error;
      }
    },
  };
}
