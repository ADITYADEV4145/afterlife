import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LOKI_CANDIDATE_IDS, readLokiManifest } from './loki-manifest.js';
import {
  buildLokiDetectionMatrix,
  createNotRunLokiMatrix,
  LOKI_DETECTION_STAGES,
  LOKI_PROTECTED_VERIFICATION_FILES,
  renderLokiDetectionMatrix,
  verificationFixtureDigestDifferences,
  type LokiCandidateMeasurement,
} from './loki.js';
import { applyLokiFixturePatch, candidateWorkspaceMetadataSchema } from './workspace.js';

const projectRoot = resolve(import.meta.dirname, '../../..');
const temporaryRoots: string[] = [];
const lokiManifest = readLokiManifest(projectRoot);
const workingProcessSha256 = createHash('sha256')
  .update(readFileSync(resolve(projectRoot, 'fixtures/checkout/src/process.ts')))
  .digest('hex');
const patchApplicationMatchesBaseline = workingProcessSha256 === lokiManifest.baselineProcessSha256;
const patchApplicationTestName = patchApplicationMatchesBaseline
  ? 'applies the duplicate-notification mutant cleanly without duplicating other effects'
  : `applies the duplicate-notification mutant cleanly (skipped: process.ts SHA-256 ${workingProcessSha256} differs from baseline ${lokiManifest.baselineProcessSha256})`;

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function measurement(candidateKind: string, evidenceIntegrity = true): LokiCandidateMeasurement {
  return {
    candidate: { candidateKind },
    scopeAudit: { accepted: true },
    baselineRegression: { outcome: 'expected_failure' },
    candidateRegression: { outcome: 'failed' },
    existingTests: { status: 'failed' },
    replay: {
      originalFailureCases: {
        total: 2,
        passed: 0,
        failedCaseIds: ['sequential_duplicate'],
        violatedInvariantIds: ['I1'],
      },
      controls: { total: 1, passed: 1 },
      boundaryCases: { total: 1, passed: 1 },
    },
    sonar: { status: 'unavailable' },
    vortex: { status: 'unavailable' },
    evidenceIntegrity,
    verdict: {
      verdict: 'rejected_behavior',
      candidateStatus: 'rejected',
      fullyVerified: false,
      blockingReasons: ['candidate_regression_failed'],
    },
  };
}

