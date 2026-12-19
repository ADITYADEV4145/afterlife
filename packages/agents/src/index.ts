import {
  createProviderFromModel,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
} from '@future-agi/omega-core';
import { agent } from '@future-agi/omega-sdk';
import { appendFileSync, existsSync } from 'node:fs';
import { z } from 'zod';

export const DEFAULT_AFTERLIFE_MODEL = 'google/gemini-3.5-flash-lite';

export const AFTERLIFE_AGENT_IDS = {
  atlas: 'atlas',
  chaos: 'chaos',
  phoenix: 'phoenix',
  argus: 'argus',
} as const;

const outputSchemas = {
  atlas: {
    type: 'object',
    additionalProperties: false,
    required: ['observedBehavior', 'invariants', 'risks'],
    properties: {
      observedBehavior: { type: 'string', maxLength: 1000 },
      invariants: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 1000 } },
      risks: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 1000 } },
      selectedCaseIds: { type: 'array', maxItems: 64, items: { type: 'string', maxLength: 64 } },
    },
  },
  chaos: {
    type: 'object',
    additionalProperties: false,
    required: ['interruptions', 'expectedRecovery'],
    properties: {
      interruptions: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 1000 } },
      expectedRecovery: { type: 'string', maxLength: 1000 },
      selectedCaseIds: { type: 'array', maxItems: 64, items: { type: 'string', maxLength: 64 } },
    },
  },
  phoenix: {
    type: 'object',
    additionalProperties: false,
    required: ['repairRequired', 'recoveryPlan', 'expectedResume'],
    properties: {
      repairRequired: { type: 'boolean' },
      recoveryPlan: {
        type: 'array',
        maxItems: 20,
        items: { type: 'string', maxLength: 1000 },
      },
      expectedResume: { type: 'string', maxLength: 1000 },
    },
  },
  argus: {
    type: 'object',
    additionalProperties: false,
    required: ['verdict', 'evidence', 'completedOperations'],
    properties: {
      verdict: { type: 'string', enum: ['passed', 'failed', 'inconclusive'] },
      evidence: { type: 'array', maxItems: 20, items: { type: 'string', maxLength: 1000 } },
      completedOperations: {
        type: 'array',
        maxItems: 20,
        items: { type: 'string', maxLength: 200 },
      },
    },
  },
};

const boundedTextList = z.array(z.string().max(1000)).max(20);
const agentOutputValidators = {
  [AFTERLIFE_AGENT_IDS.atlas]: z
    .object({
      observedBehavior: z.string().max(1000),
      invariants: boundedTextList,
      risks: boundedTextList,
      selectedCaseIds: z.array(z.string().max(64)).max(64).optional(),
    })
    .strict(),
  [AFTERLIFE_AGENT_IDS.chaos]: z
    .object({
      interruptions: boundedTextList,
      expectedRecovery: z.string().max(1000),
      selectedCaseIds: z.array(z.string().max(64)).max(64).optional(),
    })
    .strict(),
  [AFTERLIFE_AGENT_IDS.phoenix]: z
    .object({
      repairRequired: z.boolean(),
      recoveryPlan: boundedTextList,
      expectedResume: z.string().max(1000),
    })
    .strict(),
  [AFTERLIFE_AGENT_IDS.argus]: z
    .object({
      verdict: z.enum(['passed', 'failed', 'inconclusive']),
      evidence: boundedTextList,
      completedOperations: z.array(z.string().max(200)).max(20),
    })
    .strict(),
};

