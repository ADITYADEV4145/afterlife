import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AfterlifeStore } from '@afterlife/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RepairTask } from './contracts.js';
import { runTirionOperation, type TirionOperationOptions } from './tirion-operations.js';
import { seedRepairTestFixture } from './test-fixtures.js';

const directories: string[] = [];
const stores: AfterlifeStore[] = [];

function makeTirionFixture(budget: number | undefined) {
  const directory = mkdtempSync(join(tmpdir(), 'afterlife-tirion-budget-'));
  directories.push(directory);
  const store = new AfterlifeStore(join(directory, 'afterlife.sqlite'));
  stores.push(store);
  const { runId, taskId } = seedRepairTestFixture(store, { executionMode: 'live' });
  const run = store.getRun(runId)!;
  const task = {
    taskId,
    candidateBudget: { maxTirionInvocations: 8 },
  } as unknown as RepairTask;
  const limits: number[] = [];
  const adapter = {
    run: vi.fn(async (input: { maxModelRequests: number }) => {
      limits.push(input.maxModelRequests);
      return {
        classification: 'success',
        modelRequests: 5,
        sessionId: 'controlled-double-session',
      };
    }),
  } as unknown as NonNullable<TirionOperationOptions['tirionAdapter']>;
  const options: TirionOperationOptions = {
    store,
    run,
    task,
    tirionAdapter: adapter,
    ...(budget === undefined ? {} : { tirionMaxModelRequests: budget }),
  };
  const inputFor = (key: string) => ({
    options,
    key,
    operationName: 'repair_candidate_generation',
    candidate: {
      candidateId: 'a'.repeat(32),
      workspacePath: join(directory, 'candidate'),
    },
    prompt: 'Repair the test defect.',
    promptSections: [{ name: 'instructions', text: 'Repair the test defect.' }],
  });

  return { store, runId, inputFor, limits };
}

afterEach(() => {
  for (const store of stores.splice(0)) store.close();
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe('Tirion model requests per repair run', () => {
  it('passes only the remaining default run budget to the second operation', async () => {
    const fixture = makeTirionFixture(undefined);

    await expect(runTirionOperation(fixture.inputFor('regression'))).resolves.toEqual({
      status: 'completed',
    });
    await expect(runTirionOperation(fixture.inputFor('candidate'))).resolves.toEqual({
      status: 'completed',
    });

    expect(fixture.limits).toEqual([8, 3]);
  });

  it('records an exhausted second operation as skipped without calling the adapter', async () => {
    const fixture = makeTirionFixture(5);

    await runTirionOperation(fixture.inputFor('regression'));
    await expect(runTirionOperation(fixture.inputFor('candidate'))).resolves.toEqual({
      status: 'unavailable',
    });

    expect(fixture.limits).toEqual([5]);
    expect(fixture.store.getLatestExternalOperation(fixture.runId, 'candidate')).toMatchObject({
      status: 'skipped_with_reason',
      skipReason: 'model_request_budget_exhausted',
      payload: { model_steps: [] },
    });
  });
});
