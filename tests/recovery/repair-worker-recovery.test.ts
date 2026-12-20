import { randomUUID } from 'node:crypto';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { trustedChildPath } from '@afterlife/domain';
import { resolveExecutable } from '@afterlife/integrations';
import {
  CHECKOUT_CONTRACT,
  checkoutFixtureRevision,
  createCheckoutExperimentPlan,
  runCheckoutExperimentCampaign,
} from '@afterlife/experiments';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import { buildRepairEvidencePackage } from '@afterlife/repair';
import { afterEach, describe, expect, it } from 'vitest';
import { assertRecoveryReceipt } from './recovery-receipt-assertions.js';

const root = resolve('.');
const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const directories: string[] = [];
const workerOutput = new WeakMap<ChildProcess, string[]>();

function capturedOutput(child: ChildProcess): string {
  return workerOutput.get(child)?.join('') ?? '';
}

function repairWorkflowDiagnostics(
  store: AfterlifeStore,
  runId: string,
  taskId: string,
  artifactsPath: string
): string {
  const artifactStore = new RunArtifactStore(store, artifactsPath);
  const candidateSuiteOutputs = store
    .listArtifacts(runId)
    .filter((artifact) => artifact.name.startsWith('repair-candidate-suite-output-'))
    .map((artifact) => {
      let content: unknown;
      try {
        content = JSON.parse(artifactStore.read(runId, artifact.id).toString('utf8')) as unknown;
      } catch {
        content = { readError: 'candidate_suite_output_artifact_unavailable' };
      }
      return {
        artifactId: artifact.id,
        logicalReference: artifact.logicalReference,
        name: artifact.name,
        content,
      };
    });
  return JSON.stringify(
    {
      run: store.getRun(runId),
      workflow: store.getRepairWorkflow(taskId),
      steps: store.listRepairWorkflowSteps(taskId),
      events: store.listRepairWorkflowEvents(taskId),
      externalOperations: store.listExternalOperations(runId),
      candidateSuiteOutputs,
    },
    null,
    2
  );
}

function makeDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-repair-recovery-'));
  directories.push(directory);
  return directory;
}

function revisionAtRoot(): string {
  const git = resolveExecutable('git');
  if (git === undefined) throw new Error('Git is unavailable to the recovery fixture.');
  return execFileSync(git, ['rev-parse', 'HEAD'], {
    cwd: root,
    env: {
      PATH: trustedChildPath([process.execPath]),
      ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
    },
    encoding: 'utf8',
  }).trim();
}

