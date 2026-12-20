import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, realpathSync, statSync, symlinkSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type { ExecutionMode } from '@afterlife/domain';
import { resolveExecutable } from '@afterlife/integrations';
import type { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import type { RepairTask } from './contracts.js';
import { runCandidateCommand, type CandidateCommandResult } from './workspace.js';

const REGRESSION_TEST_PATH = 'fixtures/checkout/src/repair-idempotency.regression.test.ts';
const EXPECTED_BASELINE_FAILURE = 'invariant I1: one successful payment per logical intent';
const MAX_SUITE_OUTPUT_TAIL_BYTES = 16 * 1024;
const SECRET_ENV_NAME = /_(?:TOKEN|KEY|SECRET|PASSWORD)$/i;

export interface ExistingTestSuiteOutput {
  readonly name: 'unit' | 'integration' | 'recovery';
  readonly stdoutTail: string;
  readonly stderrTail: string;
}

export interface ExistingTestOutputArtifactReference {
  readonly artifactId: string;
  readonly logicalReference: string;
  readonly name: string;
  readonly digestSha256: string;
  readonly sizeBytes: number;
}

const CANDIDATE_WORKSPACES = [
  ['domain', 'packages/domain'],
  ['storage', 'packages/storage'],
  ['fixture-checkout', 'fixtures/checkout'],
  ['experiments', 'packages/experiments'],
  ['integrations', 'packages/integrations'],
  ['agents', 'packages/agents'],
  ['orchestration', 'packages/orchestration'],
  ['worker', 'apps/worker'],
  ['cli', 'apps/cli'],
] as const;

export interface CandidateCommandEvidence {
  readonly status: 'passed' | 'failed' | 'timed_out' | 'output_exceeded';
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly outputDigest: string;
  readonly outputBytes: number;
  readonly testCount: number;
  readonly expectedInvariantFailure: boolean;
}

export interface RegressionEvidence {
  readonly outcome: 'expected_failure' | 'passed' | 'failed' | 'not_run';
  readonly command: CandidateCommandEvidence;
}

export interface ExistingTestEvidence {
  readonly status: 'passed' | 'failed';
  readonly expectedBehaviorChange: 'seeded_fixture_repaired' | null;
  readonly outputArtifact: ExistingTestOutputArtifactReference;
  readonly suites: readonly {
    readonly name: 'unit' | 'integration' | 'recovery';
    readonly command: CandidateCommandEvidence;
  }[];
  readonly passedTestCount: number;
  readonly totalTestCount: number;
}

export function repairArtifactsAreAvailable(input: {
  readonly record: unknown;
  readonly runId: string;
  readonly store: AfterlifeStore;
  readonly artifactStore: RunArtifactStore;
}): boolean {
  const references: Array<{ readonly artifactId: string; readonly digestSha256: string }> = [];
  const seen = new WeakSet<object>();
  let invalidReference = false;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    if (seen.has(value)) return;
    seen.add(value);
    const entry = value as Record<string, unknown>;
    if (typeof entry.artifactId === 'string') {
      if (typeof entry.digestSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(entry.digestSha256)) {
        invalidReference = true;
      } else {
        references.push({
          artifactId: entry.artifactId,
          digestSha256: entry.digestSha256.toLowerCase(),
        });
      }
    }
    Object.values(entry).forEach(visit);
  };
  visit(input.record);
  if (invalidReference || references.length === 0) return false;
  return references.every((reference) => {
    const artifact = input.store.getArtifact(reference.artifactId);
    if (
      artifact === null ||
      artifact.runId !== input.runId ||
      artifact.digestSha256.toLowerCase() !== reference.digestSha256
    ) {
      return false;
    }
    try {
      const bytes = input.artifactStore.read(input.runId, reference.artifactId);
      return createHash('sha256').update(bytes).digest('hex') === reference.digestSha256;
    } catch {
      return false;
    }
  });
}

