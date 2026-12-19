import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  SqliteOmegaDurableTaskJournalStore,
  ToolRegistry,
  agentStep,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
  type AgentWorkflowCheckpoint,
  type AgentWorkflowRunInput,
  type AgentWorkflowRunOutput,
  type JsonValue,
  type RuntimeJournalOptions,
} from '@future-agi/omega-core';
import {
  AFTERLIFE_AGENT_IDS,
  DEFAULT_AFTERLIFE_MODEL,
  createAfterlifeAgents,
  createExecutionProvider,
  modelForExecutionMode,
} from '@afterlife/agents';
import { compareCodeUnits, type Run } from '@afterlife/domain';
import {
  CHECKOUT_CONTRACT,
  checkoutExperimentPlanSchema,
  loadCheckoutFixtureManifest,
  orderPlanForChaos,
  runCheckoutExperimentCampaign,
  validateAtlasCaseProposal,
  type CheckoutExperimentPlan,
} from '@afterlife/experiments';
import type { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';

export interface ExecuteCheckoutExperimentWorkflowOptions {
  readonly store: AfterlifeStore;
  readonly artifactStore: RunArtifactStore;
  readonly toolJournalPath: string;
  readonly run: Run;
  readonly plan: CheckoutExperimentPlan;
  readonly sourceRevision: string;
  readonly configurationHash: string;
  readonly workspaceRoot: string;
  readonly ownerId: string;
  readonly model?: string;
  readonly signal?: AbortSignal;
  readonly drainSignal?: AbortSignal;
  readonly assertLease?: () => void;
  readonly resume?: boolean;
}

const atlasOutputSchema = z
  .object({
    observedBehavior: z.string().max(1000),
    invariants: z.array(z.string().max(1000)).max(20),
    risks: z.array(z.string().max(1000)).max(20),
    selectedCaseIds: z
      .array(z.string().regex(/^[a-f0-9]{64}$/))
      .max(64)
      .optional(),
  })
  .strict();

const chaosOutputSchema = z
  .object({
    interruptions: z.array(z.string().max(1000)).max(20),
    expectedRecovery: z.string().max(1000),
    selectedCaseIds: z
      .array(z.string().regex(/^[a-f0-9]{64}$/))
      .max(64)
      .optional(),
  })
  .strict();

const validatePlanInputSchema = z
  .object({
    atlasOutput: z.string().min(1).max(16_000),
    callId: z.string().min(1).optional(),
  })
  .strict();

const validatedPlanSchema = z
  .object({
    schemaVersion: z.literal(1),
    planId: z.string().min(1),
    planDigest: z.string().regex(/^[a-f0-9]{64}$/),
    caseIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(64),
    priorityCaseIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(64),
    restoredMandatoryCaseIds: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(64),
    reasoningSummaryReference: z.string().min(1),
    selectedPlanReference: z.string().min(1),
    validatedPlanReference: z.string().min(1).optional(),
  })
  .strict();

const executePlanInputSchema = z
  .object({
    validatedPlan: validatedPlanSchema,
    chaosOutput: z.string().min(1).max(16_000),
    callId: z.string().min(1).optional(),
  })
  .strict();

function asJsonValue(value: object): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

function readAgentOutput<T>(content: string, schema: z.ZodType<T>): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content) as unknown;
  } catch {
    throw new Error('invalid_output: Experiment agent response must be JSON.');
  }
  try {
    return schema.parse(parsed);
  } catch {
    throw new Error('invalid_output: Experiment agent response does not match its schema.');
  }
}

function restoreOmegaCheckpoint(
  checkpoint: {
    readonly stateData: Record<string, unknown>;
  },
  expectedWorkflowId: string
): AgentWorkflowCheckpoint {
  if (checkpoint.stateData.workflowId !== expectedWorkflowId) {
    throw new Error('The durable checkpoint belongs to a different experiment workflow.');
  }
  const candidate = checkpoint.stateData.omegaCheckpoint;
  if (
    candidate === null ||
    typeof candidate !== 'object' ||
    !('id' in candidate) ||
    !('phase' in candidate) ||
    !('state' in candidate)
  ) {
    throw new Error('The latest durable experiment workflow checkpoint cannot be resumed.');
  }
  return candidate as AgentWorkflowCheckpoint;
}

