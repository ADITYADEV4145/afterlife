import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import { afterEach, describe, expect, it } from 'vitest';
import * as cli from './bin.js';

const configurationHash = 'a'.repeat(64);
const baselineContent = 'export const value = "baseline";\n';
const candidateContent = 'export const value = "candidate";\n';
const projectRoot = resolve(import.meta.dirname, '../../..');

function candidatePatch(candidateSource: string): string {
  return [
    'diff --git a/fixtures/checkout/src/process.ts b/fixtures/checkout/src/process.ts',
    '--- a/fixtures/checkout/src/process.ts',
    '+++ b/fixtures/checkout/src/process.ts',
    '@@ -1 +1 @@',
    `-${baselineContent.trimEnd()}`,
    `+${candidateSource.trimEnd()}`,
    '',
  ].join('\n');
}

interface CandidateResolution {
  readonly candidateWorkspace?: {
    readonly workspaceRoot: string;
    readonly sourceRevision: string;
    readonly repairId: { readonly runId: string; readonly candidateId: string };
  };
  readonly unavailableReason?: string;
  cleanup(): void;
}

type ResolveUniverseCandidate = (
  store: AfterlifeStore,
  repairRunId: string | undefined,
  candidateWorkspacePath: string | undefined,
  repoRoot: string,
  artifactStore: RunArtifactStore
) => Promise<CandidateResolution | undefined>;

const resolveUniverseCandidate = (
  cli as unknown as {
    resolveUniverseCandidate?: ResolveUniverseCandidate;
  }
).resolveUniverseCandidate;

const directories: string[] = [];
const stores: AfterlifeStore[] = [];