export function repairCandidateOriginIsIdentified(input: {
  readonly executionMode: ExecutionMode;
  readonly task: RepairTask;
  readonly runId: string;
  readonly candidateId: string | null;
  readonly fixtureLabel: string | null;
  readonly patchArtifact: unknown;
  readonly store: AfterlifeStore;
  readonly artifactStore: RunArtifactStore;
}): boolean {
  if (input.executionMode === 'fixture_test') {
    const patchReference = input.patchArtifact as {
      readonly artifactId?: unknown;
      readonly digestSha256?: unknown;
    } | null;
    const artifactId = patchReference?.artifactId;
    const digest = patchReference?.digestSha256;
    return (
      input.fixtureLabel === 'fixture' &&
      typeof artifactId === 'string' &&
      typeof digest === 'string' &&
      /^[a-f0-9]{64}$/i.test(digest)
    );
  }
  if (input.executionMode === 'live') {
    if (input.candidateId === null) return false;
    return input.store
      .listExternalOperations(input.runId)
      .some(
        (operation) =>
          operation.serviceName === 'tirion' &&
          operation.operationName === 'repair_candidate_generation' &&
          operation.payload.candidateId === input.candidateId &&
          operation.status === 'completed' &&
          operation.evidenceReferences.some((reference) => /^tirion-session:.+/.test(reference))
      );
  }
  const attemptId = input.task.minimalReproduction?.attemptId;
  const sourceRunId = input.task.sourceExperimentRunId;
  if (typeof attemptId !== 'string' || typeof sourceRunId !== 'string') return false;
  const attempt = input.store.getExperimentCaseAttempt(attemptId);
  const campaign = input.store.getExperimentCampaignForRun(sourceRunId);
  const experimentCase =
    attempt === null ? null : input.store.getExperimentCase(attempt.experimentId);
  if (
    attempt === null ||
    campaign === null ||
    experimentCase?.campaignId !== campaign.id ||
    attempt.status !== 'completed' ||
    attempt.artifactId === null ||
    attempt.artifactDigest === null
  ) {
    return false;
  }
  const artifact = input.store.getArtifact(attempt.artifactId);
  if (
    artifact === null ||
    artifact.runId !== sourceRunId ||
    artifact.digestSha256.toLowerCase() !== attempt.artifactDigest.toLowerCase()
  ) {
    return false;
  }
  try {
    const bytes = input.artifactStore.read(sourceRunId, attempt.artifactId);
    return (
      createHash('sha256').update(bytes).digest('hex') === attempt.artifactDigest.toLowerCase()
    );
  } catch {
    return false;
  }
}

function assertWithin(parent: string, child: string): void {
  const path = relative(parent, child);
  if (path === '' || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new Error('Candidate dependency path escapes its worktree.');
  }
}

function pathStat(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function ensureDirectory(path: string, conflict: string): void {
  const existing = pathStat(path);
  if (existing === undefined) {
    mkdirSync(path, { mode: 0o700 });
    return;
  }
  if (!existing.isDirectory() || existing.isSymbolicLink()) throw new Error(conflict);
}

function ensureDependencyLink(link: string, target: string, name: string): void {
  const existing = pathStat(link);
  if (existing !== undefined) {
    if (!existing.isSymbolicLink()) {
      throw new Error(`Candidate dependency conflicts with ${name}.`);
    }
    let existingTarget: string;
    try {
      existingTarget = realpathSync(link);
    } catch {
      throw new Error(`Candidate dependency conflicts with ${name}.`);
    }
    if (existingTarget !== realpathSync(target)) {
      throw new Error(`Candidate dependency conflicts with ${name}.`);
    }
    return;
  }
  symlinkSync(
    relative(dirname(link), target),
    link,
    statSync(target).isDirectory() ? 'dir' : 'file'
  );
}

function commandEvidence(
  result: CandidateCommandResult,
  output: string,
  expectedInvariantFailure = false
): CandidateCommandEvidence {
  const match = /Tests\s+(\d+)\s+(?:passed|failed)/.exec(output);
  const outputBytes = Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr);
  return {
    status: result.timedOut
      ? 'timed_out'
      : result.outputExceeded
        ? 'output_exceeded'
        : result.exitCode === 0
          ? 'passed'
          : 'failed',
    exitCode: result.exitCode,
    signal: result.signal,
    outputDigest: createHash('sha256').update(output).digest('hex'),
    outputBytes,
    testCount: match === null ? 0 : Number(match[1]),
    expectedInvariantFailure,
  };
}

export function prepareCandidateWorkspaceDependencies(
  candidateRoot: string,
  dependencyRoot: string
): void {
  const root = realpathSync(candidateRoot);
  const dependencyModulesRoot = realpathSync(resolve(realpathSync(dependencyRoot), 'node_modules'));
  const candidateModulesRoot = resolve(root, 'node_modules');
  ensureDirectory(candidateModulesRoot, 'Candidate node_modules conflicts with an existing path.');
  for (const entry of readdirSync(dependencyModulesRoot)) {
    if (entry === '@afterlife') continue;
    const source = resolve(dependencyModulesRoot, entry);
    if (entry.startsWith('@')) {
      const namespace = resolve(candidateModulesRoot, entry);
      ensureDirectory(namespace, `Candidate dependency namespace conflicts with ${entry}.`);
      for (const child of readdirSync(source)) {
        const target = resolve(source, child);
        ensureDependencyLink(resolve(namespace, child), target, `${entry}/${child}`);
      }
    } else {
      ensureDependencyLink(resolve(candidateModulesRoot, entry), source, entry);
    }
  }
  const namespace = resolve(candidateModulesRoot, '@afterlife');
  ensureDirectory(namespace, 'Candidate @afterlife namespace conflicts with an existing path.');
  for (const [name, relativeTarget] of CANDIDATE_WORKSPACES) {
    const target = resolve(root, relativeTarget);
    assertWithin(root, target);
    const link = resolve(namespace, name);
    const existing = pathStat(link);
    if (existing !== undefined) {
      if (!existing.isSymbolicLink() || realpathSync(link) !== realpathSync(target)) {
        throw new Error(`Candidate workspace dependency conflicts with ${name}.`);
      }
      continue;
    }
    const linkTarget = relative(dirname(link), target);
    symlinkSync(linkTarget, link, 'dir');
  }
}

