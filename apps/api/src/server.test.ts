import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { AfterlifeStore } from '@afterlife/storage';
import { describe, expect, it } from 'vitest';
import { createDashboardApi } from './server.js';

describe('repair history API', () => {
  it('returns lifecycle history for the selected repair run', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-repair-history-api-'));
    const dbPath = join(directory, 'afterlife.sqlite');
    const store = new AfterlifeStore(dbPath);
    const runId = randomUUID();
    const projectId = randomUUID();
    const taskId = randomUUID();
    const candidateId = randomUUID();
    const now = '2026-12-20T12:00:00.000Z';
    try {
      store.saveProject({
        id: projectId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: runId,
        name: 'Repair history API fixture',
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
        evidenceReferences: [],
      });
      store.saveRun({
        id: runId,
        schemaVersion: 1,
        createdAt: now,
        correlationId: runId,
        projectId,
        status: 'created',
        executionMode: 'fixture_test',
        sequenceNumber: 0,
        sourceRevision: 'a'.repeat(40),
        configurationHash: 'b'.repeat(64),
        attemptNumber: 1,
        evidenceReferences: [],
        metadata: {},
      });
      store.createRepairWorkflow({
        taskId,
        runId,
        failureFingerprint: 'c'.repeat(64),
        status: 'planned',
        payload: {
          task: { executionMode: 'fixture_test' },
          finalResult: { candidates: [{ candidateId, verdict: { blockingReasons: [] } }] },
        },
        createdAt: now,
        updatedAt: now,
      });
      store.appendRepairWorkflowEvent({
        taskId,
        sequenceNumber: 0,
        occurredAt: now,
        eventType: 'repair.candidate.state_changed',
        payload: {
          candidateId,
          from: null,
          to: 'PROPOSED',
          reasonCodes: [],
        },
      });
      const api = createDashboardApi(dbPath, join(directory, 'artifacts'));
      try {
        api.server.listen(0, '127.0.0.1');
        await once(api.server, 'listening');
        const address = api.server.address();
        if (!address || typeof address === 'string') throw new Error('Missing API address');
        const response = await fetch(
          `http://127.0.0.1:${address.port}/api/v1/runs/${runId}/repair-history`
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({
          runId,
          workflows: [
            {
              taskId,
              candidates: [
                {
                  candidateId,
                  origin: 'fixture_test',
                  lifecycleTransitions: [{ from: null, to: 'PROPOSED' }],
                },
              ],
            },
          ],
        });
      } finally {
        await api.close();
      }
    } finally {
      store.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
