import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { trustedChildPath } from '@afterlife/domain';
import { AfterlifeStore } from '@afterlife/storage';
import {
  CHECKOUT_CONTRACT,
  checkoutFixtureRevision,
  createCheckoutExperimentPlan,
} from '@afterlife/experiments';
import { afterEach, describe, expect, it } from 'vitest';
import { assertRecoveryReceipt } from './recovery-receipt-assertions.js';

const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const directories: string[] = [];
const workerOutput = new WeakMap<ChildProcess, string>();

function makeDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-experiment-recovery-'));
  directories.push(directory);
  return directory;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForFile(
  child: ChildProcess,
  filePath: string,
  timeoutMs: number,
  getDiagnosis: () => string
): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (existsSync(filePath)) return;
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Experiment worker exited before reaching its held fixture boundary: ${workerOutput.get(child) ?? ''}\n${getDiagnosis()}`
      );
    }
    await delay(20);
  }
  throw new Error('Timed out waiting for the experiment boundary handshake.');
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | null> {
  if (child.exitCode !== null || child.signalCode !== null) return child.exitCode;
  const exitEvent = once(child, 'exit').then(([code]) => code as number | null);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Experiment worker did not exit in time.')),
      timeoutMs
    );
  });
  try {
    return await Promise.race([exitEvent, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function launchExperimentWorker(options: {
  readonly dbPath: string;
  readonly artifactsPath: string;
  readonly runId: string;
  readonly experimentId: string;
  readonly boundaryId: string;
  readonly reachedFile: string;
  readonly releaseFile: string;
  readonly resume: boolean;
}): ChildProcess {
  const env: NodeJS.ProcessEnv = {
    PATH: trustedChildPath([process.execPath]),
    NODE_ENV: 'test',
    AFTERLIFE_DB_PATH: options.dbPath,
    AFTERLIFE_ARTIFACTS_DIR: options.artifactsPath,
    AFTERLIFE_WORKER_LEASE_MS: '5000',
    AFTERLIFE_TEST_BLOCK_EXPERIMENT_ID: options.experimentId,
    AFTERLIFE_TEST_EXPERIMENT_REACHED_FILE: options.reachedFile,
    AFTERLIFE_TEST_EXPERIMENT_RELEASE_FILE: options.releaseFile,
    ...(options.resume ? {} : { AFTERLIFE_TEST_BLOCK_BOUNDARY_ID: options.boundaryId }),
    ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
  };
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      resolve('apps/worker/src/index.ts'),
      options.resume ? 'resume' : 'run',
      options.runId,
    ],
    { cwd: resolve('.'), env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  workerOutput.set(child, '');
  const captureOutput = (chunk: Buffer): void => {
    workerOutput.set(child, `${workerOutput.get(child) ?? ''}${chunk.toString()}`.slice(-20_000));
  };
  child.stdout?.on('data', captureOutput);
  child.stderr?.on('data', captureOutput);
  return child;
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe('checkout experiment worker recovery', () => {
  it('preserves completed experiment digests and resumes an interrupted owned fixture attempt', async () => {
    const directory = makeDirectory();
    const dbPath = join(directory, 'afterlife.sqlite');
    const artifactsPath = join(directory, 'artifacts');
    const reachedFile = join(directory, 'boundary-reached.json');
    const releaseFile = join(directory, 'release-boundary');
    mkdirSync(artifactsPath, { recursive: true });
    const store = new AfterlifeStore(dbPath);
    const projectId = randomUUID();
    const runId = randomUUID();
    const now = new Date().toISOString();
    const plan = createCheckoutExperimentPlan({
      runId,
      variant: 'reference',
      fixtureRevision: checkoutFixtureRevision(),
      contract: CHECKOUT_CONTRACT,
      budget: { maxRepetitions: 1 },
    });
    const interruptedCase = plan.cases.find((entry) => entry.boundaryId === 'after_payment_commit');
    if (interruptedCase === undefined || interruptedCase.boundaryId === null) {
      throw new Error('Expected interruption case is missing.');
    }
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: runId,
      name: 'Checkout experiment recovery fixture',
      sourceRevision: validSha,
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
      sourceRevision: validSha,
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {
        workspaceRoot: directory,
        workflowType: 'checkout-experiment',
        experimentPlan: plan,
      },
    });
    store.close();

    const worker = launchExperimentWorker({
      dbPath,
      artifactsPath,
      runId,
      experimentId: interruptedCase.experimentId,
      boundaryId: interruptedCase.boundaryId,
      reachedFile,
      releaseFile,
      resume: false,
    });
    await waitForFile(worker, reachedFile, 90_000, () => {
      const diagnosisStore = new AfterlifeStore(dbPath);
      try {
        return JSON.stringify({
          runStatus: diagnosisStore.getRun(runId)?.status,
          checkpoints: diagnosisStore.listWorkflowCheckpoints(runId).map((checkpoint) => ({
            sequenceNumber: checkpoint.sequenceNumber,
            nodeId: checkpoint.nodeId,
            completedNodes: checkpoint.completedNodes,
          })),
          cases: diagnosisStore.listExperimentCases(runId).map((entry) => ({
            experimentId: entry.experimentId,
            boundaryId: entry.boundaryId,
            status: entry.status,
            attempts: diagnosisStore
              .listExperimentCaseAttempts(entry.experimentId)
              .map((attempt) => ({
                status: attempt.status,
                outcome: attempt.outcome,
                resultJson: attempt.resultJson,
              })),
          })),
        });
      } finally {
        diagnosisStore.close();
      }
    });
    const boundaryEvidence = JSON.parse(readFileSync(reachedFile, 'utf8')) as {
      readonly boundaryId: string;
      readonly experimentId: string;
    };
    expect(boundaryEvidence).toMatchObject({
      experimentId: interruptedCase.experimentId,
      boundaryId: 'after_payment_commit',
    });
    worker.kill('SIGKILL');
    await waitForExit(worker, 5000);
    expect(worker.signalCode).toBe('SIGKILL');

    const beforeResume = new AfterlifeStore(dbPath);
    const checkpointBeforeResume = beforeResume.getLatestCheckpoint(runId);
    const completedBefore = beforeResume
      .listExperimentCases(runId)
      .filter((entry) => entry.status === 'completed')
      .map((entry) => ({
        experimentId: entry.experimentId,
        attempts: beforeResume
          .listExperimentCaseAttempts(entry.experimentId)
          .filter((attempt) => attempt.status === 'completed')
          .map((attempt) => ({
            attemptId: attempt.attemptId,
            artifactDigest: attempt.artifactDigest,
          })),
      }));
    beforeResume.close();
    expect(completedBefore.length).toBeGreaterThan(0);
    writeFileSync(releaseFile, '');
    await delay(5100);

    const resumedWorker = launchExperimentWorker({
      dbPath,
      artifactsPath,
      runId,
      experimentId: interruptedCase.experimentId,
      boundaryId: interruptedCase.boundaryId,
      reachedFile,
      releaseFile,
      resume: true,
    });
    const resumedExitCode = await waitForExit(resumedWorker, 90_000);
    if (resumedExitCode !== 0) {
      const diagnosisStore = new AfterlifeStore(dbPath);
      try {
        const diagnosis = {
          runStatus: diagnosisStore.getRun(runId)?.status,
          checkpoints: diagnosisStore.listWorkflowCheckpoints(runId).map((checkpoint) => ({
            sequenceNumber: checkpoint.sequenceNumber,
            nodeId: checkpoint.nodeId,
            completedNodes: checkpoint.completedNodes,
          })),
          cases: diagnosisStore.listExperimentCases(runId).map((entry) => ({
            boundaryId: entry.boundaryId,
            status: entry.status,
            attemptStatuses: diagnosisStore
              .listExperimentCaseAttempts(entry.experimentId)
              .map((attempt) => attempt.status),
          })),
        };
        throw new Error(
          `Resumed experiment worker exited ${resumedExitCode}: ${workerOutput.get(resumedWorker) ?? ''}\n${JSON.stringify(diagnosis)}`
        );
      } finally {
        diagnosisStore.close();
      }
    }
    expect(resumedExitCode).toBe(0);

    const recoveredStore = new AfterlifeStore(dbPath);
    try {
      expect(recoveredStore.getRun(runId)).toMatchObject({ status: 'completed', attemptNumber: 2 });
      expect(
        recoveredStore.listExperimentCases(runId).every((entry) => entry.status === 'completed')
      ).toBe(true);
      for (const completed of completedBefore) {
        const current = recoveredStore
          .listExperimentCaseAttempts(completed.experimentId)
          .filter((attempt) => attempt.status === 'completed')
          .map((attempt) => ({
            attemptId: attempt.attemptId,
            artifactDigest: attempt.artifactDigest,
          }));
        expect(current).toEqual(completed.attempts);
      }
      const recoveredAttempts = recoveredStore.listExperimentCaseAttempts(
        interruptedCase.experimentId
      );
      expect(recoveredAttempts.map((attempt) => attempt.status)).toEqual([
        'interrupted',
        'completed',
      ]);
      expect(recoveredAttempts[0]?.resultJson).toMatchObject({
        reason: 'abandoned_worker_loss',
      });
      expect(recoveredStore.listActiveExperimentOwnedProcesses(runId)).toHaveLength(0);
      const receipt = assertRecoveryReceipt(
        recoveredStore,
        runId,
        completedBefore.map((completed) => completed.experimentId)
      );
      expect(receipt.workflowKind).toBe('experiment_campaign');
      expect(receipt.outcome).toBe('completed');
      expect(receipt.resumedFromCheckpointId).toBe(checkpointBeforeResume?.id);
      expect(receipt.stepsExecutedAfterResume).toContain(interruptedCase.experimentId);
    } finally {
      recoveredStore.close();
    }
  }, 180_000);
});