function validateAgentOutput(agentId: string, content: ModelResponse['content']): void {
  const validator = agentOutputValidators[agentId as keyof typeof agentOutputValidators];
  if (validator === undefined) {
    throw new Error('invalid_output: No output schema is defined for this agent.');
  }
  if (typeof content !== 'string') {
    throw new Error('invalid_output: Agent output must be JSON text.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content) as unknown;
  } catch {
    throw new Error('invalid_output: Agent output must be valid JSON.');
  }
  if (!validator.safeParse(parsed).success) {
    throw new Error('invalid_output: Agent output does not match its bounded schema.');
  }
}

function withAgentOutputValidation(provider: ModelProvider): ModelProvider {
  const validatedProvider = Object.create(provider) as ModelProvider;
  Object.defineProperty(validatedProvider, 'generate', {
    value: async (request: ModelRequest): Promise<ModelResponse> => {
      const response = await provider.generate(request);
      validateAgentOutput(request.agent.id, response.content);
      return response;
    },
  });
  return validatedProvider;
}

export function omegaModelId(model: string): string {
  const normalized = model.includes('/') ? model.replace('/', ':') : model;
  if (!normalized.includes(':')) {
    throw new Error('AFTERLIFE_MODEL must use vendor:model or vendor/model format.');
  }
  return normalized;
}

export function createAfterlifeAgents(model = DEFAULT_AFTERLIFE_MODEL) {
  const routedModel = omegaModelId(model);
  return [
    agent({
      id: AFTERLIFE_AGENT_IDS.atlas,
      name: 'ATLAS',
      description: 'Establishes expected business behavior and invariants.',
      instructions:
        'Identify the application behavior and explicit business invariants from the supplied run context. Return only evidence-grounded observations; do not invent counts or claim unobserved tests.',
      model: routedModel,
      tools: [],
      memory: false,
      learning: false,
      output: outputSchemas.atlas,
    }),
    agent({
      id: AFTERLIFE_AGENT_IDS.chaos,
      name: 'CHAOS',
      description: 'Evaluates interruption scenarios against the established invariants.',
      instructions:
        'Assess how the established application behavior responds to interruption. Return bounded scenarios and expected recovery based only on the supplied context.',
      model: routedModel,
      tools: [],
      memory: false,
      learning: false,
      output: outputSchemas.chaos,
    }),
    agent({
      id: AFTERLIFE_AGENT_IDS.phoenix,
      name: 'PHOENIX',
      description: 'Plans safe, reversible recovery and candidate repair steps.',
      instructions:
        'Propose a minimal recovery plan tied to the supplied interruption evidence. Set repairRequired only when the evidence shows a code repair is needed. Do not claim to have modified or executed the application.',
      model: routedModel,
      tools: [],
      memory: false,
      learning: false,
      output: outputSchemas.phoenix,
    }),
    agent({
      id: AFTERLIFE_AGENT_IDS.argus,
      name: 'ARGUS',
      description: 'Independently verifies available evidence and assigns a truthful verdict.',
      instructions:
        'Independently judge the evidence and prior agent outputs. SonarQube quality-gate status and Vortex readiness are separate context, not proof of business behavior. Return passed only when the evidence directly supports the expected business behavior; otherwise use failed or inconclusive.',
      model: routedModel,
      tools: [],
      memory: false,
      learning: false,
      output: outputSchemas.argus,
    }),
  ] as const;
}

export type ExecutionMode = 'live' | 'fixture_test' | 'recorded_replay';

export function modelForExecutionMode(mode: ExecutionMode, configuredModel: string): string {
  if (mode === 'fixture_test') {
    return 'afterlife:fixture';
  }
  if (mode === 'recorded_replay') {
    return 'afterlife:recorded_replay';
  }
  return configuredModel;
}

const fixtureResponses: Readonly<Record<string, string>> = {
  [AFTERLIFE_AGENT_IDS.atlas]: JSON.stringify({
    observedBehavior: 'The checkout sample records a captured payment followed by an order commit.',
    invariants: ['A captured payment must have a committed order for the same transaction.'],
    risks: [],
  }),
  [AFTERLIFE_AGENT_IDS.chaos]: JSON.stringify({
    interruptions: ['The static sample does not execute an application interruption.'],
    expectedRecovery: 'No application recovery conclusion can be drawn from the static sample.',
  }),
  [AFTERLIFE_AGENT_IDS.phoenix]: JSON.stringify({
    repairRequired: false,
    recoveryPlan: ['Resume from the latest checkpoint without repeating completed nodes.'],
    expectedResume: 'The workflow continues from the first incomplete node.',
  }),
  [AFTERLIFE_AGENT_IDS.argus]: JSON.stringify({
    verdict: 'inconclusive',
    evidence: [
      'The fixture validates workflow recovery mechanics; application business behavior was not exercised.',
    ],
    completedOperations: ['atlas', 'sample_observation', 'chaos', 'phoenix'],
  }),
};

function createRecordedProvider(
  id: string,
  responseFor: (request: ModelRequest) => string,
  beforeResponse?: (request: ModelRequest) => Promise<void>
): ModelProvider {
  return {
    id,
    supports: ['text'],
    async generate(request: ModelRequest): Promise<ModelResponse> {
      await beforeResponse?.(request);
      return { content: responseFor(request) };
    },
  };
}

async function recordFixtureCall(request: ModelRequest): Promise<void> {
  const callLog = process.env.AFTERLIFE_FIXTURE_CALL_LOG;
  if (callLog !== undefined) {
    appendFileSync(callLog, `${request.agent.id}\n`, { mode: 0o600 });
  }

  const blockedAgent = process.env.AFTERLIFE_FIXTURE_BLOCK_AGENT;
  const releaseFile = process.env.AFTERLIFE_FIXTURE_RELEASE_FILE;
  if (request.agent.id === blockedAgent && releaseFile !== undefined) {
    while (!existsSync(releaseFile)) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
}

export function createExecutionProvider(
  mode: ExecutionMode,
  model = DEFAULT_AFTERLIFE_MODEL,
  replayResponses?: readonly string[]
): ModelProvider {
  if (mode === 'live') {
    return withAgentOutputValidation(createProviderFromModel(omegaModelId(model)));
  }

  if (mode === 'fixture_test') {
    return withAgentOutputValidation(
      createRecordedProvider(
        'afterlife:fixture',
        (request) => {
          const response = fixtureResponses[request.agent.id];
          if (response === undefined) {
            throw new Error(`No fixture response is defined for agent ${request.agent.id}.`);
          }
          return response;
        },
        recordFixtureCall
      )
    );
  }

  if (replayResponses === undefined || replayResponses.length === 0) {
    throw new Error('recorded_replay requires at least one recorded model response.');
  }
  let responseIndex = 0;
  return withAgentOutputValidation(
    createRecordedProvider('afterlife:recorded_replay', () => {
      const response = replayResponses[responseIndex];
      if (response === undefined) {
        throw new Error('The recorded replay does not contain a response for this model request.');
      }
      responseIndex += 1;
      return response;
    })
  );
}
