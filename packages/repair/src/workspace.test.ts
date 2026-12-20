import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repairTaskSchema } from './contracts.js';
import {
  candidateWorkspaceMetadataSchema,
  inspectCandidateDiff,
  runCandidateCommand,
} from './workspace.js';

const temporaryDirectories: string[] = [];

function makeCandidateRoot(): string {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-command-test-'));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('candidate command temporary directories', () => {
  it('uses a private external temp directory and removes it after exit', async () => {
    const cwd = makeCandidateRoot();
    const result = await runCandidateCommand({
      executable: process.execPath,
      args: [
        '-e',
        "const fs = require('node:fs'); const path = process.env.TMPDIR; process.stdout.write(`${path}|${(fs.statSync(path).mode & 0o777).toString(8)}`);",
      ],
      cwd,
    });
    const [temporaryDirectory, mode] = result.stdout.split('|');

    expect(result.exitCode).toBe(0);
    expect(dirname(temporaryDirectory ?? '')).toBe(tmpdir());
    expect(temporaryDirectory).not.toContain(cwd);
    expect(temporaryDirectory).not.toContain(process.cwd());
    expect(mode).toBe('700');
    expect(existsSync(temporaryDirectory ?? '')).toBe(false);
  });

  it('removes the private temp directory when the child cannot be spawned', async () => {
    const cwd = makeCandidateRoot();
    const tempRoot = makeCandidateRoot();
    const originalTempDirectory = process.env.TMPDIR;
    process.env.TMPDIR = tempRoot;

    try {
      await expect(
        runCandidateCommand({
          executable: join(cwd, 'missing-executable'),
          args: [],
          cwd,
        })
      ).rejects.toMatchObject({ code: 'ENOENT' });

      expect(readdirSync(tempRoot)).toEqual([]);
      expect(existsSync(join(cwd, '.afterlife'))).toBe(false);
    } finally {
      if (originalTempDirectory === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = originalTempDirectory;
    }
  });
});

describe('candidate diff inspection', () => {
  it('preserves and reapplies the final newline of a newly added regression test', async () => {
    const candidateRoot = makeCandidateRoot();
    const reconstructionParent = makeCandidateRoot();
    const reconstructionRoot = join(reconstructionParent, 'worktree');
    const processPath = join(candidateRoot, 'fixtures/checkout/src/process.ts');
    const processRelativePath = 'fixtures/checkout/src/process.ts';
    const regressionPath = 'fixtures/checkout/src/repair-idempotency.regression.test.ts';
    const processCandidateContent = 'export const processCandidate = true;\n';
    const regressionContent = 'export const candidateRegression = true;\n';
    mkdirSync(dirname(processPath), { recursive: true });
    writeFileSync(processPath, 'export const processBaseline = true;\n');
    execFileSync('git', ['init', '--quiet', candidateRoot]);
    execFileSync('git', ['-C', candidateRoot, 'config', 'user.email', 'test@example.com']);
    execFileSync('git', ['-C', candidateRoot, 'config', 'user.name', 'AFTERLIFE test']);
    execFileSync('git', ['-C', candidateRoot, 'add', '--', 'fixtures/checkout/src/process.ts']);
    execFileSync('git', ['-C', candidateRoot, 'commit', '--quiet', '-m', 'baseline']);
    const baselineCommit = execFileSync('git', ['-C', candidateRoot, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const taskId = '11111111-1111-4111-8111-111111111111';
    const runId = '22222222-2222-4222-8222-222222222222';
    const sourceExperimentRunId = '33333333-3333-4333-8333-333333333333';
    const attemptId = '44444444-4444-4444-8444-444444444444';
    const experimentId = 'a'.repeat(64);
    const budget = {
      maxModelCalls: 0,
      maxTirionInvocations: 0,
      maxRepairCandidates: 1,
      maxQualityRemediationAttempts: 0,
      maxWallClockMs: 1000,
      maxConcurrentExperiments: 1,
      maxArtifactBytes: 1024,
      maxCandidateFiles: 2,
      maxCandidateDiffBytes: 1024,
    };
    const task = repairTaskSchema.parse({
      schemaVersion: 1,
      taskId,
      runId,
      sourceExperimentRunId,
      failureId: 'b'.repeat(64),
      failureFingerprint: 'c'.repeat(64),
      sourceRevision: baselineCommit,
      fixtureIdentity: 'checkout-fixture',
      contractRevision: 'v1',
      experimentConfigurations: [
        {
          experimentId,
          caseDigest: 'd'.repeat(64),
          caseClass: 'sequential_duplicate',
          boundaryId: null,
          scenario: 'same-intent-retry',
          seed: 1,
          originalOutcome: 'violated',
          attemptIds: [attemptId],
        },
      ],
      invariantResults: [
        {
          experimentId,
          attemptId,
          invariantId: 'I1',
          outcome: 'violated',
          expected: {},
          observed: {},
          explanation: 'The baseline duplicates an effect.',
          evidenceReferences: [],
        },
      ],
      minimalReproduction: {
        experimentId,
        attemptId,
        scenario: 'same-intent-retry',
        boundaryId: null,
        requestIds: ['request-test'],
        seed: 1,
      },
      relevantArtifactDigests: [],
      approvedFileScope: [processRelativePath, regressionPath],
      forbiddenFiles: [],
      candidateBudget: budget,
      executionBudget: budget,
      acceptanceCriteria: ['Preserve one business effect per intent.'],
      executionMode: 'fixture_test',
      createdAt: new Date().toISOString(),
    });
    const candidate = candidateWorkspaceMetadataSchema.parse({
      schemaVersion: 1,
      candidateId: 'e'.repeat(32),
      taskId,
      candidateKind: 'good',
      fixtureLabel: 'fixture',
      baselineCommit,
      sourceRevision: baselineCommit,
      sourceDigest: 'f'.repeat(64),
      workspacePath: candidateRoot,
      allowedFiles: [processRelativePath, regressionPath],
      forbiddenFiles: [],
      failureFingerprint: 'c'.repeat(64),
      createdAt: new Date().toISOString(),
    });
    writeFileSync(processPath, processCandidateContent);
    writeFileSync(join(candidateRoot, regressionPath), regressionContent);

    const audit = await inspectCandidateDiff({ candidate, task });

    expect(audit.patch.endsWith('\n')).toBe(true);
    execFileSync(
      'git',
      [
        '-C',
        candidateRoot,
        'worktree',
        'add',
        '--quiet',
        '--detach',
        reconstructionRoot,
        baselineCommit,
      ],
      { stdio: 'ignore' }
    );
    try {
      execFileSync('git', ['-C', reconstructionRoot, 'apply', '--check', '--binary', '-'], {
        input: audit.patch,
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      execFileSync('git', ['-C', reconstructionRoot, 'apply', '--binary', '-'], {
        input: audit.patch,
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      expect(readFileSync(join(reconstructionRoot, processRelativePath), 'utf8')).toBe(
        processCandidateContent
      );
      expect(readFileSync(join(reconstructionRoot, regressionPath), 'utf8')).toBe(
        regressionContent
      );
    } finally {
      execFileSync(
        'git',
        ['-C', candidateRoot, 'worktree', 'remove', '--force', reconstructionRoot],
        {
          stdio: 'ignore',
        }
      );
    }
  });
});