async function runCandidateBuild(
  candidateRoot: string,
  repoRoot: string
): Promise<CandidateCommandEvidence> {
  const root = realpathSync(candidateRoot);
  const nodeExecutable = process.execPath;
  const tscEntry = resolve(repoRoot, 'node_modules/typescript/bin/tsc');
  const result = await runCandidateCommand({
    executable: nodeExecutable,
    args: [tscEntry, '-b', resolve(root, 'tsconfig.json'), '--pretty', 'false'],
    cwd: root,
    timeoutMs: 120_000,
    maxOutputBytes: 1_000_000,
  });
  return commandEvidence(result, `${result.stdout}\n${result.stderr}`);
}

export async function buildCandidateWorkspace(input: {
  readonly candidateRoot: string;
  readonly candidateDependencyRoot: string;
}): Promise<CandidateCommandEvidence> {
  prepareCandidateWorkspaceDependencies(input.candidateRoot, input.candidateDependencyRoot);
  return runCandidateBuild(input.candidateRoot, input.candidateDependencyRoot);
}

async function runRegressionCommand(input: {
  readonly candidateRoot: string;
  readonly repoRoot: string;
}): Promise<CandidateCommandEvidence> {
  const root = realpathSync(input.candidateRoot);
  const vitestEntry = resolve(input.repoRoot, 'node_modules/vitest/vitest.mjs');
  const result = await runCandidateCommand({
    executable: process.execPath,
    args: [
      vitestEntry,
      'run',
      '--config',
      resolve(input.repoRoot, 'vitest.repair.config.ts'),
      '--root',
      root,
      REGRESSION_TEST_PATH,
    ],
    cwd: root,
    timeoutMs: 60_000,
    maxOutputBytes: 1_000_000,
  });
  const output = `${result.stdout}\n${result.stderr}`;
  return commandEvidence(result, output, output.includes(EXPECTED_BASELINE_FAILURE));
}

export async function buildCandidateAndRunBaselineRegression(input: {
  readonly candidateRoot: string;
  readonly repoRoot: string;
}): Promise<{ readonly build: CandidateCommandEvidence; readonly regression: RegressionEvidence }> {
  const build = await runCandidateBuild(input.candidateRoot, input.repoRoot);
  if (build.status !== 'passed') {
    return { build, regression: { outcome: 'not_run', command: build } };
  }
  const command = await runRegressionCommand(input);
  const outcome =
    command.status === 'failed' && command.expectedInvariantFailure
      ? 'expected_failure'
      : command.status === 'passed'
        ? 'passed'
        : 'failed';
  return { build, regression: { outcome, command } };
}

export async function rebuildCandidateAndRunRegression(input: {
  readonly candidateRoot: string;
  readonly repoRoot: string;
}): Promise<{ readonly build: CandidateCommandEvidence; readonly regression: RegressionEvidence }> {
  const build = await runCandidateBuild(input.candidateRoot, input.repoRoot);
  if (build.status !== 'passed') {
    return { build, regression: { outcome: 'not_run', command: build } };
  }
  const command = await runRegressionCommand(input);
  return {
    build,
    regression: {
      outcome: command.status === 'passed' ? 'passed' : 'failed',
      command,
    },
  };
}

export function stripSgrColors(input: string): string {
  let output = '';
  let index = 0;
  while (index < input.length) {
    if (input.charCodeAt(index) !== 27 || input[index + 1] !== '[') {
      output += input[index];
      index += 1;
      continue;
    }
    let end = index + 2;
    while (
      end < input.length &&
      ((input.charCodeAt(end) >= 48 && input.charCodeAt(end) <= 57) || input[end] === ';')
    ) {
      end += 1;
    }
    if (input[end] === 'm') {
      index = end + 1;
      continue;
    }
    output += input[index];
    index += 1;
  }
  return output;
}