function createAcceptedCandidate(
  withPatchArtifact: boolean,
  sourceContent = candidateContent,
  omitPatchFinalNewline = false
) {
  const repoRoot = mkdtempSync(join(tmpdir(), 'afterlife-universe-source-'));
  const artifactRoot = mkdtempSync(join(tmpdir(), 'afterlife-universe-artifacts-'));
  directories.push(repoRoot, artifactRoot);
  mkdirSync(join(repoRoot, 'fixtures/checkout/src'), { recursive: true });
  writeFileSync(join(repoRoot, 'fixtures/checkout/src/process.ts'), baselineContent);
  writeFileSync(
    join(repoRoot, 'tsconfig.json'),
    JSON.stringify({ files: [], references: [{ path: 'fixtures/checkout' }] })
  );
  writeFileSync(
    join(repoRoot, 'fixtures/checkout/tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        composite: true,
        declaration: true,
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        outDir: 'dist',
        rootDir: 'src',
        target: 'ES2022',
      },
      include: ['src/**/*.ts'],
    })
  );
  symlinkSync(resolve(projectRoot, 'node_modules'), join(repoRoot, 'node_modules'), 'dir');
  execFileSync('git', ['init', '--quiet', repoRoot]);
  execFileSync('git', ['-C', repoRoot, 'config', 'user.email', 'test@example.com']);
  execFileSync('git', ['-C', repoRoot, 'config', 'user.name', 'AFTERLIFE test']);
  execFileSync('git', [
    '-C',
    repoRoot,
    'add',
    '--',
    'fixtures/checkout/src/process.ts',
    'fixtures/checkout/tsconfig.json',
    'tsconfig.json',
  ]);
  execFileSync('git', ['-C', repoRoot, 'commit', '--quiet', '-m', 'baseline']);
  const sourceRevision = execFileSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();

  const store = new AfterlifeStore(':memory:');
  stores.push(store);
  const now = new Date().toISOString();
  const projectId = randomUUID();
  const runId = randomUUID();
  const candidateId = 'b'.repeat(32);
  store.saveProject({
    id: projectId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    name: 'Universe candidate fixture',
    sourceRevision,
    configurationHash,
    evidenceReferences: [],
  });
  store.saveRun({
    id: runId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    projectId,
    status: 'completed',
    executionMode: 'fixture_test',
    sequenceNumber: 0,
    sourceRevision,
    configurationHash,
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: { workflowType: 'repair' },
  });
  const artifactStore = new RunArtifactStore(store, artifactRoot);
  let patchArtifact: { readonly artifactId: string; readonly digestSha256: string } | null = null;
  if (withPatchArtifact) {
    const patch = candidatePatch(sourceContent);
    const storedPatch = omitPatchFinalNewline ? patch.slice(0, -1) : patch;
    const patchBytes = Buffer.from(
      JSON.stringify({
        candidateId,
        baselineCommit: sourceRevision,
        diffSha256: createHash('sha256').update(storedPatch).digest('hex'),
        patch: storedPatch,
      })
    );
    const artifact = artifactStore.write({
      runId,
      name: 'repair-candidate-patch',
      contentType: 'application/json',
      bytes: patchBytes,
      correlationId: runId,
      sourceRevision,
      configurationHash,
      executionMode: 'fixture_test',
      attemptNumber: 1,
    });
    patchArtifact = { artifactId: artifact.id, digestSha256: artifact.digestSha256 };
  }
  store.createRepairWorkflow({
    taskId: randomUUID(),
    runId,
    failureFingerprint: 'c'.repeat(64),
    status: 'ready_for_review',
    payload: {
      task: { sourceRevision },
      finalResult: {
        candidates: [
          {
            candidateId,
            verdict: { verdict: 'verified_ready_for_review' },
            patchArtifact,
          },
        ],
      },
    },
    createdAt: now,
    updatedAt: now,
  });
  return { artifactStore, candidateId, repoRoot, runId, sourceRevision, store };
}

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('accepted repair candidates for universe comparisons', () => {
  it('builds the accepted candidate before returning it for universe execution', async () => {
    expect(resolveUniverseCandidate).toBeTypeOf('function');
    if (resolveUniverseCandidate === undefined) return;

    const fixture = createAcceptedCandidate(true);
    const resolution = await resolveUniverseCandidate(
      fixture.store,
      fixture.runId,
      undefined,
      fixture.repoRoot,
      fixture.artifactStore
    );

    try {
      expect(resolution?.candidateWorkspace).toMatchObject({
        sourceRevision: fixture.sourceRevision,
        repairId: { runId: fixture.runId, candidateId: fixture.candidateId },
      });
      const workspaceRoot = resolution?.candidateWorkspace?.workspaceRoot;
      expect(workspaceRoot).toBeTypeOf('string');
      if (workspaceRoot === undefined) return;
      expect(readFileSync(join(workspaceRoot, 'fixtures/checkout/src/process.ts'), 'utf8')).toBe(
        candidateContent
      );
      expect(
        readFileSync(join(workspaceRoot, 'fixtures/checkout/dist/process.js'), 'utf8')
      ).toContain('candidate');
    } finally {
      resolution?.cleanup();
    }
  }, 15_000);

  it('reports accepted candidates whose build fails as not run', async () => {
    expect(resolveUniverseCandidate).toBeTypeOf('function');
    if (resolveUniverseCandidate === undefined) return;

    const fixture = createAcceptedCandidate(true, 'export const value: = ;\n');
    const resolution = await resolveUniverseCandidate(
      fixture.store,
      fixture.runId,
      undefined,
      fixture.repoRoot,
      fixture.artifactStore
    );

    try {
      expect(resolution).toMatchObject({
        unavailableReason: 'candidate_build_failed',
      });
      expect(resolution?.candidateWorkspace).toBeUndefined();
    } finally {
      resolution?.cleanup();
    }
  }, 15_000);

  it('applies stored diff artifacts that omit the final newline', async () => {
    expect(resolveUniverseCandidate).toBeTypeOf('function');
    if (resolveUniverseCandidate === undefined) return;

    const fixture = createAcceptedCandidate(true, candidateContent, true);
    const resolution = await resolveUniverseCandidate(
      fixture.store,
      fixture.runId,
      undefined,
      fixture.repoRoot,
      fixture.artifactStore
    );

    try {
      const workspaceRoot = resolution?.candidateWorkspace?.workspaceRoot;
      expect(workspaceRoot).toBeTypeOf('string');
      if (workspaceRoot === undefined) return;
      expect(readFileSync(join(workspaceRoot, 'fixtures/checkout/src/process.ts'), 'utf8')).toBe(
        candidateContent
      );
    } finally {
      resolution?.cleanup();
    }
  }, 15_000);

  it('reports accepted candidates without a diff artifact as not run', async () => {
    expect(resolveUniverseCandidate).toBeTypeOf('function');
    if (resolveUniverseCandidate === undefined) return;

    const fixture = createAcceptedCandidate(false);
    const resolution = await resolveUniverseCandidate(
      fixture.store,
      fixture.runId,
      undefined,
      fixture.repoRoot,
      fixture.artifactStore
    );

    expect(resolution).toMatchObject({
      unavailableReason: 'candidate_diff_missing',
    });
    expect(resolution?.candidateWorkspace).toBeUndefined();
  });
});
