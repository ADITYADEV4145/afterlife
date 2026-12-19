import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AfterlifeStore, RunArtifactStore } from './index.js';

describe('RunArtifactStore', () => {
  let store: AfterlifeStore;
  let artifactRoot: string;
  let runId: string;

  const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  beforeEach(() => {
    store = new AfterlifeStore(':memory:');
    artifactRoot = mkdtempSync(join(tmpdir(), 'afterlife-artifacts-'));
    const projectId = randomUUID();
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: '2026-03-30T12:00:00Z',
      correlationId: 'corr_artifact',
      name: 'Artifact fixture',
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      evidenceReferences: [],
    });
    runId = randomUUID();
    store.saveRun({
      id: runId,
      schemaVersion: 1,
      createdAt: '2026-03-30T12:00:00Z',
      correlationId: 'corr_artifact',
      projectId,
      status: 'running',
      executionMode: 'fixture_test',
      sequenceNumber: 0,
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {},
    });
  });

  afterEach(() => {
    store.close();
    rmSync(artifactRoot, { recursive: true, force: true });
  });

  const input = (name: string, bytes: Uint8Array) => ({
    runId,
    name,
    contentType: 'application/json',
    bytes,
    correlationId: 'corr_artifact',
    sourceRevision: 'rev_1',
    configurationHash: validSha,
    executionMode: 'fixture_test' as const,
    attemptNumber: 1,
    createdAt: '2026-03-30T12:00:00Z',
  });

  it('writes run-scoped versioned bytes atomically and verifies SHA-256 on read', () => {
    const artifacts = new RunArtifactStore(store, artifactRoot);
    const firstBytes = Buffer.from('{"version":1}');
    const first = artifacts.write(input('report.json', firstBytes));
    const secondBytes = Buffer.from('{"version":2}');
    const second = artifacts.write(input('report.json', secondBytes));

    expect(first.version).toBe(1);
    expect(second.version).toBe(2);
    expect(first.logicalReference).toBe(`artifact:${first.id}`);
    expect(artifacts.read(runId, first.id)).toEqual(firstBytes);
    expect(artifacts.read(runId, second.id)).toEqual(secondBytes);
    expect(store.listArtifacts(runId)).toHaveLength(2);
  });

  it('rejects traversal inputs, cleans failed writes, and detects content tampering', () => {
    const artifacts = new RunArtifactStore(store, artifactRoot);
    expect(() =>
      artifacts.write({ ...input('../outside', Buffer.from('bad')), id: '../escape' })
    ).toThrow(/safe path segment/);

    expect(() => artifacts.write(input('../outside', Buffer.from('bad')))).toThrow();
    expect(existsSync(join(artifactRoot, 'outside'))).toBe(false);
    expect(store.listArtifacts(runId)).toHaveLength(0);

    const artifact = artifacts.write(input('evidence.json', Buffer.from('{"ok":true}')));
    writeFileSync(
      join(artifactRoot, runId, `${artifact.id}.v${artifact.version}.artifact`),
      'changed'
    );
    expect(() => artifacts.read(runId, artifact.id)).toThrow(/integrity check failed/);
  });
});
