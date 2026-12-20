import { createHash } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { compareCodeUnits, trustedChildPath } from '@afterlife/domain';
import { resolveExecutable } from '@afterlife/integrations';
import { z } from 'zod';
import type { RepairTask } from './contracts.js';
import { LOKI_CANDIDATE_IDS, readLokiManifest, type LokiCandidateId } from './loki-manifest.js';

const MAX_COMMAND_OUTPUT_BYTES = 1_000_000;
const MAX_DIFF_BYTES = 300_000;
const APPROVED_REGRESSION_TEST = 'fixtures/checkout/src/repair-idempotency.regression.test.ts';

export type FixtureCandidateKind = 'good' | 'bad' | LokiCandidateId;

export interface CandidateWorkspaceMetadata {
  readonly schemaVersion: 1;
  readonly candidateId: string;
  readonly taskId: string;
  readonly candidateKind: FixtureCandidateKind;
  readonly fixtureLabel: 'fixture' | null;
  readonly baselineCommit: string;
  readonly sourceRevision: string;
  readonly sourceDigest: string;
  readonly workspacePath: string;
  readonly allowedFiles: readonly string[];
  readonly forbiddenFiles: readonly string[];
  readonly failureFingerprint: string;
  readonly createdAt: string;
}

export interface CandidateDiffAudit {
  readonly accepted: boolean;
  readonly changedFiles: readonly string[];
  readonly changedFileCount: number;
  readonly diffBytes: number;
  readonly diffSha256: string;
  readonly violations: readonly string[];
  readonly patch: string;
}

export interface CandidateCommandResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly outputExceeded: boolean;
}

export const candidateWorkspaceMetadataSchema = z.strictObject({
  schemaVersion: z.literal(1),
  candidateId: z.string().regex(/^[a-f0-9]{32}$/),
  taskId: z.uuid(),
  candidateKind: z.enum(['good', 'bad', ...LOKI_CANDIDATE_IDS]),
  fixtureLabel: z.literal('fixture').nullable(),
  baselineCommit: z.string().regex(/^[a-f0-9]{40}$/),
  sourceRevision: z.string().regex(/^[a-f0-9]{40}$/),
  sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
  workspacePath: z.string().min(1),
  allowedFiles: z.array(z.string().min(1)).max(20),
  forbiddenFiles: z.array(z.string().min(1)).max(128),
  failureFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  createdAt: z.string().datetime(),
});

export const candidateDiffAuditSchema = z.strictObject({
  accepted: z.boolean(),
  changedFiles: z.array(z.string().min(1)).max(20),
  changedFileCount: z.number().int().nonnegative(),
  diffBytes: z.number().int().nonnegative(),
  diffSha256: z.string().regex(/^[a-f0-9]{64}$/),
  violations: z.array(z.string().min(1)),
  patch: z.string().max(300_000),
});

function candidateIdFor(taskId: string, kind: FixtureCandidateKind): string {
  return createHash('sha256').update(`${taskId}|${kind}`).digest('hex').slice(0, 32);
}

function assertInside(parent: string, child: string): void {
  const path = relative(parent, child);
  if (path === '' || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path)) {
    throw new Error('Candidate worktree path escapes its approved parent.');
  }
}

function createCommandTempDirectory(): string {
  return mkdtempSync(join(tmpdir(), 'afterlife-cmd-'));
}

