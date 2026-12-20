import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AfterlifeStore } from '@afterlife/storage';
import { trustedChildPath } from '@afterlife/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { assertRecoveryReceipt } from './recovery-receipt-assertions.js';

const directories: string[] = [];
const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const workerOutput = new WeakMap<ChildProcess, string[]>();

function capturedOutput(child: ChildProcess): string {
  return workerOutput.get(child)?.join('') ?? '';
}

function workerFailureEventSummary(dbPath: string, runId: string): string {
  let store: AfterlifeStore | undefined;
  try {
    store = new AfterlifeStore(dbPath);
    return JSON.stringify({
      runStatus: store.getRun(runId)?.status ?? null,
      failures: store
        .listRunEvents(runId)
        .filter((event) => event.eventType === 'worker.execution_failed')
        .map((event) => ({
          sequenceNumber: event.sequenceNumber,
          errorName:
            typeof event.payload.errorName === 'string' ? event.payload.errorName : 'unknown',
          errorCode: typeof event.payload.errorCode === 'string' ? event.payload.errorCode : null,
          category: typeof event.payload.category === 'string' ? event.payload.category : 'unknown',
        })),
    });
  } catch {
    return 'worker.failure.events=unavailable';
  } finally {
    store?.close();
  }
}

function createFixtureDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-worker-recovery-'));
  directories.push(directory);
  return directory;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForAgentCall(
  child: ChildProcess,
  logPath: string,
  agentId: string,
  timeoutMs: number,
  dbPath: string,
  runId: string
): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (existsSync(logPath) && readFileSync(logPath, 'utf8').split('\n').includes(agentId)) {
      return;
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        [
          `Worker exited before fixture agent ${agentId} began.`,
          capturedOutput(child),
          workerFailureEventSummary(dbPath, runId),
        ].join('\n')
      );
    }
    await delay(20);
  }
  throw new Error(`Timed out waiting for fixture agent ${agentId}.`);
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | null> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return child.exitCode;
  }
  const exitEvent = once(child, 'exit').then(([code]) => code as number | null);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Worker did not exit before the timeout.')),
      timeoutMs
    );
  });
  try {
    return await Promise.race([exitEvent, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function launchWorker(options: {
  readonly dbPath: string;
  readonly artifactsPath: string;
  readonly runId: string;
  readonly callLog: string;
  readonly blockChaos: boolean;
  readonly leaseDurationMs: number;
  readonly releaseFile?: string;
}): ChildProcess {
  const env: NodeJS.ProcessEnv = {
    PATH: trustedChildPath([process.execPath]),
    AFTERLIFE_DB_PATH: options.dbPath,
    AFTERLIFE_ARTIFACTS_DIR: options.artifactsPath,
    AFTERLIFE_WORKER_LEASE_MS: String(options.leaseDurationMs),
    AFTERLIFE_FIXTURE_CALL_LOG: options.callLog,
    ...(options.blockChaos ? { AFTERLIFE_FIXTURE_BLOCK_AGENT: 'chaos' } : {}),
    ...(options.releaseFile === undefined
      ? {}
      : { AFTERLIFE_FIXTURE_RELEASE_FILE: options.releaseFile }),
    ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
  };
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      resolve('apps/worker/src/index.ts'),
      options.blockChaos ? 'run' : 'resume',
      options.runId,
    ],
    {
      cwd: resolve('.'),
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  const output: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  workerOutput.set(child, output);
  return child;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('worker process recovery', () => {
  it('resumes from the last durable checkpoint after SIGKILL without repeating completed agents', async () => {
    const directory = createFixtureDirectory();
    const dbPath = join(directory, 'afterlife.sqlite');
    const artifactsPath = join(directory, 'artifacts');
    const callLog = join(directory, 'agent-calls.log');
    const releaseFile = join(directory, 'release-chaos');
    const leaseDurationMs = 1000;
    writeFileSync(callLog, '');
    mkdirSync(artifactsPath, { recursive: true });

    const store = new AfterlifeStore(dbPath);
    const projectId = randomUUID();
    const runId = randomUUID();
    const now = new Date().toISOString();
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: runId,
      name: 'Recovery fixture',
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
    store.close();

    const firstWorker = launchWorker({
      dbPath,
      artifactsPath,
      runId,
      callLog,
      blockChaos: true,
      leaseDurationMs,
      releaseFile,
    });
    await waitForAgentCall(firstWorker, callLog, 'chaos', 15_000, dbPath, runId);
    firstWorker.kill('SIGKILL');
    await waitForExit(firstWorker, 5000);
    expect(firstWorker.signalCode).toBe('SIGKILL');
    await delay(leaseDurationMs + 200);

    const beforeResumeStore = new AfterlifeStore(dbPath);
    const checkpointBeforeResume = beforeResumeStore.getLatestCheckpoint(runId);
    beforeResumeStore.close();
    expect(checkpointBeforeResume?.completedNodes).toContain('atlas');
    expect(checkpointBeforeResume?.completedNodes).toContain('sample_observation');

    const resumedWorker = launchWorker({
      dbPath,
      artifactsPath,
      runId,
      callLog,
      blockChaos: false,
      leaseDurationMs,
    });
    const resumedExitCode = await waitForExit(resumedWorker, 20_000);
    if (resumedExitCode !== 0) {
      throw new Error(
        [
          `Resumed worker exited with status ${resumedExitCode}.`,
          capturedOutput(resumedWorker),
          workerFailureEventSummary(dbPath, runId),
        ].join('\n')
      );
    }

    const recoveredStore = new AfterlifeStore(dbPath);
    try {
      const recoveredRun = recoveredStore.getRun(runId);
      const calls = readFileSync(callLog, 'utf8').trim().split('\n');
      expect(recoveredRun).toMatchObject({
        status: 'completed',
        attemptNumber: 2,
      });
      expect(calls.filter((agentId) => agentId === 'atlas')).toHaveLength(1);
      expect(calls.filter((agentId) => agentId === 'chaos')).toHaveLength(2);
      expect(calls.filter((agentId) => agentId === 'phoenix')).toHaveLength(1);
      expect(calls.filter((agentId) => agentId === 'argus')).toHaveLength(1);
      expect(recoveredStore.listObservations(runId)).toHaveLength(1);
      expect(
        recoveredStore
          .listWorkflowCheckpoints(runId)
          .some((checkpoint) => checkpoint.completedNodes.includes('sample_observation'))
      ).toBe(true);
      expect(
        recoveredStore
          .listWorkflowCheckpoints(runId)
          .some((checkpoint) => checkpoint.attemptNumber === 1)
      ).toBe(true);
      expect(
        recoveredStore
          .listWorkflowCheckpoints(runId)
          .some((checkpoint) => checkpoint.attemptNumber === 2)
      ).toBe(true);
      expect(
        recoveredStore
          .listRunEvents(runId)
          .filter(
            (event) =>
              event.eventType === 'workflow.step.started' && event.agentId === 'sample_observation'
          )
      ).toHaveLength(1);
      const receipt = assertRecoveryReceipt(recoveredStore, runId, ['atlas', 'sample_observation']);
      expect(receipt.workflowKind).toBe('agent_review');
      expect(receipt.resumedFromCheckpointId).toBe(checkpointBeforeResume?.id);
      expect(receipt.stepsExecutedAfterResume).toContain('chaos');
      const samplePath = process.env.AFTERLIFE_RECOVERY_RECEIPT_SAMPLE_PATH;
      if (samplePath !== undefined) {
        writeFileSync(samplePath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 });
      }
    } finally {
      recoveredStore.close();
    }
  }, 60_000);
});
