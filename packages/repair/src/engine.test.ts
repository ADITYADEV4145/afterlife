import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AfterlifeStore } from '@afterlife/storage';
import { afterEach, describe, expect, it } from 'vitest';
import { parseTirionMaxModelRequests, runDurableStep } from './engine.js';

const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const directories: string[] = [];

function makeStore() {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-repair-step-'));
  directories.push(directory);
  const store = new AfterlifeStore(join(directory, 'afterlife.sqlite'));
  const runId = randomUUID();
  const projectId = randomUUID();
  const taskId = randomUUID();
  const now = new Date().toISOString();
  store.saveProject({
    id: projectId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    name: 'Repair durable step test',
    sourceRevision: 'a'.repeat(40),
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
    sourceRevision: 'a'.repeat(40),
    configurationHash: validSha,
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: { workflowType: 'repair' },
  });
  store.createRepairWorkflow({
    taskId,
    runId,
    failureFingerprint: 'b'.repeat(64),
    status: 'planned',
    payload: {},
    createdAt: now,
    updatedAt: now,
  });
  return { store, taskId };
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe('durable repair steps', () => {
  it('returns a completed side effect without executing it again', async () => {
    const { store, taskId } = makeStore();
    let executions = 0;
    let afterSteps = 0;
    const input = {
      store,
      taskId,
      stepKey: 'evidence.package',
      validate: (value: unknown) => value as { value: string },
      execute: async () => {
        executions += 1;
        return { value: 'persisted' };
      },
      afterStep: async () => {
        afterSteps += 1;
      },
    };
    try {
      await expect(runDurableStep(input)).resolves.toMatchObject({
        status: 'completed',
        result: { value: 'persisted' },
      });
      await expect(runDurableStep(input)).resolves.toMatchObject({
        status: 'completed',
        result: { value: 'persisted' },
      });
      expect(executions).toBe(1);
      expect(afterSteps).toBe(1);
      expect(store.getRepairWorkflowStep(taskId, 'evidence.package')).toMatchObject({
        status: 'completed',
      });
    } finally {
      store.close();
    }
  });

  it('reconciles a locally repeatable operation left in a started state', async () => {
    const { store, taskId } = makeStore();
    store.beginRepairWorkflowStep({ taskId, stepKey: 'candidate.good.tests' });
    try {
      await expect(
        runDurableStep({
          store,
          taskId,
          stepKey: 'candidate.good.tests',
          validate: (value: unknown) => value as { testDigest: string },
          execute: async () => ({ testDigest: validSha }),
          reconcile: async () => ({ testDigest: validSha }),
        })
      ).resolves.toMatchObject({
        status: 'completed',
        result: { testDigest: validSha },
      });
      expect(store.getRepairWorkflowStep(taskId, 'candidate.good.tests')).toMatchObject({
        status: 'completed',
        result: { testDigest: validSha },
      });
    } finally {
      store.close();
    }
  });

  it('holds an unreconciled ambiguous step for review', async () => {
    const { store, taskId } = makeStore();
    store.beginRepairWorkflowStep({ taskId, stepKey: 'candidate.good.tirion' });
    try {
      await expect(
        runDurableStep({
          store,
          taskId,
          stepKey: 'candidate.good.tirion',
          validate: (value: unknown) => value as { result: string },
          execute: async () => ({ result: 'must not run' }),
        })
      ).resolves.toEqual({ status: 'ambiguous', result: null });
      expect(store.getRepairWorkflowStep(taskId, 'candidate.good.tirion')).toMatchObject({
        status: 'ambiguous',
      });
    } finally {
      store.close();
    }
  });
});

describe('Tirion model request budget', () => {
  it('defaults to eight and accepts integer limits from one through thirty-two', () => {
    expect(parseTirionMaxModelRequests(undefined)).toBe(8);
    expect(parseTirionMaxModelRequests('1')).toBe(1);
    expect(parseTirionMaxModelRequests('32')).toBe(32);
  });

  it.each(['', '0', '33', '1.5', 'invalid'])('rejects invalid environment value %j', (value) => {
    expect(() => parseTirionMaxModelRequests(value)).toThrow(
      'AFTERLIFE_TIRION_MAX_MODEL_REQUESTS must be an integer from 1 to 32.'
    );
  });
});