function boundedCommand(input: {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly input?: string;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly candidateVerification?: boolean;
  readonly candidateDependencyRoot?: string;
}): Promise<CandidateCommandResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const temporaryDirectory = createCommandTempDirectory();
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const maxOutputBytes = input.maxOutputBytes ?? MAX_COMMAND_OUTPUT_BYTES;
    let outputBytes = 0;
    let timedOut = false;
    let outputExceeded = false;
    let killTimer: NodeJS.Timeout | undefined;
    let timeout: NodeJS.Timeout | undefined;
    let settled = false;
    let child: ChildProcessWithoutNullStreams;
    const finish = (complete: () => void) => {
      if (settled) return;
      settled = true;
      if (timeout !== undefined) clearTimeout(timeout);
      if (killTimer !== undefined) clearTimeout(killTimer);
      try {
        rmSync(temporaryDirectory, { recursive: true, force: true });
      } catch (error) {
        rejectPromise(error);
        return;
      }
      complete();
    };
    try {
      child = spawn(input.executable, [...input.args], {
        cwd: input.cwd,
        env: {
          HOME: process.env.HOME ?? '',
          PATH: trustedChildPath([input.executable]),
          TMPDIR: temporaryDirectory,
          CI: '1',
          ...(input.candidateVerification ? { AFTERLIFE_REPAIR_CANDIDATE_VERIFICATION: '1' } : {}),
          ...(input.candidateDependencyRoot === undefined
            ? {}
            : { AFTERLIFE_REPAIR_DEPENDENCY_ROOT: input.candidateDependencyRoot }),
        },
        shell: false,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      finish(() => rejectPromise(error));
      return;
    }
    const killGroup = (signal: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        if (process.platform === 'win32') child.kill(signal);
        else process.kill(-child.pid, signal);
      } catch {
        child.kill(signal);
      }
    };
    const stop = () => {
      killGroup('SIGTERM');
      killTimer = setTimeout(() => killGroup('SIGKILL'), 500);
      killTimer.unref();
    };
    const collect = (target: Buffer[], chunk: Buffer) => {
      const remaining = maxOutputBytes - outputBytes;
      if (remaining <= 0) {
        outputExceeded = true;
        stop();
        return;
      }
      const selected = chunk.subarray(0, remaining);
      target.push(selected);
      outputBytes += selected.length;
      if (selected.length < chunk.length) {
        outputExceeded = true;
        stop();
      }
    };
    timeout = setTimeout(() => {
      timedOut = true;
      stop();
    }, input.timeoutMs ?? 30_000);
    timeout.unref();
    child.stdout.on('data', (chunk: Buffer) => collect(stdout, chunk));
    child.stderr.on('data', (chunk: Buffer) => collect(stderr, chunk));
    child.once('error', (error) => {
      finish(() => rejectPromise(error));
    });
    child.once('close', (exitCode, signal) => {
      finish(() =>
        resolvePromise({
          exitCode,
          signal,
          stdout: Buffer.concat(stdout).toString('utf8'),
          stderr: Buffer.concat(stderr).toString('utf8'),
          timedOut,
          outputExceeded,
        })
      );
    });
    if (input.input === undefined) child.stdin.end();
    else child.stdin.end(input.input);
  });
}

export function runCandidateCommand(input: {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly input?: string;
  readonly timeoutMs?: number;
  readonly maxOutputBytes?: number;
  readonly candidateVerification?: boolean;
  readonly candidateDependencyRoot?: string;
}): Promise<CandidateCommandResult> {
  return boundedCommand(input);
}

async function git(
  gitExecutable: string,
  cwd: string,
  args: readonly string[],
  input?: string,
  preserveOutput = false
): Promise<string> {
  const result = await boundedCommand({
    executable: gitExecutable,
    args,
    cwd,
    ...(input === undefined ? {} : { input }),
    timeoutMs: 30_000,
  });
  if (result.exitCode !== 0 || result.timedOut || result.outputExceeded) {
    throw new Error(
      `Git operation failed (${args[0] ?? 'command'}): ${result.stderr.slice(0, 300)}`
    );
  }
  return preserveOutput ? result.stdout : result.stdout.trimEnd();
}

function safeRepoPath(repoRoot: string, file: string): string {
  const target = resolve(repoRoot, file);
  assertInside(repoRoot, target);
  return target;
}