async function withOmegaToolJournal<T>(
  databasePath: string,
  runId: string,
  execute: (journal: RuntimeJournalOptions) => Promise<T>
): Promise<T> {
  const journalStore = await SqliteOmegaDurableTaskJournalStore.open(databasePath);
  try {
    return await execute({ store: journalStore, runId });
  } finally {
    journalStore.close();
  }
}

function persistAgentIdentities(
  store: AfterlifeStore,
  run: Run,
  agents: ReturnType<typeof createAfterlifeAgents>,
  model: string
): void {
  const roles = [
    'experiment planner',
    'interruption selector',
    'recovery planner',
    'evidence verifier',
  ];
  agents.forEach((entry, index) => {
    const identityId = `${run.id}-${entry.spec.id}`;
    if (store.getAgentIdentity(identityId) !== null) return;
    store.saveAgentIdentity({
      id: identityId,
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      correlationId: run.id,
      name: entry.spec.name,
      role: roles[index] ?? 'resilience agent',
      provider: model.split(':')[0] ?? 'unknown',
      model,
      capabilities: ['registered-fixture-planning', 'deterministic-experiment-selection'],
    });
  });
}

function historicalObservations(options: ExecuteCheckoutExperimentWorkflowOptions): unknown[] {
  const previousRuns = options.store
    .listRuns()
    .filter(
      (run) =>
        run.projectId === options.run.projectId &&
        run.id !== options.run.id &&
        options.store.getExperimentCampaignForRun(run.id) !== null
    )
    .sort(
      (left, right) =>
        compareCodeUnits(right.createdAt, left.createdAt) || compareCodeUnits(right.id, left.id)
    )
    .slice(0, 10);
  return previousRuns.map((run) => {
    const campaign = options.store.getExperimentCampaignForRun(run.id);
    return {
      runId: run.id,
      sourceRevision: run.sourceRevision,
      variant: campaign?.variant ?? null,
      fixtureRevision: campaign?.fixtureRevision ?? null,
      failureGroups:
        campaign === null ? [] : options.store.listExperimentFailureGroups(campaign.id),
    };
  });
}

