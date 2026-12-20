import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { sample } from '../../apps/web/src/sample.js';
import { DispatchShares } from '../../apps/api/src/dispatch-shares.js';
import { elevenLabsProvider } from '../../apps/api/src/dispatch-voice.js';

const report = { ...sample.report.handover!, repository: 'private-repository' };

describe('Dispatch share snapshots', () => {
  it('persists only token hashes, enforces scope and TTL, and revokes from the issuing browser', () => {
    const directory = mkdtempSync(join(tmpdir(), 'dispatch-shares-'));
    const path = join(directory, 'shares.sqlite');
    const shares = new DispatchShares(path);
    const db = new DatabaseSync(path);
    try {
      const privateLink = shares.create(report, 'PRIVATE', 1000, undefined, 10);
      const teamLink = shares.create(report, 'TEAM', 1000, privateLink.owner, 10);
      const publicLink = shares.create(report, 'PUBLIC', 1000, privateLink.owner, 10);
      expect(shares.read(privateLink.token, undefined, 20)).toBeUndefined();
      expect(shares.read(privateLink.token, privateLink.owner, 20)?.report).toContain(
        'private-repository'
      );
      expect(shares.read(teamLink.token, undefined, 20)?.report).toContain(report.nextAction);
      expect(shares.read(teamLink.token, undefined, 20)?.report).not.toContain(
        'private-repository'
      );
      expect(shares.read(publicLink.token, undefined, 20)?.report).not.toContain(report.nextAction);
      expect(
        JSON.stringify(db.prepare('SELECT token, owner FROM dispatch_shares').all())
      ).not.toMatch(
        new RegExp(
          [privateLink.token, privateLink.owner, teamLink.token, publicLink.token].join('|')
        )
      );
      expect(shares.revoke(teamLink.token, undefined)).toBe(false);
      expect(shares.list(undefined, 20)).toEqual([]);
      expect(shares.list(privateLink.owner, 20)).toContainEqual({
        id: teamLink.id,
        visibility: 'TEAM',
        expires: 1010,
      });
      expect(shares.read(teamLink.id, privateLink.owner, 20)).toBeUndefined();
      expect(shares.revokeById(teamLink.id, undefined, 20)).toBe(false);
      expect(shares.revokeById(teamLink.id, privateLink.owner, 20)).toBe(true);
      expect(shares.read(teamLink.token, undefined, 20)).toBeUndefined();
      expect(shares.read(publicLink.token, undefined, 1010)).toBeUndefined();
      expect(shares.list(privateLink.owner, 1010)).toEqual([]);
    } finally {
      db.close();
      shares.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('ElevenLabs Dispatch adapter', () => {
  it('caches exact scripts and retries after a failed mock response', async () => {
    const audio = () =>
      new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => audio())
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }));
    const provider = elevenLabsProvider({ ELEVENLABS_API_KEY: 'fixture-key' }, fetchMock);
    expect(provider.readiness).toBe('CONFIGURED_UNVERIFIED');
    expect(provider.capabilities.sends).toBe(false);
    await expect(provider.synthesize!(report, 'PUBLIC', 15)).rejects.toThrow(
      'did not return audio'
    );
    const first = await provider.synthesize!(report, 'PUBLIC', 15);
    expect(first.cached).toBe(false);
    expect(await provider.synthesize!(report, 'PUBLIC', 15)).toEqual({ ...first, cached: true });
    const longer = await provider.synthesize!(report, 'PUBLIC', 30);
    const longest = await provider.synthesize!(report, 'PUBLIC', 60);
    expect(longer.transcript.length).toBeGreaterThan(first.transcript.length);
    expect(longest.transcript.length).toBeGreaterThan(longer.transcript.length);
    expect(longest.transcript).not.toContain('private-repository');
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(String(fetchMock.mock.calls[1]?.[0])).toMatch(
      /^https:\/\/api\.elevenlabs\.io\/v1\/text-to-speech\//
    );
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toMatchObject({ 'xi-api-key': 'fixture-key' });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toMatchObject({
      text: first.transcript,
      model_id: 'eleven_multilingual_v2',
    });
    expect(elevenLabsProvider({}, fetchMock).synthesize).toBeUndefined();
  });
});