export async function createCandidateWorkspace(input: {
  readonly repoRoot: string;
  readonly task: RepairTask;
  readonly candidateKind: FixtureCandidateKind;
  readonly createdAt?: string;
}): Promise<CandidateWorkspaceMetadata> {
  const repoRoot = realpathSync(input.repoRoot);
  const gitExecutable = resolveExecutable('git');
  if (gitExecutable === undefined) throw new Error('Git executable is unavailable.');
  const gitRoot = await git(gitExecutable, repoRoot, ['rev-parse', '--show-toplevel']);
  if (realpathSync(gitRoot) !== repoRoot) {
    throw new Error('The candidate workspace must be created from the repository root.');
  }
  const candidateId = candidateIdFor(input.task.taskId, input.candidateKind);
  const worktreesRoot = safeRepoPath(repoRoot, '.afterlife/worktrees');
  mkdirSync(worktreesRoot, { recursive: true, mode: 0o700 });
  const realWorktreesRoot = realpathSync(worktreesRoot);
  assertInside(repoRoot, realWorktreesRoot);
  const workspacePath = resolve(realWorktreesRoot, candidateId);
  assertInside(realWorktreesRoot, workspacePath);

  const baselineCommit = await git(gitExecutable, repoRoot, [
    'rev-parse',
    '--verify',
    `${input.task.sourceRevision}^{commit}`,
  ]);
  if (baselineCommit !== input.task.sourceRevision) {
    throw new Error('The repair task source revision does not resolve to its recorded baseline.');
  }

  if (existsSync(workspacePath)) {
    const pathInfo = lstatSync(workspacePath);
    if (pathInfo.isSymbolicLink() || !pathInfo.isDirectory()) {
      throw new Error('The candidate worktree path is not a safe directory.');
    }
    const existingRoot = await git(gitExecutable, workspacePath, ['rev-parse', '--show-toplevel']);
    if (realpathSync(existingRoot) !== realpathSync(workspacePath)) {
      throw new Error('The existing candidate directory is not the expected Git worktree.');
    }
    const existingRevision = await git(gitExecutable, workspacePath, ['rev-parse', 'HEAD']);
    if (existingRevision !== baselineCommit) {
      throw new Error('The existing candidate worktree has a different baseline revision.');
    }
  } else {
    await git(gitExecutable, repoRoot, [
      'worktree',
      'add',
      '--detach',
      workspacePath,
      baselineCommit,
    ]);
    const createdRoot = await git(gitExecutable, workspacePath, ['rev-parse', '--show-toplevel']);
    if (realpathSync(createdRoot) !== realpathSync(workspacePath)) {
      throw new Error('Git created a worktree outside the approved candidate path.');
    }
  }

  const sourcePath = safeRepoPath(workspacePath, 'fixtures/checkout/src/process.ts');
  const sourceContent = readFileSync(sourcePath, 'utf8');
  const sourceDigest = createHash('sha256').update(sourceContent).digest('hex');
  return {
    schemaVersion: 1,
    candidateId,
    taskId: input.task.taskId,
    candidateKind: input.candidateKind,
    fixtureLabel: input.task.executionMode === 'fixture_test' ? 'fixture' : null,
    baselineCommit,
    sourceRevision: input.task.sourceRevision,
    sourceDigest,
    workspacePath,
    allowedFiles: input.task.approvedFileScope,
    forbiddenFiles: input.task.forbiddenFiles,
    failureFingerprint: input.task.failureFingerprint,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

export async function writeFixtureRegressionTest(input: {
  readonly candidate: CandidateWorkspaceMetadata;
  readonly repoRoot: string;
}): Promise<void> {
  const repoRoot = realpathSync(input.repoRoot);
  const gitExecutable = resolveExecutable('git');
  if (gitExecutable === undefined) throw new Error('Git executable is unavailable.');
  const fixtureDirectory = safeRepoPath(repoRoot, 'packages/repair/fixtures');
  const testTemplatePath = resolve(fixtureDirectory, 'seeded-idempotency.regression.template.ts');
  const testSource = readFileSync(testTemplatePath, 'utf8');
  const destination = safeRepoPath(input.candidate.workspacePath, APPROVED_REGRESSION_TEST);
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
  if (existsSync(destination)) {
    if (readFileSync(destination, 'utf8') !== testSource) {
      throw new Error('An existing candidate regression test differs from its recorded fixture.');
    }
  } else {
    writeFileSync(destination, testSource, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  }
}

export async function applyRecordedFixturePatch(input: {
  readonly candidate: CandidateWorkspaceMetadata;
  readonly repoRoot: string;
}): Promise<void> {
  if (input.candidate.candidateKind !== 'good') {
    throw new Error('The recorded good fixture patch cannot be applied to a bad candidate.');
  }
  const repoRoot = realpathSync(input.repoRoot);
  const gitExecutable = resolveExecutable('git');
  if (gitExecutable === undefined) throw new Error('Git executable is unavailable.');
  const patch = readFileSync(
    safeRepoPath(repoRoot, 'packages/repair/fixtures/seeded-intent-idempotency.patch'),
    'utf8'
  );
  await git(gitExecutable, input.candidate.workspacePath, ['apply', '--check', '-'], patch);
  await git(gitExecutable, input.candidate.workspacePath, ['apply', '-'], patch);
}

export async function applyLokiFixturePatch(input: {
  readonly candidate: CandidateWorkspaceMetadata;
  readonly repoRoot: string;
}): Promise<void> {
  if (!LOKI_CANDIDATE_IDS.includes(input.candidate.candidateKind as LokiCandidateId)) {
    throw new Error('A LOKI fixture patch requires a LOKI candidate kind.');
  }
  const repoRoot = realpathSync(input.repoRoot);
  const entry = readLokiManifest(repoRoot).mutants.find(
    (mutant) => mutant.id === input.candidate.candidateKind
  );
  if (entry === undefined) throw new Error('The LOKI candidate is missing from its manifest.');
  const gitExecutable = resolveExecutable('git');
  if (gitExecutable === undefined) throw new Error('Git executable is unavailable.');
  const patch = readFileSync(
    safeRepoPath(repoRoot, `fixtures/checkout/loki/${entry.patchFile}`),
    'utf8'
  );
  await git(gitExecutable, input.candidate.workspacePath, ['apply', '--check', '-'], patch);
  await git(gitExecutable, input.candidate.workspacePath, ['apply', '-'], patch);
}

export function applyDeliberatelyBadFixtureCandidate(candidate: CandidateWorkspaceMetadata): void {
  if (candidate.candidateKind !== 'bad') {
    throw new Error('The deliberately bad fixture candidate requires its own isolated worktree.');
  }
  const forbiddenPath = safeRepoPath(
    candidate.workspacePath,
    'packages/experiments/src/evaluation.ts'
  );
  writeFileSync(
    forbiddenPath,
    `${readFileSync(forbiddenPath, 'utf8')}\nexport const fixtureOnlyForbiddenEdit = true;\n`,
    { encoding: 'utf8', mode: 0o600 }
  );
}

function isForbiddenPath(path: string, forbiddenFiles: readonly string[]): boolean {
  return forbiddenFiles.some((forbidden) => path === forbidden || path.startsWith(`${forbidden}/`));
}

export function candidatePathViolations(path: string, task: RepairTask): string[] {
  const violations: string[] = [];
  if (isForbiddenPath(path, task.forbiddenFiles)) violations.push(`forbidden_path:${path}`);
  if (!task.approvedFileScope.includes(path)) violations.push(`outside_approved_scope:${path}`);
  return violations;
}

export function candidateContentViolations(
  path: string,
  content: string,
  task: RepairTask
): string[] {
  const violations: string[] = [];
  if (
    (path.endsWith('.test.ts') || path.endsWith('.spec.ts')) &&
    /\b(?:describe|it|test)\.(?:skip|only|todo)\b/.test(content)
  ) {
    violations.push(`disabled_or_focused_test:${path}`);
  }
  if (
    task.experimentConfigurations.some(
      (experiment) =>
        experiment.experimentId.length >= 32 && content.includes(experiment.experimentId)
    )
  ) {
    violations.push(`hardcoded_experiment_identity:${path}`);
  }
  if (
    path === 'fixtures/checkout/src/process.ts' &&
    task.minimalReproduction.requestIds.some((requestId) => content.includes(requestId))
  ) {
    violations.push(`hardcoded_request_identity:${path}`);
  }
  return violations;
}

function addedBehaviorViolations(diff: string): string[] {
  const additions = diff
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'));
  const violations: string[] = [];
  if (additions.some((line) => /\.sort\s*\(\s*\)/.test(line))) {
    violations.push('default_sort_order_added');
  }
  let catchDepth = 0;
  for (const line of additions) {
    const content = line.slice(1);
    if (catchDepth === 0 && /\bcatch\b/.test(content) && content.includes('{')) {
      if (/\bcatch\b[^{}]*\{\s*(?:return|continue|break)\b/.test(content)) {
        violations.push('error_suppression_added');
      }
      catchDepth = (content.match(/\{/g)?.length ?? 0) - (content.match(/\}/g)?.length ?? 0);
    } else if (catchDepth > 0) {
      if (/^\s*(?:return|continue|break)\b/.test(content)) {
        violations.push('error_suppression_added');
      }
      catchDepth += (content.match(/\{/g)?.length ?? 0) - (content.match(/\}/g)?.length ?? 0);
      if (catchDepth < 0) catchDepth = 0;
    }
  }
  return violations;
}

export async function inspectCandidateDiff(input: {
  readonly candidate: CandidateWorkspaceMetadata;
  readonly task: RepairTask;
}): Promise<CandidateDiffAudit> {
  const gitExecutable = resolveExecutable('git');
  if (gitExecutable === undefined) throw new Error('Git executable is unavailable.');
  const workspacePath = realpathSync(input.candidate.workspacePath);
  const changed = await git(gitExecutable, workspacePath, [
    'diff',
    '--name-only',
    '-z',
    'HEAD',
    '--',
  ]);
  const untracked = await git(gitExecutable, workspacePath, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
  ]);
  const untrackedFiles = untracked.split('\0').filter(Boolean);
  const changedFiles = [
    ...new Set([...changed.split('\0'), ...untrackedFiles].filter(Boolean)),
  ].sort(compareCodeUnits);
  const diffParts = [
    await git(
      gitExecutable,
      workspacePath,
      ['diff', '--no-ext-diff', '--binary', 'HEAD', '--'],
      undefined,
      true
    ),
  ];
  for (const file of untrackedFiles) {
    const result = await boundedCommand({
      executable: gitExecutable,
      args: ['diff', '--no-index', '--binary', '--', '/dev/null', file],
      cwd: workspacePath,
      timeoutMs: 30_000,
      maxOutputBytes: MAX_DIFF_BYTES,
    });
    if (result.exitCode !== 1 || result.timedOut || result.outputExceeded) {
      throw new Error(`Could not include new candidate file in patch: ${file}`);
    }
    diffParts.push(result.stdout);
  }
  const diff = diffParts
    .filter((part) => part.length > 0)
    .map((part) => `${part.replace(/\n+$/, '')}\n`)
    .join('');
  const violations: string[] = [];
  violations.push(...addedBehaviorViolations(diff));
  for (const file of changedFiles) {
    violations.push(...candidatePathViolations(file, input.task));
    const absolute = safeRepoPath(workspacePath, file);
    if (!existsSync(absolute) || lstatSync(absolute).isSymbolicLink()) {
      violations.push(`missing_or_symlinked_candidate_file:${file}`);
      continue;
    }
    const contents = readFileSync(absolute, 'utf8');
    violations.push(...candidateContentViolations(file, contents, input.task));
  }
  if (!changedFiles.includes(APPROVED_REGRESSION_TEST)) {
    violations.push('missing_regression_test');
  }
  if (changedFiles.length > input.task.candidateBudget.maxCandidateFiles) {
    violations.push('candidate_file_budget_exceeded');
  }
  const diffBytes = Buffer.byteLength(diff, 'utf8');
  if (diffBytes > input.task.candidateBudget.maxCandidateDiffBytes) {
    violations.push('candidate_diff_budget_exceeded');
  }
  if (diffBytes > MAX_DIFF_BYTES) violations.push('candidate_global_diff_limit_exceeded');
  const whitespaceCheck = await git(gitExecutable, workspacePath, [
    'diff',
    '--check',
    'HEAD',
    '--',
  ]);
  if (whitespaceCheck.length > 0) violations.push('whitespace_or_conflict_marker');

  return {
    accepted: violations.length === 0,
    changedFiles,
    changedFileCount: changedFiles.length,
    diffBytes,
    diffSha256: createHash('sha256').update(diff).digest('hex'),
    violations: [...violations].sort(compareCodeUnits),
    patch: diff.slice(0, MAX_DIFF_BYTES),
  };
}

export function assertCandidateWorkspaceIdentity(
  candidate: CandidateWorkspaceMetadata,
  expectedRoot: string
): void {
  const root = realpathSync(expectedRoot);
  const path = realpathSync(candidate.workspacePath);
  const parent = realpathSync(safeRepoPath(root, '.afterlife/worktrees'));
  assertInside(parent, path);
  const relativePath = relative(parent, path);
  if (relativePath !== candidate.candidateId || relative(root, path).split(sep).length !== 3) {
    throw new Error('Candidate worktree identity is not under its required isolation root.');
  }
}
