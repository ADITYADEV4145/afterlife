import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { AfterlifeStore } from '@afterlife/storage';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildTirionCandidatePrompt,
  candidateReplayRunId,
  parseTirionMaxModelRequests,
  runDurableStep,
  TIRION_REGRESSION_TEST_PROMPT,
  TIRION_STOP_INSTRUCTIONS,
  withProtectedFixtureAudit,
} from './engine.js';
import { REPAIR_FORBIDDEN_FILES } from './evidence.js';
import { LOKI_PROTECTED_VERIFICATION_FILES } from './loki.js';
import { candidateDiffAuditSchema } from './workspace.js';

const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const directories: string[] = [];
const projectRoot = resolve(import.meta.dirname, '../../..');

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

describe('protected fixture audit', () => {
  it('rejects protected fixture changes and preserves the audit without changes', () => {
    const candidateRoot = mkdtempSync(join(tmpdir(), 'afterlife-protected-audit-'));
    directories.push(candidateRoot);
    for (const path of LOKI_PROTECTED_VERIFICATION_FILES) {
      const candidatePath = resolve(candidateRoot, path);
      mkdirSync(dirname(candidatePath), { recursive: true });
      copyFileSync(resolve(projectRoot, path), candidatePath);
    }
    const audit = candidateDiffAuditSchema.parse({
      accepted: true,
      changedFiles: [],
      changedFileCount: 0,
      diffBytes: 0,
      diffSha256: 'a'.repeat(64),
      violations: [],
      patch: '',
    });

    expect(withProtectedFixtureAudit(audit, projectRoot, candidateRoot)).toEqual(audit);
    writeFileSync(resolve(candidateRoot, LOKI_PROTECTED_VERIFICATION_FILES[0]), 'modified');
    expect(withProtectedFixtureAudit(audit, projectRoot, candidateRoot)).toMatchObject({
      accepted: false,
      violations: [`verification_fixture_digest_mismatch:${LOKI_PROTECTED_VERIFICATION_FILES[0]}`],
    });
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

describe('Tirion regression harness instructions', () => {
  it('requires the protected harness and forbids candidate edits to it', () => {
    expect(TIRION_REGRESSION_TEST_PROMPT).toContain(
      "Import { replaySameIntentRetry } from './regression-harness.js'. Call it with variant 'seeded_teaching' and assert payments, orders, inventoryCommits and confirmations each equal 1. Do not write placeholder or always-passing assertions."
    );
    expect(TIRION_REGRESSION_TEST_PROMPT).toContain(TIRION_STOP_INSTRUCTIONS);
    expect(buildTirionCandidatePrompt(undefined)).toContain(
      'The defect is in fixtures/checkout/src/process.ts where idempotency keys are chosen per variant. Edit only that file. Do not create any other file.'
    );
    expect(buildTirionCandidatePrompt(undefined)).toContain(TIRION_STOP_INSTRUCTIONS);
    expect(REPAIR_FORBIDDEN_FILES).toContain('fixtures/checkout/src/regression-harness.ts');
  });
});

describe('candidate replay identities', () => {
  it('uses stable, distinct run IDs for different candidates in the same repair run', () => {
    const repairRunId = '95bc8d70-c3f3-4e82-8a2b-0fc26093c42c';
    const first = candidateReplayRunId(repairRunId, 'loki_retry_partial');

    expect(first).toBe(candidateReplayRunId(repairRunId, 'loki_retry_partial'));
    expect(first).not.toBe(candidateReplayRunId(repairRunId, 'loki_duplicate_notification'));
    expect(first).toMatch(/^repair-replay-[0-9a-f]{64}$/);
  });
});