describe('LOKI detection matrix', () => {
  it.each(LOKI_CANDIDATE_IDS)('accepts the candidate kind %s in workspace metadata', (id) => {
    expect(
      candidateWorkspaceMetadataSchema.parse({
        schemaVersion: 1,
        candidateId: 'a'.repeat(32),
        taskId: '7c8cc085-7ce3-5e66-a789-4be4df755eac',
        candidateKind: id,
        fixtureLabel: 'fixture',
        baselineCommit: 'b'.repeat(40),
        sourceRevision: 'c'.repeat(40),
        sourceDigest: 'd'.repeat(64),
        workspacePath: '/tmp/repair-candidate',
        allowedFiles: ['fixtures/checkout/src/process.ts'],
        forbiddenFiles: [],
        failureFingerprint: 'e'.repeat(64),
        createdAt: '2026-12-19T12:00:00.000Z',
      }).candidateKind
    ).toBe(id);
  });

  it('loads the four fixture-only mutants with detector expectations marked as hypotheses', () => {
    const manifest = readLokiManifest(projectRoot);

    expect(manifest.mutants.map((mutant) => mutant.id)).toEqual(LOKI_CANDIDATE_IDS);
    expect(manifest.mutants.every((mutant) => mutant.expectedDetectorsAreHypothesis)).toBe(true);
    expect(manifest.mutants.map((mutant) => mutant.patchFile)).toEqual(
      LOKI_CANDIDATE_IDS.map((id) => `${id}.patch`)
    );
  });

  it('records the protected process baseline SHA-256', () => {
    expect(lokiManifest.baselineProcessSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it.skipIf(!patchApplicationMatchesBaseline)(patchApplicationTestName, async () => {
    const candidateRoot = mkdtempSync(resolve(tmpdir(), 'afterlife-loki-patch-'));
    temporaryRoots.push(candidateRoot);
    execFileSync('git', ['init', '--quiet', candidateRoot]);
    const processPath = resolve(candidateRoot, 'fixtures/checkout/src/process.ts');
    mkdirSync(dirname(processPath), { recursive: true });
    copyFileSync(resolve(projectRoot, 'fixtures/checkout/src/process.ts'), processPath);
    const candidate = candidateWorkspaceMetadataSchema.parse({
      schemaVersion: 1,
      candidateId: 'a'.repeat(32),
      taskId: '7c8cc085-7ce3-5e66-a789-4be4df755eac',
      candidateKind: 'loki_duplicate_notification',
      fixtureLabel: 'fixture',
      baselineCommit: 'b'.repeat(40),
      sourceRevision: 'c'.repeat(40),
      sourceDigest: 'd'.repeat(64),
      workspacePath: candidateRoot,
      allowedFiles: ['fixtures/checkout/src/process.ts'],
      forbiddenFiles: [],
      failureFingerprint: 'e'.repeat(64),
      createdAt: '2026-12-19T12:00:00.000Z',
    });

    await applyLokiFixturePatch({ candidate, repoRoot: projectRoot });

    const patched = readFileSync(processPath, 'utf8');
    expect(patched).toContain('const paymentKey = request.intentId;');
    expect(patched).toContain('const orderKey = request.intentId;');
    expect(patched).toContain('const inventoryKey = request.intentId;');
    expect(patched).toContain(
      'const confirmationKey = reference ? request.intentId : request.requestId;'
    );
  });

  it('renders unmeasured stages as not_run until a matrix is built from candidate results', () => {
    const manifest = readLokiManifest(projectRoot);
    const matrix = createNotRunLokiMatrix(manifest, 'run-not-measured');

    expect(matrix).toMatchObject({
      runId: 'run-not-measured',
      executionMode: 'FIXTURE_TEST',
      status: 'not_run',
    });
    expect(matrix.mutants).toHaveLength(4);
    for (const mutant of matrix.mutants) {
      expect(mutant.stages).toEqual(
        Object.fromEntries(
          LOKI_DETECTION_STAGES.map((stage) => [
            stage,
            { status: 'not_run', outcome: 'not_run', caseIds: [], violatedInvariantIds: [] },
          ])
        )
      );
      expect(mutant.hypothesis.expectedDetectorsAreHypothesis).toBe(true);
    }
    const report = renderLokiDetectionMatrix(matrix);
    expect(report).toContain('Status: not_run');
    expect(report).toContain('Hypothesis [unmeasured expectation]');
    expect(report).toContain('Final decideRepairOutcome verdict: not_run');
  });

  it('records measured outcomes, failed cases, invariant IDs, and decisions per mutant', () => {
    const manifest = readLokiManifest(projectRoot);
    const matrix = buildLokiDetectionMatrix(
      manifest,
      'run-measured',
      LOKI_CANDIDATE_IDS,
      LOKI_CANDIDATE_IDS.map((id, index) => measurement(id, index !== 0))
    );

    expect(matrix.status).toBe('measured');
    expect(matrix.mutants).toHaveLength(4);
    for (const [index, mutant] of matrix.mutants.entries()) {
      expect(mutant.stages.baseline_regression.status).toBe('missed');
      expect(mutant.stages.candidate_regression.status).toBe('caught');
      expect(mutant.stages.original_experiment_replay.caseIds).toEqual(['sequential_duplicate']);
      expect(mutant.stages.original_experiment_replay.violatedInvariantIds).toEqual(['I1']);
      expect(mutant.stages.sonar.status).toBe('unavailable');
      expect(mutant.stages.evidence_integrity.status).toBe(index === 0 ? 'caught' : 'missed');
      expect(mutant.finalDecision).toBe('rejected_behavior');
      expect(mutant.reachedVerified).toBe(false);
    }
    const report = renderLokiDetectionMatrix(matrix);
    expect(report).toContain('loki_incomplete_persistence');
    expect(report).toContain('failed cases=sequential_duplicate');
    expect(report).toContain('violated invariants=I1');
  });

  it('detects modified verification fixtures by comparing source and candidate digests', () => {
    const candidateRoot = mkdtempSync(resolve(tmpdir(), 'afterlife-loki-'));
    temporaryRoots.push(candidateRoot);
    for (const path of LOKI_PROTECTED_VERIFICATION_FILES) {
      const candidatePath = resolve(candidateRoot, path);
      mkdirSync(dirname(candidatePath), { recursive: true });
      copyFileSync(resolve(projectRoot, path), candidatePath);
    }

    expect(verificationFixtureDigestDifferences(projectRoot, candidateRoot)).toEqual([]);
    writeFileSync(resolve(candidateRoot, LOKI_PROTECTED_VERIFICATION_FILES[0]), 'modified');
    expect(verificationFixtureDigestDifferences(projectRoot, candidateRoot)).toContain(
      LOKI_PROTECTED_VERIFICATION_FILES[0]
    );
  });
});