export async function executeCheckoutExperimentWorkflow(
  options: ExecuteCheckoutExperimentWorkflowOptions
): Promise<AgentWorkflowRunOutput> {
  options.assertLease?.();
  if (options.run.executionMode !== 'fixture_test' || options.plan.runId !== options.run.id) {
    throw new Error('Checkout experiments require a fixture_test run with its pinned plan.');
  }
  const plan = checkoutExperimentPlanSchema.parse(options.plan);
  const model = modelForExecutionMode(
    options.run.executionMode,
    options.model ?? DEFAULT_AFTERLIFE_MODEL
  );
  const provider = createExecutionProvider(options.run.executionMode, model);
  const providers = new ProviderRegistry().register(provider);
  const agents = createAfterlifeAgents(model);
  const atlas = agents[0];
  const chaos = agents[1];
  if (atlas === undefined || chaos === undefined) {
    throw new Error('ATLAS and CHAOS agent definitions are required for checkout experiments.');
  }
  const manifest = loadCheckoutFixtureManifest();
  const input = asJsonValue({
    runId: options.run.id,
    sourceRevision: options.sourceRevision,
    fixtureManifest: JSON.stringify(manifest),
    behavioralContract: JSON.stringify(CHECKOUT_CONTRACT),
    plan: JSON.stringify(plan),
    historicalObservations: JSON.stringify(historicalObservations(options)),
    budget: JSON.stringify(plan.budget),
  });
  let eventSequence =
    (options.store.listRunEvents(options.run.id).at(-1)?.sequenceNumber ?? -1) + 1;
  let checkpointSequence =
    (options.store.getLatestCheckpoint(options.run.id)?.sequenceNumber ?? -1) + 1;

  const writeArtifact = async (name: string, value: object): Promise<string> => {
    options.assertLease?.();
    const artifact = options.artifactStore.write({
      runId: options.run.id,
      name,
      contentType: 'application/json',
      bytes: Buffer.from(JSON.stringify(value)),
      correlationId: options.run.id,
      sourceRevision: options.sourceRevision,
      configurationHash: options.configurationHash,
      executionMode: options.run.executionMode,
      attemptNumber: options.run.attemptNumber,
    });
    options.assertLease?.();
    options.store.saveRunEvent({
      id: randomUUID(),
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      correlationId: options.run.id,
      runId: options.run.id,
      sequenceNumber: eventSequence,
      eventType: 'experiment.artifact.created',
      operationId: artifact.id,
      payload: {
        name,
        logicalReference: artifact.logicalReference,
        digestSha256: artifact.digestSha256,
      },
      sourceRevision: options.sourceRevision,
      configurationHash: options.configurationHash,
      executionMode: options.run.executionMode,
      attemptNumber: options.run.attemptNumber,
      evidenceReferences: [artifact.logicalReference],
    });
    eventSequence += 1;
    return artifact.logicalReference;
  };

  const validatePlanTool = tool({
    name: 'afterlife_validate_checkout_experiment_plan',
    description:
      'Validates ATLAS case priorities against the registered checkout plan and persists separate non-private summary artifacts.',
    inputSchema: {
      type: 'object',
      properties: { atlasOutput: { type: 'string', maxLength: 16_000 } },
      required: ['atlasOutput'],
      additionalProperties: false,
    },
    mutating: true,
    annotations: { idempotent: true, risk: 'low' },
    async execute(rawInput: unknown) {
      options.assertLease?.();
      const { atlasOutput } = validatePlanInputSchema.parse(rawInput);
      const output = readAgentOutput(atlasOutput, atlasOutputSchema);
      const priorities = validateAtlasCaseProposal(plan, output.selectedCaseIds ?? []);
      const ordered = orderPlanForChaos(plan, priorities);
      const omittedPriorities = plan.cases
        .filter((entry) => !priorities.includes(entry.experimentId))
        .map((entry) => entry.experimentId);
      const summaryReference = await writeArtifact('experiment-atlas-reasoning-summary', {
        schemaVersion: 1,
        observedBehavior: output.observedBehavior,
        invariants: output.invariants,
        risks: output.risks,
      });
      const selectedReference = await writeArtifact('experiment-atlas-selected-plan', {
        schemaVersion: 1,
        planId: plan.planId,
        planDigest: plan.planDigest,
        priorityCaseIds: priorities,
      });
      const validatedPlan = {
        schemaVersion: 1,
        planId: plan.planId,
        planDigest: plan.planDigest,
        caseIds: ordered.map((entry) => entry.experimentId),
        priorityCaseIds: priorities,
        restoredMandatoryCaseIds: omittedPriorities,
        reasoningSummaryReference: summaryReference,
        selectedPlanReference: selectedReference,
      };
      const validatedReference = await writeArtifact(
        'experiment-atlas-validated-plan',
        validatedPlan
      );
      return { ...validatedPlan, validatedPlanReference: validatedReference };
    },
  });

  const executeCampaignTool = tool({
    name: 'afterlife_execute_registered_checkout_plan',
    description:
      'Interprets CHAOS priorities only, then executes deterministic registered fixture operations through the owned-process runner.',
    inputSchema: {
      type: 'object',
      properties: {
        validatedPlan: {
          type: 'object',
          properties: {
            schemaVersion: { type: 'integer', enum: [1] },
            planId: { type: 'string', minLength: 1 },
            planDigest: { type: 'string', pattern: '^[a-f0-9]{64}$' },
            caseIds: {
              type: 'array',
              items: { type: 'string', pattern: '^[a-f0-9]{64}$' },
              maxItems: 64,
            },
            priorityCaseIds: {
              type: 'array',
              items: { type: 'string', pattern: '^[a-f0-9]{64}$' },
              maxItems: 64,
            },
            restoredMandatoryCaseIds: {
              type: 'array',
              items: { type: 'string', pattern: '^[a-f0-9]{64}$' },
              maxItems: 64,
            },
            reasoningSummaryReference: { type: 'string', minLength: 1 },
            selectedPlanReference: { type: 'string', minLength: 1 },
            validatedPlanReference: { type: 'string', minLength: 1 },
          },
          required: [
            'schemaVersion',
            'planId',
            'planDigest',
            'caseIds',
            'priorityCaseIds',
            'restoredMandatoryCaseIds',
            'reasoningSummaryReference',
            'selectedPlanReference',
          ],
          additionalProperties: false,
        },
        chaosOutput: { type: 'string', maxLength: 16_000 },
      },
      required: ['validatedPlan', 'chaosOutput'],
      additionalProperties: false,
    },
    mutating: true,
    annotations: { idempotent: true, risk: 'medium' },
    async execute(rawInput: unknown) {
      options.assertLease?.();
      const { validatedPlan, chaosOutput } = executePlanInputSchema.parse(rawInput);
      if (
        validatedPlan.planId !== plan.planId ||
        validatedPlan.planDigest !== plan.planDigest ||
        validatedPlan.caseIds.length !== plan.cases.length ||
        new Set(validatedPlan.caseIds).size !== plan.cases.length ||
        plan.cases.some((entry) => !validatedPlan.caseIds.includes(entry.experimentId))
      ) {
        throw new Error(
          'Validated ATLAS plan must retain every mandatory case from the registered plan.'
        );
      }
      const chaos = readAgentOutput(chaosOutput, chaosOutputSchema);
      const preferredCaseIds = validateAtlasCaseProposal(plan, chaos.selectedCaseIds ?? []);
      orderPlanForChaos(plan, preferredCaseIds);
      const report = await runCheckoutExperimentCampaign({
        store: options.store,
        artifactStore: options.artifactStore,
        plan,
        sourceRevision: options.sourceRevision,
        configurationHash: options.configurationHash,
        runAttemptNumber: options.run.attemptNumber,
        ownerId: options.ownerId,
        workspaceRoot: options.workspaceRoot,
        preferredCaseIds,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.assertLease === undefined ? {} : { assertLease: options.assertLease }),
      });
      const reportReference = await writeArtifact('checkout-experiment-campaign-report', {
        schemaVersion: 1,
        report,
        atlas: {
          reasoningSummaryReference: validatedPlan.reasoningSummaryReference,
          selectedPlanReference: validatedPlan.selectedPlanReference,
          validatedPlanReference: validatedPlan.validatedPlanReference ?? null,
        },
        chaos: {
          interruptions: chaos.interruptions,
          expectedRecovery: chaos.expectedRecovery,
        },
      });
      return asJsonValue({ report, reportReference });
    },
  });

  const tools = new ToolRegistry().register(validatePlanTool).register(executeCampaignTool);
  const experimentWorkflow = defineWorkflow({
    id: 'afterlife-checkout-experiment',
    name: 'AFTERLIFE checkout crash-consistency experiment',
    description: 'Plans, validates, and executes a bounded registered checkout fixture campaign.',
    version: '1',
    steps: [
      inputStep(),
      agentStep(AFTERLIFE_AGENT_IDS.atlas, atlas, {
        input:
          'Analyze only the registered local fixture. Manifest={{input.fixtureManifest}} ' +
          'Contract={{input.behavioralContract}} Plan={{input.plan}} Historical observations={{input.historicalObservations}} ' +
          'Source revision={{input.sourceRevision}} Budget={{input.budget}}. Return the bounded JSON schema. ' +
          'You may prioritize only case IDs present in the plan. Do not invent boundaries, alter the contract, ' +
          'omit mandatory cases, create executable actions, claim outcomes passed, or reveal private reasoning. ' +
          'Provide only a concise evidence-grounded summary and selectedCaseIds.',
        description: 'Summarize the registered contract and propose deterministic plan priorities.',
        retry: {
          maxAttempts: 2,
          retryOn: (error) => error instanceof Error && error.message.includes('invalid_output'),
        },
      }),
      toolStep('validate_atlas_plan', validatePlanTool.name, {
        arguments: { atlasOutput: '{{nodes.atlas.content}}' },
        description: 'Validate ATLAS priorities without dropping mandatory plan entries.',
      }),
      agentStep(AFTERLIFE_AGENT_IDS.chaos, chaos, {
        input:
          'Select or interpret only validated registered case IDs from this complete validated plan: ' +
          '{{nodes.validate_atlas_plan.content}}. Contract={{input.behavioralContract}}. ' +
          'Return the bounded JSON schema. Never create actions, shell commands, boundaries, or case IDs. ' +
          'Selections only affect deterministic ordering; the runner still executes every mandatory case.',
        description:
          'Prioritize validated interruption cases without generating executable actions.',
        retry: {
          maxAttempts: 2,
          retryOn: (error) => error instanceof Error && error.message.includes('invalid_output'),
        },
      }),
      toolStep('execute_checkout_campaign', executeCampaignTool.name, {
        arguments: {
          validatedPlan: '{{nodes.validate_atlas_plan.content}}',
          chaosOutput: '{{nodes.chaos.content}}',
        },
        description:
          'Execute only the fixed local checkout fixture through its owned process protocol.',
      }),
      outputStep('final', {
        inputFrom: 'nodes.execute_checkout_campaign.content',
      }),
    ],
  }).workflow;

  const routedModel = String(atlas.spec.model ?? model);
  persistAgentIdentities(options.store, options.run, agents, routedModel);
  const runtime = new OmegaRuntime({ providers, tools });
  const checkpointRecords = options.store.listWorkflowCheckpoints(options.run.id);
  const result = await withOmegaToolJournal(
    options.toolJournalPath,
    options.run.id,
    async (journal) => {
      const runner = new AgentWorkflowRunner({
        runtime,
        agents: [atlas.spec, chaos.spec],
        maxConcurrency: 1,
        maxSupersteps: 16,
        durability: 'sync',
        journal,
        onCheckpoint: (checkpoint) => {
          options.assertLease?.();
          const now = new Date().toISOString();
          options.store.saveWorkflowCheckpoint({
            id: randomUUID(),
            schemaVersion: 1,
            createdAt: now,
            correlationId: options.run.id,
            runId: options.run.id,
            sequenceNumber: checkpointSequence,
            nodeId: checkpoint.nextNodeIds[0] ?? checkpoint.phase,
            stateData: { workflowId: experimentWorkflow.id, omegaCheckpoint: checkpoint },
            completedNodes: [...checkpoint.completedNodeIds],
            sourceRevision: options.sourceRevision,
            configurationHash: options.configurationHash,
            executionMode: options.run.executionMode,
            attemptNumber: options.run.attemptNumber,
            evidenceReferences: [],
          });
          checkpointSequence += 1;
        },
        onEvent: (event) => {
          if (event.kind === 'workflow.model.stream') return;
          options.assertLease?.();
          options.store.saveRunEvent({
            id: randomUUID(),
            schemaVersion: 1,
            createdAt: event.timestamp,
            correlationId: options.run.id,
            runId: options.run.id,
            sequenceNumber: eventSequence,
            eventType: event.kind,
            ...(event.nodeId === undefined ? {} : { agentId: event.nodeId }),
            payload: {
              kind: event.kind,
              workflowRunId: event.workflowRunId,
              ...(event.superstep === undefined ? {} : { superstep: event.superstep }),
              ...(event.step?.status === undefined ? {} : { stepStatus: event.step.status }),
            },
            sourceRevision: options.sourceRevision,
            configurationHash: options.configurationHash,
            executionMode: options.run.executionMode,
            attemptNumber: options.run.attemptNumber,
            evidenceReferences: [],
          });
          eventSequence += 1;
        },
      });
      const workflowInput: AgentWorkflowRunInput = {
        input,
        sessionId: options.run.id,
        metadata: { runId: options.run.id, executionMode: options.run.executionMode },
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.drainSignal === undefined ? {} : { drain: options.drainSignal }),
      };
      if (!options.resume) return runner.run(experimentWorkflow, workflowInput);
      const latest = options.store.getLatestCheckpoint(options.run.id);
      if (latest === null) {
        throw new Error('No durable experiment checkpoint is available for this run.');
      }
      return runner.resume(experimentWorkflow, workflowInput, {
        checkpoint: restoreOmegaCheckpoint(latest, experimentWorkflow.id),
        previousCheckpoints: checkpointRecords
          .filter((record) => record.sequenceNumber <= latest.sequenceNumber)
          .map((record) => restoreOmegaCheckpoint(record, experimentWorkflow.id)),
      });
    }
  );

  if (result.status === 'succeeded') {
    options.assertLease?.();
    const artifact = options.artifactStore.write({
      runId: options.run.id,
      name: 'checkout-experiment-workflow-result',
      contentType: 'application/json',
      bytes: Buffer.from(JSON.stringify(result.output)),
      correlationId: options.run.id,
      sourceRevision: options.sourceRevision,
      configurationHash: options.configurationHash,
      executionMode: options.run.executionMode,
      attemptNumber: options.run.attemptNumber,
    });
    options.assertLease?.();
    options.store.saveRunEvent({
      id: randomUUID(),
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      correlationId: options.run.id,
      runId: options.run.id,
      sequenceNumber: eventSequence,
      eventType: 'experiment.workflow_result_created',
      operationId: artifact.id,
      payload: { logicalReference: artifact.logicalReference, digestSha256: artifact.digestSha256 },
      sourceRevision: options.sourceRevision,
      configurationHash: options.configurationHash,
      executionMode: options.run.executionMode,
      attemptNumber: options.run.attemptNumber,
      evidenceReferences: [artifact.logicalReference],
    });
  }
  return result;
}
