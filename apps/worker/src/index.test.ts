import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AfterlifeStore } from '@afterlife/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAfterlifeWorker } from './index.js';

const directories: string[] = [];
const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const secretText = 'sk-live-test-secret-value';

afterEach(() => {
  vi.restoreAllMocks();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('worker execution failure persistence', () => {
  it('persists safe failure classification while holding the run lease', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-worker-failure-'));
    directories.push(directory);
    const artifactsRoot = join(directory, 'artifacts');
    mkdirSync(artifactsRoot, { recursive: true });
    const store = new AfterlifeStore(join(directory, 'afterlife.sqlite'));
    const projectId = randomUUID();
    const runId = randomUUID();
    const now = new Date().toISOString();
    vi.spyOn(console, 'error').mockImplementation(() => {});

    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: runId,
      name: 'Worker failure fixture',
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
      metadata: { workflowType: 'checkout-experiment', experimentPlan: secretText },
    });

    try {
      await expect(
        runAfterlifeWorker({
          store,
          runId,
          artifactsRoot,
          leaseDurationMs: 1000,
        })
      ).rejects.toThrow('category=validation');

      expect(store.getRun(runId)?.status).toBe('failed');
      const events = store.listRunEvents(runId);
      expect(events).toEqual([
        expect.objectContaining({
          eventType: 'worker.lease_acquired',
          payload: {
            fencingToken: 1,
            takeover: false,
            previousFencingToken: null,
            previousLeaseExpired: false,
          },
        }),
        expect.objectContaining({
          eventType: 'worker.execution_failed',
          payload: {
            errorName: 'ZodError',
            errorCode: null,
            category: 'validation',
          },
        }),
      ]);
      expect(JSON.stringify(events)).not.toContain(secretText);
      expect(console.error).toHaveBeenCalledWith(expect.stringContaining('category=validation'));
      expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(secretText);
    } finally {
      store.close();
    }
  });
});
