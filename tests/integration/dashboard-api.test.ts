import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { createDashboardApi } from '../../apps/api/src/server.js';

describe('dashboard API with persisted worker evidence', () => {
  it('serves a CLI checkout campaign and fixture repair, including replay and scoped artifacts', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-dashboard-'));
    const dbPath = join(directory, 'afterlife.sqlite');
    const artifacts = join(directory, 'artifacts');
    try {
      const cli = (...args: string[]) =>
        JSON.parse(
          execFileSync(
            process.execPath,
            ['--import', 'tsx', 'apps/cli/src/bin.ts', ...args, '--workspace', '.', '--json'],
            {
              encoding: 'utf8',
              env: {
                ...process.env,
                AFTERLIFE_DB_PATH: dbPath,
                AFTERLIFE_ARTIFACTS_DIR: artifacts,
              },
            }
          )
        ) as { runId: string; result: { status: string } };
      const campaign = cli('experiment', 'checkout', '--variant', 'seeded_teaching');
      expect(campaign.result.status).toBe('completed');
      const repair = cli('repair', 'start', campaign.runId, '--mode', 'fixture_test');
      expect(['blocked', 'completed']).toContain(repair.result.status);

      const api = createDashboardApi(dbPath, artifacts);
      api.server.listen(0, '127.0.0.1');
      await once(api.server, 'listening');
      try {
        const address = api.server.address();
        if (!address || typeof address === 'string') throw new Error('Missing API address');
        const base = `http://127.0.0.1:${address.port}/api/v1`;
        const campaignPath = `/runs/${campaign.runId}`;
        const repairPath = `/runs/${repair.runId}`;
        async function read(path: string) {
          const response = await fetch(base + path);
          expect(response.status, path).toBe(200);
          return response.json();
        }

        expect(await read('/health')).toMatchObject({
          localDemoEnabled: false,
          runCreationEnabled: false,
        });
        expect((await read('/projects')).items).not.toHaveLength(0);
        expect((await read('/runs')).items).toHaveLength(2);
        const summary = await read(campaignPath + '/summary');
        expect(summary).toMatchObject({
          mode: 'fixture_test',
          status: 'completed',
          checkpoint: expect.any(String),
          agents: expect.arrayContaining([expect.objectContaining({ id: 'ATLAS' })]),
          metrics: {
            experimentsWithViolations: expect.any(Number),
            invariantViolations: expect.any(Number),
            repairsReadyForReview: expect.any(Number),
          },
        });
        const { items: events } = await read(campaignPath + '/events');
        expect(events.length).toBeGreaterThan(2);
        const stream = await fetch(base + campaignPath + '/events/stream?after=' + events[0].id, {
          headers: { 'Last-Event-ID': events[1].id },
        });
        const reader = stream.body?.getReader();
        try {
          expect(stream.headers.get('content-type')).toContain('text/event-stream');
          const decoder = new TextDecoder();
          let frames = '';
          while (reader && !frames.includes('\nid: ')) {
            const chunk = await reader.read();
            if (chunk.done) break;
            frames += decoder.decode(chunk.value, { stream: true });
          }
          expect(frames).toMatch(/^: connected\n\nid: \S+/);
          expect(frames.split('\n')[2]).toBe('id: ' + events[2].id);
        } finally {
          await reader?.cancel();
        }

        const { items: experiments } = await read(campaignPath + '/experiments');
        expect(summary.metrics.experimentsWithViolations).toBe(
          experiments.filter((entry: { evaluations: { outcome: string }[] }) =>
            entry.evaluations.some((evaluation) => evaluation.outcome === 'violated')
          ).length
        );
        expect(await read(campaignPath + '/experiments/' + experiments[0].id)).toEqual(
          experiments[0]
        );
        expect(
          experiments.some((entry: { evaluations: { outcome: string }[] }) =>
            entry.evaluations.some((row) => row.outcome === 'violated')
          )
        ).toBe(true);
        expect(
          experiments.flatMap((entry: { evaluations: unknown[] }) => entry.evaluations)
        ).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              invariant: 'I1',
              invariantName: 'Payment uniqueness',
              invariantDescription: expect.any(String),
            }),
          ])
        );
        const { items: incidents } = await read(campaignPath + '/incidents');
        const incident = incidents[0];
        expect(incident).toMatchObject({
          experimentId: expect.any(String),
          violationCount: expect.any(Number),
        });
        const incidentPath = campaignPath + '/incidents/' + incident.id;
        expect(await read(incidentPath)).toEqual(incident);
        const replay = await read(incidentPath + '/replay');
        expect(replay.candidate).toBeNull();
        expect(replay.original.frames).toEqual(
          expect.arrayContaining([expect.objectContaining({ state: expect.any(Object) })])
        );

        const { items: candidates } = await read(repairPath + '/candidates');
        expect(candidates).toHaveLength(2);
        expect(candidates).toEqual(
          expect.arrayContaining([expect.objectContaining({ verdict: 'rejected' })])
        );
        const candidate = candidates[0];
        const candidatePath = repairPath + '/candidates/' + candidate.id;
        expect(await read(candidatePath)).toMatchObject({ incidentRunId: campaign.runId });
        expect(await read(candidatePath + '/quality')).toMatchObject({
          candidateId: candidate.id,
          sonar: candidate.sonar,
        });
        const artifactPath = '/artifacts/' + candidate.diff;
        const artifact = await fetch(base + repairPath + artifactPath + '?format=diff');
        expect(artifact.status).toBe(200);
        expect(artifact.headers.get('content-disposition')).toMatch(/^attachment;/);
        expect(await artifact.text()).toContain('diff --git');
        expect((await fetch(base + campaignPath + artifactPath)).status).toBe(404);
        expect(await read(campaignPath + '/supervisor')).toMatchObject({
          enabled: false,
          status: 'unavailable',
        });
        expect(await read(campaignPath + '/receipts')).toEqual({ items: [], nextCursor: null });
        expect(await read(campaignPath + '/morning-report')).toMatchObject({
          runId: campaign.runId,
          headline: 'Checkout campaign evidence',
        });
        expect(await read(repairPath + '/morning-report')).toMatchObject({
          stats: { candidates: 2 },
        });
        expect(
          (
            await fetch(base + campaignPath + '/blackout/interrupt', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Origin: new URL(base).origin },
              body: JSON.stringify({ workerId: 'unknown', idempotencyKey: 'test-interrupt' }),
            })
          ).status
        ).toBe(503);
        expect((await fetch(new URL('/api/notify/status', base))).status).toBe(404);
      } finally {
        await api.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 180_000);
});
