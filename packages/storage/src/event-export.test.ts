import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AfterlifeStore, exportRunEventsJsonl, reconcileRunEventsJsonl } from './index.js';

describe('run event JSONL export', () => {
  let store: AfterlifeStore;
  let outputRoot: string;
  let runId: string;

  const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  beforeEach(() => {
    store = new AfterlifeStore(':memory:');
    outputRoot = mkdtempSync(join(tmpdir(), 'afterlife-events-'));
    const projectId = randomUUID();
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: '2026-03-30T12:00:00Z',
      correlationId: 'corr_events',
      name: 'Event fixture',
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      evidenceReferences: [],
    });
    runId = randomUUID();
    store.saveRun({
      id: runId,
      schemaVersion: 1,
      createdAt: '2026-03-30T12:00:00Z',
      correlationId: 'corr_events',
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
    store.saveRunEvent({
      id: randomUUID(),
      schemaVersion: 1,
      createdAt: '2026-03-30T12:00:01Z',
      correlationId: 'corr_events',
      runId,
      sequenceNumber: 1,
      eventType: 'worker.started',
      payload: { worker: 'fixture' },
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      executionMode: 'fixture_test',
      attemptNumber: 1,
      evidenceReferences: [],
    });
  });

  afterEach(() => {
    store.close();
    rmSync(outputRoot, { recursive: true, force: true });
  });

  it('exports ordered JSONL and reconciles a partial file from durable events', () => {
    const outputPath = exportRunEventsJsonl(store, runId, outputRoot);
    const expected = store.listRunEvents(runId);
    const exported = readFileSync(outputPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(exported).toEqual(expected);

    writeFileSync(outputPath, '{"partial":');
    expect(reconcileRunEventsJsonl(store, runId, outputRoot)).toBe(outputPath);
    expect(
      readFileSync(outputPath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    ).toEqual(expected);
  });
});
