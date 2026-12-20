import { randomUUID } from 'node:crypto';
import type { AfterlifeStore } from '@afterlife/storage';

type SaveRunInput = Parameters<AfterlifeStore['saveRun']>[0];
type SaveWorkflowInput = Parameters<AfterlifeStore['createRepairWorkflow']>[0];

export interface RepairTestFixtureOptions {
  readonly now?: string;
  readonly projectName?: string;
  readonly sourceRevision?: string;
  readonly configurationHash?: string;
  readonly executionMode?: SaveRunInput['executionMode'];
  readonly runStatus?: SaveRunInput['status'];
  readonly metadata?: SaveRunInput['metadata'];
  readonly createWorkflow?: boolean;
  readonly failureFingerprint?: string;
  readonly workflowStatus?: SaveWorkflowInput['status'];
  readonly workflowPayload?: SaveWorkflowInput['payload'];
}

export function seedRepairTestFixture(
  store: AfterlifeStore,
  options: RepairTestFixtureOptions = {}
) {
  const now = options.now ?? new Date().toISOString();
  const projectId = randomUUID();
  const runId = randomUUID();
  const taskId = randomUUID();
  const sourceRevision = options.sourceRevision ?? 'a'.repeat(40);
  const configurationHash = options.configurationHash ?? 'b'.repeat(64);

  store.saveProject({
    id: projectId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    name: options.projectName ?? 'Repair test fixture',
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
    status: options.runStatus ?? 'created',
    executionMode: options.executionMode ?? 'fixture_test',
    sequenceNumber: 0,
    sourceRevision,
    configurationHash,
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: options.metadata ?? {},
  });
  if (options.createWorkflow !== false) {
    store.createRepairWorkflow({
      taskId,
      runId,
      failureFingerprint: options.failureFingerprint ?? 'c'.repeat(64),
      status: options.workflowStatus ?? 'planned',
      payload: options.workflowPayload ?? {},
      createdAt: now,
      updatedAt: now,
    });
  }

  return { projectId, runId, taskId, now, sourceRevision, configurationHash };
}
