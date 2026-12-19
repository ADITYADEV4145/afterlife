import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AfterlifeStore } from '@afterlife/storage';
import { runAfterlifeWorker } from '../../apps/worker/src/index.js';
import { afterEach, describe, expect, it } from 'vitest';

const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('fixture worker integration', () => {
  it('runs the durable four-agent workflow and stores fixture evidence', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-fixture-worker-'));
    temporaryDirectories.push(directory);
    const store = new AfterlifeStore(join(directory, 'afterlife.sqlite'));
    const projectId = randomUUID();
    const runId = randomUUID();
    const now = new Date().toISOString();
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: runId,
      name: 'Worker integration fixture',
      sourceRevision: 'fixture-revision',
      configurationHash: validSha,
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
      sourceRevision: 'fixture-revision',
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {},
    });

    try {
      await expect(
        runAfterlifeWorker({
          store,
          runId,
          artifactsRoot: join(directory, 'artifacts'),
        })
      ).resolves.toMatchObject({
        runId,
        status: 'completed',
        workflowStatus: 'succeeded',
      });

      expect(store.listObservations(runId)).toMatchObject([
        {
          metricName: 'payment_to_order_invariant',
          dimensions: {
            fixtureId: 'checkout-commit',
            outcome: 'preserved',
          },
        },
      ]);
      expect(
        store.listRunEvents(runId).some((event) => event.eventType === 'workflow.finished')
      ).toBe(true);
      expect(store.listWorkflowCheckpoints(runId).length).toBeGreaterThan(0);
    } finally {
      store.close();
    }
  });
});
