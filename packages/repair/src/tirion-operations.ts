import { createHash, randomUUID } from 'node:crypto';
import type { ExternalOperation, Run } from '@afterlife/domain';
import type { TirionAdapter } from '@afterlife/integrations';
import type { AfterlifeStore } from '@afterlife/storage';
import type { RepairTask } from './contracts.js';
import { tirionModelRequestsUsed } from './model-request-budget.js';
import type { CandidateWorkspaceMetadata } from './workspace.js';

export interface TirionOperationOptions {
  readonly store: AfterlifeStore;
  readonly run: Run;
  readonly task: Pick<RepairTask, 'taskId' | 'candidateBudget'>;
  readonly tirionAdapter?: Pick<TirionAdapter, 'run'>;
  readonly tirionMaxModelRequests?: number;
  readonly signal?: AbortSignal;
  readonly assertLease?: () => void;
}

export interface TirionOperationInput {
  readonly options: TirionOperationOptions;
  readonly key: string;
  readonly operationName: string;
  readonly candidate: Pick<CandidateWorkspaceMetadata, 'candidateId' | 'workspacePath'>;
  readonly prompt: string;
  readonly promptSections: readonly { readonly name: string; readonly text: string }[];
}

export function createRepairOperation(input: {
  readonly run: Run;
  readonly task: Pick<RepairTask, 'taskId'>;
  readonly logicalKey: string;
  readonly serviceName: string;
  readonly operationName: string;
  readonly payload: Record<string, unknown>;
}): ExternalOperation {
  return {
    id: randomUUID(),
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    correlationId: input.task.taskId,
    runId: input.run.id,
    logicalKey: input.logicalKey,
    serviceName: input.serviceName,
    operationName: input.operationName,
    status: 'planned',
    attemptNumber: 1,
    executionMode: input.run.executionMode,
    payload: input.payload,
    evidenceReferences: [],
    sourceRevision: input.run.sourceRevision,
    configurationHash: input.run.configurationHash,
  };
}

export function tirionInvocationsUsed(input: TirionOperationOptions): number {
  return input.store
    .listExternalOperations(input.run.id)
    .filter(
      (operation) =>
        operation.serviceName === 'tirion' && operation.status !== 'skipped_with_reason'
    ).length;
}

export async function runTirionOperation(input: TirionOperationInput): Promise<{
  readonly status: 'completed' | 'failed' | 'ambiguous' | 'unavailable';
}> {
  const budget = input.options.tirionMaxModelRequests ?? 8;
  const promptSections = input.promptSections.map((section) => ({
    name: section.name,
    digestSha256: createHash('sha256').update(section.text).digest('hex'),
  }));
  const latest = input.options.store.getLatestExternalOperation(input.options.run.id, input.key);
  if (latest?.status === 'completed') return { status: 'completed' };
  if (
    latest !== null &&
    latest !== undefined &&
    ['started', 'interrupted', 'unknown', 'failed', 'reconciled'].includes(latest.status)
  ) {
    return { status: latest.status === 'failed' ? 'failed' : 'ambiguous' };
  }
  const used = input.options.store
    .listExternalOperations(input.options.run.id)
    .filter((operation) => operation.serviceName === 'tirion' && operation.executionMode === 'live')
    .reduce((total, operation) => total + tirionModelRequestsUsed(operation.payload), 0);
  const remaining = budget - used;
  if (remaining < 1 || input.options.tirionAdapter === undefined) {
    const skipped = input.options.store.beginExternalOperation(
      createRepairOperation({
        run: input.options.run,
        task: input.options.task,
        logicalKey: input.key,
        serviceName: 'tirion',
        operationName: input.operationName,
        payload: {
          candidateId: input.candidate.candidateId,
          model_steps: [],
          tirionMaxModelRequests: Math.max(0, remaining),
          modelRequestsUsed: used,
        },
      })
    );
    if (skipped.disposition === 'started') {
      input.options.store.transitionExternalOperation(skipped.operation.id, 'skipped_with_reason', {
        skipReason:
          remaining < 1 ? 'model_request_budget_exhausted' : 'tirion_adapter_not_configured',
      });
    }
    return { status: 'unavailable' };
  }
  if (
    tirionInvocationsUsed(input.options) >= input.options.task.candidateBudget.maxTirionInvocations
  ) {
    return { status: 'unavailable' };
  }

  const operation = input.options.store.beginExternalOperation(
    createRepairOperation({
      run: input.options.run,
      task: input.options.task,
      logicalKey: input.key,
      serviceName: 'tirion',
      operationName: input.operationName,
      payload: {
        candidateId: input.candidate.candidateId,
        tirionMaxModelRequests: remaining,
        evidenceReturnedToTirion: promptSections,
      },
    })
  );
  if (operation.disposition === 'ambiguous') return { status: 'ambiguous' };
  if (operation.disposition === 'already_completed') return { status: 'completed' };
  if (operation.disposition === 'skipped') return { status: 'unavailable' };
  input.options.assertLease?.();
  const startedAt = Date.now();
  const result = await input.options.tirionAdapter.run({
    workspace: input.candidate.workspacePath,
    prompt: input.prompt,
    mode: 'repair',
    maxModelRequests: remaining,
    allowedTools: ['read_file', 'write_file', 'edit_file'],
    timeoutMs: 120_000,
    maxOutputBytes: 512_000,
    ...(input.options.signal === undefined ? {} : { signal: input.options.signal }),
  });
  input.options.assertLease?.();
  const tirionResult = {
    classification: result.classification,
    durationMs: Math.max(0, Date.now() - startedAt),
    modelRequests: result.modelRequests,
  };
  if (result.classification === 'success') {
    input.options.store.transitionExternalOperation(operation.operation.id, 'completed', {
      evidenceReferences:
        result.sessionId === undefined ? [] : [`tirion-session:${result.sessionId}`],
      payload: { ...operation.operation.payload, tirionResult },
    });
    return { status: 'completed' };
  }
  input.options.store.transitionExternalOperation(operation.operation.id, 'failed', {
    failureDetails: {
      classification: result.classification,
      exitCode: result.exitCode,
    },
    payload: { ...operation.operation.payload, tirionResult },
  });
  return { status: 'failed' };
}