export function sanitizeSuiteOutputTail(
  input: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): string {
  let output = stripSgrColors(input);
  const secretValues = [
    ...new Set(
      Object.entries(env)
        .filter(
          ([name, value]) => SECRET_ENV_NAME.test(name) && value !== undefined && value.length > 0
        )
        .map(([, value]) => value!)
    ),
  ].sort((left, right) => right.length - left.length);
  for (const secretValue of secretValues) {
    output = output.split(secretValue).join('[REDACTED_SECRET]');
  }

  const bytes = Buffer.from(output, 'utf8');
  if (bytes.byteLength <= MAX_SUITE_OUTPUT_TAIL_BYTES) return output;
  let start = bytes.byteLength - MAX_SUITE_OUTPUT_TAIL_BYTES;
  while (start < bytes.byteLength && ((bytes[start] ?? 0) & 0b11000000) === 0b10000000) {
    start += 1;
  }
  return bytes.subarray(start).toString('utf8');
}

export function isSeededFixtureRepairExpectation(input: string): boolean {
  const output = stripSgrColors(input);
  return (
    output.includes('tests/integration/checkout-experiment.test.ts') &&
    output.includes('expected 0 to be greater than 0') &&
    /Test Files\s+1 failed\s+\|\s+1 passed\s+\(2\)/.test(output) &&
    /Tests\s+1 failed\s+\|\s+1 passed\s+\(2\)/.test(output)
  );
}

export async function runExistingCandidateTests(input: {
  readonly candidateRoot: string;
  readonly repoRoot: string;
  readonly persistSuiteOutputArtifact: (
    suites: readonly ExistingTestSuiteOutput[]
  ) => ExistingTestOutputArtifactReference;
}): Promise<ExistingTestEvidence> {
  const npmExecutable = resolveExecutable('npm');
  if (npmExecutable === undefined) {
    throw new Error('npm executable is unavailable for candidate test verification.');
  }
  const suiteResults: {
    readonly name: ExistingTestEvidence['suites'][number]['name'];
    readonly command: CandidateCommandEvidence;
    readonly output: string;
    readonly stdout: string;
    readonly stderr: string;
  }[] = [];
  for (const [name, args] of [
    ['unit', ['test']],
    ['recovery', ['run', 'test:recovery', '--', '--no-file-parallelism']],
    ['integration', ['run', 'test:integration', '--', '--no-file-parallelism']],
  ] as const) {
    const result = await runCandidateCommand({
      executable: npmExecutable,
      args: [...args],
      cwd: input.candidateRoot,
      timeoutMs: 180_000,
      maxOutputBytes: 2_000_000,
      candidateVerification: true,
      candidateDependencyRoot: input.repoRoot,
    });
    const output = `${result.stdout}\n${result.stderr}`;
    suiteResults.push({
      name,
      command: commandEvidence(result, output),
      output,
      stdout: result.stdout,
      stderr: result.stderr,
    });
  }
  const suites = suiteResults.map(({ name, command }) => ({ name, command }));
  const outputArtifact = input.persistSuiteOutputArtifact(
    suiteResults.map(({ name, stdout, stderr }) => ({
      name,
      stdoutTail: sanitizeSuiteOutputTail(stdout),
      stderrTail: sanitizeSuiteOutputTail(stderr),
    }))
  );
  const totalTestCount = suites.reduce((sum, entry) => sum + entry.command.testCount, 0);
  const allPassed = suites.every((entry) => entry.command.status === 'passed');
  const unit = suiteResults.find((entry) => entry.name === 'unit');
  const integration = suiteResults.find((entry) => entry.name === 'integration');
  const recovery = suiteResults.find((entry) => entry.name === 'recovery');
  const expectedBehaviorChange =
    !allPassed &&
    unit?.command.status === 'passed' &&
    integration?.command.status === 'failed' &&
    recovery?.command.status === 'passed' &&
    isSeededFixtureRepairExpectation(integration.output)
      ? ('seeded_fixture_repaired' as const)
      : null;
  return {
    status: allPassed ? 'passed' : 'failed',
    expectedBehaviorChange,
    outputArtifact,
    suites,
    passedTestCount: allPassed
      ? totalTestCount
      : suites.reduce((sum, entry) => sum + entry.command.testCount, 0),
    totalTestCount,
  };
}

export async function runCandidateRegression(input: {
  readonly candidateRoot: string;
  readonly repoRoot: string;
}): Promise<RegressionEvidence> {
  const command = await runRegressionCommand(input);
  return {
    outcome: command.status === 'passed' ? 'passed' : 'failed',
    command,
  };
}

export { EXPECTED_BASELINE_FAILURE, REGRESSION_TEST_PATH };
