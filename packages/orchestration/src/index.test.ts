import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AfterlifeStore } from '@afterlife/storage';
import { trustedChildPath, type Run } from '@afterlife/domain';
import { TirionAdapter } from '@afterlife/integrations';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createTirionInspectionTool,
  createTirionRepairTool,
  executeAfterlifeWorkflow,
  type AfterlifeWorkflowInput,
} from './index.js';

const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const temporaryDirectories: string[] = [];

function seedRun(store: AfterlifeStore, executionMode: Run['executionMode'] = 'fixture_test'): Run {
  const projectId = randomUUID();
  const runId = randomUUID();
  const now = new Date().toISOString();
  store.saveProject({
    id: projectId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    name: 'Orchestration fixture',
    sourceRevision: 'fixture-revision',
    configurationHash: validSha,
    evidenceReferences: [],
  });
  return store.saveRun({
    id: runId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    projectId,
    status: 'running',
    executionMode,
    sequenceNumber: 0,
    sourceRevision: 'fixture-revision',
    configurationHash: validSha,
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: {},
  });
}

function fixtureInput(): AfterlifeWorkflowInput {
  return {
    application: 'Orchestration fixture',
    sourceRevision: 'fixture-revision',
    configurationHash: validSha,
    executionMode: 'fixture_test',
    workspaceRoot: '',
    qualityStatus: 'not_checked',
    vortexStatus: 'not_checked',
  };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('durable Omega orchestration', () => {
  it('persists synchronous workflow checkpoints and runs the deterministic four-agent fixture', async () => {
    const store = new AfterlifeStore(':memory:');
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-orchestration-'));
    temporaryDirectories.push(directory);
    try {
      const run = seedRun(store);
      const result = await executeAfterlifeWorkflow({
        store,
        toolJournalPath: join(directory, 'omega-tool-journal.sqlite'),
        run,
        input: fixtureInput(),
      });

      expect(result.status).toBe('succeeded');
      expect(store.listWorkflowCheckpoints(run.id).length).toBeGreaterThan(0);
      expect(
        store.listRunEvents(run.id).some((event) => event.eventType === 'workflow.finished')
      ).toBe(true);
      expect(store.listExternalOperations(run.id)).toHaveLength(0);
      expect(store.listObservations(run.id)).toMatchObject([
        {
          metricName: 'payment_to_order_invariant',
          value: 1,
          dimensions: {
            fixtureId: 'checkout-commit',
            outcome: 'preserved',
          },
        },
      ]);
      expect(result.steps.map((step) => step.nodeId)).toEqual(
        expect.arrayContaining([
          'atlas',
          'sample_observation',
          'chaos',
          'phoenix',
          'tirion_inspection',
          'tirion_repair',
          'argus',
        ])
      );
    } finally {
      store.close();
    }
  });

  it('retries malformed structured agent output once without treating provider errors as schema failures', async () => {
    const store = new AfterlifeStore(':memory:');
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-output-retry-'));
    temporaryDirectories.push(directory);
    try {
      const run = seedRun(store, 'recorded_replay');
      const result = await executeAfterlifeWorkflow({
        store,
        toolJournalPath: join(directory, 'omega-tool-journal.sqlite'),
        run,
        input: { ...fixtureInput(), executionMode: 'recorded_replay' },
        replayResponses: [
          '{"observedBehavior":"incomplete atlas response","invariants":[]}',
          JSON.stringify({
            observedBehavior: 'The local checkout sample records a payment and order commit.',
            invariants: ['A captured payment has a committed order.'],
            risks: [],
          }),
          JSON.stringify({
            interruptions: ['The static artifact does not execute application code.'],
            expectedRecovery: 'No application recovery conclusion is claimed.',
          }),
          JSON.stringify({
            repairRequired: false,
            recoveryPlan: ['Resume from the saved checkpoint.'],
            expectedResume: 'Continue from the first incomplete node.',
          }),
          JSON.stringify({
            verdict: 'inconclusive',
            evidence: ['No application runtime was exercised.'],
            completedOperations: ['atlas', 'sample_observation', 'chaos', 'phoenix'],
          }),
        ],
      });

      expect(result.status).toBe('succeeded');
      expect(result.steps.map((step) => step.nodeId)).toContain('atlas');
    } finally {
      store.close();
    }
  });

  it('performs a bounded read-only Tirion inspection and persists sanitized metadata', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-tirion-inspection-'));
    temporaryDirectories.push(directory);
    const store = new AfterlifeStore(':memory:');
    try {
      const run = seedRun(store, 'live');
      const workspace = join(directory, 'workspace');
      mkdirSync(workspace);
      writeFileSync(join(workspace, 'README.md'), '# Local project\n');
      let processArguments: readonly string[] = [];
      const adapter = new TirionAdapter({
        executable: process.execPath,
        workspaceRoots: [workspace],
        env: { PATH: trustedChildPath([process.execPath]) },
        runner: async (options) => {
          processArguments = options.args;
          return {
            exitCode: 0,
            signal: null,
            stdout: JSON.stringify({
              session_id: 'inspection-session',
              model_steps: [{}],
            }),
            stderr: '',
            timedOut: false,
            aborted: false,
            outputExceeded: false,
          };
        },
      });
      const inspectionTool = createTirionInspectionTool({
        store,
        run,
        adapterFactory: () => adapter,
      });
      const input: Parameters<typeof inspectionTool.execute>[0] = {
        executionMode: 'live',
        workspaceRoot: workspace,
        application: 'Orchestration fixture',
        sourceRevision: run.sourceRevision,
      };
      const context = {} as Parameters<typeof inspectionTool.execute>[1];

      const result = await inspectionTool.execute(input, context);
      const operation = store.listExternalOperations(run.id)[0];

      expect(result).toMatchObject({
        status: 'completed',
        classification: 'success',
        modelRequests: 1,
      });
      expect(processArguments).toContain('--mode');
      expect(processArguments[processArguments.indexOf('--mode') + 1]).toBe('ask');
      expect(processArguments[processArguments.indexOf('--max-model-requests') + 1]).toBe('4');
      expect(processArguments).toEqual(
        expect.arrayContaining(['write_file', 'edit_file', 'shell'])
      );
      expect(operation?.status).toBe('completed');
      expect(operation?.payload).toHaveProperty('requestDigestSha256');
      expect(operation?.payload).not.toHaveProperty('prompt');
    } finally {
      store.close();
    }
  });

  it('requires explicit opt-in before delegating a live Tirion repair', async () => {
    const store = new AfterlifeStore(':memory:');
    try {
      const run = seedRun(store, 'live');
      const repairTool = createTirionRepairTool({ store, run });
      const input: Parameters<typeof repairTool.execute>[0] = {
        phoenixOutput: JSON.stringify({
          repairRequired: true,
          recoveryPlan: ['Restore the documented business invariant.'],
          expectedResume: 'Verify the saved checkpoint.',
        }),
        executionMode: 'live',
        workspaceRoot: '/approved/disposable/workspace',
        application: 'Orchestration fixture',
        sourceRevision: run.sourceRevision,
      };
      const context = {} as Parameters<typeof repairTool.execute>[1];

      const result = await repairTool.execute(input, context);

      expect(result).toMatchObject({
        status: 'skipped',
        reason: 'live_repair_requires_explicit_opt_in',
      });
      expect(store.listExternalOperations(run.id)).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it('leaves an interrupted Tirion repair ambiguous and refuses to invoke it again', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'afterlife-tirion-journal-'));
    temporaryDirectories.push(directory);
    const store = new AfterlifeStore(':memory:');
    try {
      const run = seedRun(store, 'live');
      const workspace = join(directory, 'workspace');
      mkdirSync(workspace);
      let runnerCalls = 0;
      const adapter = new TirionAdapter({
        executable: process.execPath,
        workspaceRoots: [workspace],
        env: { PATH: trustedChildPath([process.execPath]) },
        runner: async () => {
          runnerCalls += 1;
          return {
            exitCode: null,
            signal: 'SIGTERM',
            stdout: '',
            stderr: '',
            timedOut: true,
            aborted: false,
            outputExceeded: false,
          };
        },
      });
      const repairTool = createTirionRepairTool({
        store,
        run,
        allowLiveRepair: true,
        adapterFactory: () => adapter,
      });
      const input: Parameters<typeof repairTool.execute>[0] = {
        phoenixOutput: JSON.stringify({
          repairRequired: true,
          recoveryPlan: ['Restore the documented business invariant.'],
          expectedResume: 'Verify the saved checkpoint.',
        }),
        executionMode: 'live',
        workspaceRoot: workspace,
        application: 'Orchestration fixture',
        sourceRevision: run.sourceRevision,
      };
      const context = {} as Parameters<typeof repairTool.execute>[1];

      const interrupted = await repairTool.execute(input, context);
      const resumed = await repairTool.execute(input, context);
      const operation = store.listExternalOperations(run.id)[0];

      expect(interrupted).toMatchObject({ status: 'ambiguous' });
      expect(resumed).toMatchObject({ status: 'ambiguous' });
      expect(runnerCalls).toBe(1);
      expect(operation?.status).toBe('unknown');
      expect(operation?.payload).not.toHaveProperty('prompt');
      expect(operation?.payload).toHaveProperty('requestDigestSha256');
    } finally {
      store.close();
    }
  });
});
