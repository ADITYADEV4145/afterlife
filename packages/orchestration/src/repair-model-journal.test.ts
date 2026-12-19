import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelProvider, ModelRequest } from '@future-agi/omega-core';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import type { RepairTask } from '@afterlife/repair';
import { afterEach, describe, expect, it } from 'vitest';
import {
  repairModelRequestDigest,
  withDurableRepairModelRequests,
  type ExecuteRepairWorkflowOptions,
} from './repair-workflow.js';

const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const directories: string[] = [];

function harness() {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-repair-model-journal-'));
  directories.push(directory);
  const store = new AfterlifeStore(join(directory, 'afterlife.sqlite'));
  const runId = randomUUID();
  const taskId = randomUUID();
  const projectId = randomUUID();
  const now = new Date().toISOString();
  const sourceRevision = 'a'.repeat(40);
  store.saveProject({
    id: projectId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    name: 'Repair model journal test',
    sourceRevision,
    configurationHash: validSha,
    evidenceReferences: [],
  });
  store.saveRun({
    id: runId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    projectId,
    status: 'running',
    executionMode: 'live',
    sequenceNumber: 0,
    sourceRevision,
    configurationHash: validSha,
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: { workflowType: 'repair' },
  });
  store.createRepairWorkflow({
    taskId,
    runId,
    failureFingerprint: 'b'.repeat(64),
    status: 'running',
    payload: {},
    createdAt: now,
    updatedAt: now,
  });
  const run = store.getRun(runId);
  if (run === null) throw new Error('Repair test run was not persisted.');
  const task = {
    taskId,
    runId,
    candidateBudget: { maxArtifactBytes: 1_000_000 },
    executionBudget: { maxModelCalls: 4 },
  } as unknown as RepairTask;
  const options = {
    store,
    artifactStore: new RunArtifactStore(store, join(directory, 'artifacts')),
    toolJournalPath: join(directory, 'tool-journal.sqlite'),
    run,
    taskId,
    repoRoot: directory,
    workspaceRoot: join(directory, 'workspaces'),
    ownerId: 'repair-model-journal-test',
  } as ExecuteRepairWorkflowOptions;
  const request = {
    agent: { id: 'phoenix_repair', model: 'google:gemini-3.5-flash-lite' },
    messages: [],
    tools: [],
    modalities: ['text'],
  } as unknown as ModelRequest;
  return { store, options, task, request };
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('durable repair model requests', () => {
  it('reuses a completed response without invoking the provider again', async () => {
    const { store, options, task, request } = harness();
    let calls = 0;
    const provider: ModelProvider = {
      id: 'test:repair-model',
      supports: ['text'],
      async generate() {
        calls += 1;
        return { content: '{"observedFailure":"recorded"}' };
      },
    };
    const durable = withDurableRepairModelRequests(provider, options, task);
    try {
      await expect(durable.generate(request)).resolves.toMatchObject({
        content: '{"observedFailure":"recorded"}',
      });
      await expect(durable.generate(request)).resolves.toMatchObject({
        content: '{"observedFailure":"recorded"}',
      });
      expect(calls).toBe(1);
      expect(store.listExternalOperations(options.run.id)).toMatchObject([
        { serviceName: 'omega-model', status: 'completed' },
      ]);
    } finally {
      store.close();
    }
  });

  it('allows a new bounded request after a received but invalid model response', async () => {
    const { store, options, task, request } = harness();
    let calls = 0;
    const provider: ModelProvider = {
      id: 'test:repair-model',
      supports: ['text'],
      async generate() {
        calls += 1;
        if (calls === 1) throw new Error('invalid_output: Agent output must be valid JSON.');
        return { content: '{"observedFailure":"recorded"}' };
      },
    };
    const durable = withDurableRepairModelRequests(provider, options, task);
    try {
      await expect(durable.generate(request)).rejects.toThrow('invalid_output:');
      await expect(durable.generate(request)).resolves.toMatchObject({
        content: '{"observedFailure":"recorded"}',
      });
      expect(calls).toBe(2);
      expect(store.listExternalOperations(options.run.id)).toMatchObject([
        { serviceName: 'omega-model', status: 'failed' },
        { serviceName: 'omega-model', status: 'completed' },
      ]);
    } finally {
      store.close();
    }
  });

  it('holds an unacknowledged external request for human review', async () => {
    const { store, options, task, request } = harness();
    const requestDigest = repairModelRequestDigest(request);
    store.beginExternalOperation({
      id: randomUUID(),
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      correlationId: task.taskId,
      runId: options.run.id,
      logicalKey: `repair:${task.taskId}:model:${request.agent.id}:${requestDigest}:1`,
      serviceName: 'omega-model',
      operationName: 'repair_agent_model_request',
      status: 'planned',
      attemptNumber: 1,
      executionMode: 'live',
      payload: {
        agentId: request.agent.id,
        requestDigest,
        callNumber: 1,
      },
      evidenceReferences: [],
      sourceRevision: options.run.sourceRevision,
      configurationHash: options.run.configurationHash,
    });
    let calls = 0;
    const provider: ModelProvider = {
      id: 'test:repair-model',
      supports: ['text'],
      async generate() {
        calls += 1;
        return { content: '{}' };
      },
    };
    const durable = withDurableRepairModelRequests(provider, options, task);
    try {
      await expect(durable.generate(request)).rejects.toThrow(
        'Repair model request outcome is ambiguous'
      );
      expect(calls).toBe(0);
      expect(store.listExternalOperations(options.run.id)).toMatchObject([
        { serviceName: 'omega-model', status: 'unknown' },
      ]);
      expect(store.getRepairWorkflow(task.taskId)?.status).toBe('blocked');
    } finally {
      store.close();
    }
  });
});