function prepareSourceFixture(sourceRoot: string, sourceRevision: string): string {
  const fixtureRoot = join(sourceRoot, 'fixtures', 'checkout');
  mkdirSync(dirname(fixtureRoot), { recursive: true });
  const dependencyRoot = process.env.AFTERLIFE_REPAIR_DEPENDENCY_ROOT ?? root;
  symlinkSync(
    realpathSync(resolve(dependencyRoot, 'node_modules')),
    join(sourceRoot, 'node_modules'),
    'dir'
  );
  cpSync(resolve(root, 'fixtures/checkout'), fixtureRoot, { recursive: true });
  rmSync(join(fixtureRoot, 'src/repair-idempotency.regression.test.ts'), { force: true });

  const git = resolveExecutable('git');
  if (git === undefined) throw new Error('Git is unavailable to the recovery fixture.');
  const processSource = execFileSync(
    git,
    ['show', `${sourceRevision}:fixtures/checkout/src/process.ts`],
    {
      cwd: root,
      env: {
        PATH: trustedChildPath([git]),
        ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
      },
      encoding: 'utf8',
    }
  );
  writeFileSync(join(fixtureRoot, 'src/process.ts'), processSource, 'utf8');
  const typescript = resolveExecutable('tsc');
  if (typescript === undefined)
    throw new Error('TypeScript is unavailable to the recovery fixture.');
  const recoveryTsConfig = join(fixtureRoot, 'tsconfig.recovery.json');
  writeFileSync(
    recoveryTsConfig,
    `${JSON.stringify(
      {
        extends: resolve(dependencyRoot, 'tsconfig.base.json'),
        compilerOptions: { composite: false, outDir: './dist', rootDir: './src' },
        include: ['src/**/*'],
      },
      null,
      2
    )}\n`,
    'utf8'
  );
  rmSync(join(fixtureRoot, 'dist'), { recursive: true, force: true });
  execFileSync(typescript, ['--project', 'tsconfig.recovery.json'], {
    cwd: fixtureRoot,
    env: {
      PATH: trustedChildPath([typescript]),
      ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
    },
    encoding: 'utf8',
    stdio: 'inherit',
  });
  rmSync(recoveryTsConfig, { force: true });
  return fixtureRoot;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

async function waitForFile(
  child: ChildProcess,
  path: string,
  timeoutMs: number,
  failureDetails?: () => string
): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (existsSync(path)) return;
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Repair worker exited before completing the durable step.\n${capturedOutput(child)}\n${failureDetails?.() ?? ''}`
      );
    }
    await delay(20);
  }
  throw new Error('Timed out waiting for the repair durable step.');
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | null> {
  if (child.exitCode !== null || child.signalCode !== null) return child.exitCode;
  const exitEvent = once(child, 'exit').then(([code]) => code as number | null);
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Repair worker did not exit in time.')), timeoutMs);
  });
  try {
    return await Promise.race([exitEvent, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function launchWorker(input: {
  readonly dbPath: string;
  readonly artifactsPath: string;
  readonly runId: string;
  readonly callLog: string;
  readonly blockedStep: string;
  readonly sourceRoot: string;
  readonly reachedFile?: string;
  readonly resume: boolean;
}): ChildProcess {
  const env: NodeJS.ProcessEnv = {
    PATH: trustedChildPath([process.execPath]),
    NODE_ENV: 'test',
    AFTERLIFE_DB_PATH: input.dbPath,
    AFTERLIFE_ARTIFACTS_DIR: input.artifactsPath,
    AFTERLIFE_WORKER_LEASE_MS: '1500',
    AFTERLIFE_FIXTURE_CALL_LOG: input.callLog,
    AFTERLIFE_TEST_BLOCK_REPAIR_STEP: input.blockedStep,
    AFTERLIFE_TEST_REPAIR_SOURCE_ROOT: input.sourceRoot,
    ...(input.reachedFile === undefined
      ? {}
      : {
          AFTERLIFE_TEST_REPAIR_STEP_REACHED_FILE: input.reachedFile,
          AFTERLIFE_TEST_REPAIR_STEP_RELEASE_FILE: join(dirname(input.reachedFile), 'release-step'),
        }),
    ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
  };
  const child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      resolve(root, 'apps/worker/src/index.ts'),
      input.resume ? 'resume' : 'run',
      input.runId,
    ],
    { cwd: root, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const output: string[] = [];
  child.stdout?.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => output.push(chunk.toString()));
  workerOutput.set(child, output);
  return child;
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe('repair worker recovery', () => {
  it('resumes a completed candidate step after SIGKILL without repeating it', async () => {
    const directory = makeDirectory();
    const dbPath = join(directory, 'afterlife.sqlite');
    const artifactsPath = join(directory, 'artifacts');
    const callLog = join(directory, 'agent-calls.log');
    const reachedFile = join(directory, 'repair-step-reached');
    const candidateVerification = process.env.AFTERLIFE_REPAIR_CANDIDATE_VERIFICATION === '1';
    const blockedStep = candidateVerification
      ? 'candidate.bad.scope_audit'
      : 'candidate.good.baseline_regression';
    const candidateKinds = candidateVerification ? ['bad'] : ['good'];
    mkdirSync(artifactsPath, { recursive: true });
    const store = new AfterlifeStore(dbPath);
    const sourceRunId = randomUUID();
    const repairRunId = randomUUID();
    const projectId = randomUUID();
    const sourceRevision = revisionAtRoot();
    const sourceRoot = join(directory, 'source-root');
    const sourceFixtureRoot = prepareSourceFixture(sourceRoot, sourceRevision);
    const now = new Date().toISOString();
    const artifactStore = new RunArtifactStore(store, artifactsPath);
    const plan = createCheckoutExperimentPlan({
      runId: sourceRunId,
      variant: 'seeded_teaching',
      fixtureRevision: checkoutFixtureRevision(sourceFixtureRoot),
      contract: CHECKOUT_CONTRACT,
      budget: { maxRepetitions: 1 },
    });
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: sourceRunId,
      name: 'Repair recovery campaign',
      sourceRevision,
      configurationHash: validSha,
      evidenceReferences: [],
    });
    store.saveRun({
      id: sourceRunId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: sourceRunId,
      projectId,
      status: 'created',
      executionMode: 'fixture_test',
      sequenceNumber: 0,
      sourceRevision,
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: { workflowType: 'checkout-experiment', experimentPlan: plan },
    });
    store.updateRunStatus(sourceRunId, 'running');
    const report = await runCheckoutExperimentCampaign({
      store,
      artifactStore,
      plan,
      sourceRevision,
      configurationHash: validSha,
      runAttemptNumber: 1,
      ownerId: 'repair-recovery-source',
      workspaceRoot: join(directory, 'source-workspaces'),
      fixtureRoot: sourceFixtureRoot,
      preferredCaseIds: [],
    });
    expect(report.status, JSON.stringify(report, null, 2)).toBe('completed');
    store.updateRunStatus(sourceRunId, 'completed');

    store.saveRun({
      id: repairRunId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: repairRunId,
      projectId,
      status: 'created',
      executionMode: 'fixture_test',
      sequenceNumber: 0,
      sourceRevision,
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: { workflowType: 'repair', workspaceRoot: root },
    });
    const evidence = buildRepairEvidencePackage({
      store,
      artifactStore,
      repairRunId,
      sourceExperimentRunId: sourceRunId,
      sourceRoot,
    });
    store.createRepairWorkflow({
      taskId: evidence.task.taskId,
      runId: repairRunId,
      failureFingerprint: evidence.task.failureFingerprint,
      status: 'planned',
      payload: { task: evidence.task, candidateKinds },
      createdAt: now,
      updatedAt: now,
    });
    store.close();

    const worker = launchWorker({
      dbPath,
      artifactsPath,
      runId: repairRunId,
      callLog,
      blockedStep,
      sourceRoot,
      reachedFile,
      resume: false,
    });
    await waitForFile(worker, reachedFile, 180_000, () => {
      const failedStore = new AfterlifeStore(dbPath);
      try {
        const checkpoints = failedStore.listWorkflowCheckpoints(repairRunId);
        const collectStrings = (value: unknown): string[] => {
          if (typeof value === 'string') return [value];
          if (Array.isArray(value)) return value.flatMap(collectStrings);
          if (value !== null && typeof value === 'object') {
            return Object.values(value).flatMap(collectStrings);
          }
          return [];
        };
        const collectFailures = (value: unknown): Record<string, unknown>[] => {
          if (Array.isArray(value)) return value.flatMap(collectFailures);
          if (value === null || typeof value !== 'object') return [];
          const entry = value as Record<string, unknown>;
          const failure =
            entry.status === 'failed' || typeof entry.error === 'string'
              ? [
                  {
                    ...(typeof entry.nodeId === 'string' ? { nodeId: entry.nodeId } : {}),
                    ...(typeof entry.kind === 'string' ? { kind: entry.kind } : {}),
                    ...(typeof entry.status === 'string' ? { status: entry.status } : {}),
                    ...(typeof entry.error === 'string' ? { error: entry.error } : {}),
                    ...(typeof entry.message === 'string' ? { message: entry.message } : {}),
                  },
                ]
              : [];
          return [...failure, ...Object.values(entry).flatMap(collectFailures)];
        };
        return JSON.stringify(
          {
            run: failedStore.getRun(repairRunId),
            workflow: failedStore.getRepairWorkflow(evidence.task.taskId),
            steps: failedStore.listRepairWorkflowSteps(evidence.task.taskId),
            events: failedStore.listRepairWorkflowEvents(evidence.task.taskId),
            runEvents: failedStore.listRunEvents(repairRunId).map((event) => ({
              sequenceNumber: event.sequenceNumber,
              eventType: event.eventType,
              agentId: event.agentId,
              payload: event.payload,
            })),
            checkpoints: checkpoints.map((checkpoint) => {
              const omegaCheckpoint = checkpoint.stateData.omegaCheckpoint;
              return {
                sequenceNumber: checkpoint.sequenceNumber,
                nodeId: checkpoint.nodeId,
                completedNodes: checkpoint.completedNodes,
                stepFailures: collectFailures(omegaCheckpoint),
                agentOutput: collectStrings(omegaCheckpoint).filter(
                  (entry) => entry.includes('observedFailure') || entry.includes('The same logical')
                ),
              };
            }),
          },
          null,
          2
        );
      } finally {
        failedStore.close();
      }
    });
    expect(readFileSync(reachedFile, 'utf8').trim()).toBe(blockedStep);
    worker.kill('SIGKILL');
    await waitForExit(worker, 5000);
    expect(worker.signalCode).toBe('SIGKILL');

    const beforeResume = new AfterlifeStore(dbPath);
    const checkpointBeforeResume = beforeResume.getLatestCheckpoint(repairRunId);
    const completedStep = beforeResume.getRepairWorkflowStep(evidence.task.taskId, blockedStep);
    beforeResume.close();
    expect(completedStep).toMatchObject({ status: 'completed' });
    expect(JSON.stringify(checkpointBeforeResume?.stateData.omegaCheckpoint ?? {})).not.toMatch(
      /"promptView"\s*:/
    );
    expect(JSON.stringify(completedStep?.result ?? {})).not.toMatch(/"promptView"\s*:/);
    await delay(1600);

    const resumedWorker = launchWorker({
      dbPath,
      artifactsPath,
      runId: repairRunId,
      callLog,
      blockedStep,
      sourceRoot,
      resume: true,
    });
    const resumedExitCode = await waitForExit(resumedWorker, 300_000);
    if (resumedExitCode !== 0) {
      const failedStore = new AfterlifeStore(dbPath);
      let failureDiagnostics: string;
      try {
        failureDiagnostics = repairWorkflowDiagnostics(
          failedStore,
          repairRunId,
          evidence.task.taskId,
          artifactsPath
        );
      } finally {
        failedStore.close();
      }
      throw new Error(`${capturedOutput(resumedWorker)}\n${failureDiagnostics}`);
    }

    const recoveredStore = new AfterlifeStore(dbPath);
    try {
      const diagnostics = repairWorkflowDiagnostics(
        recoveredStore,
        repairRunId,
        evidence.task.taskId,
        artifactsPath
      );
      expect(recoveredStore.getRepairWorkflowStep(evidence.task.taskId, blockedStep)).toEqual(
        completedStep
      );
      expect(
        readFileSync(callLog, 'utf8')
          .trim()
          .split('\n')
          .filter((agentId) => agentId === 'phoenix_repair')
      ).toHaveLength(1);
      expect(recoveredStore.getRun(repairRunId), diagnostics).toMatchObject({
        status: 'completed',
      });
      expect(recoveredStore.getRepairWorkflow(evidence.task.taskId)?.status, diagnostics).toBe(
        candidateVerification ? 'rejected' : 'ready_for_review'
      );
      const receipt = assertRecoveryReceipt(recoveredStore, repairRunId, [blockedStep]);
      expect(receipt.workflowKind).toBe('repair');
      expect(receipt.resumedFromCheckpointId).toBe(checkpointBeforeResume?.id);
      expect(receipt.stepsExecutedAfterResume.length).toBeGreaterThan(0);
    } finally {
      recoveredStore.close();
    }
  }, 480_000);
});
