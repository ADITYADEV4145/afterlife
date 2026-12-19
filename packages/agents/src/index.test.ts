import type { AgentSpec, ModelRequest } from '@future-agi/omega-core';
import { describe, expect, it } from 'vitest';
import {
  AFTERLIFE_AGENT_IDS,
  AFTERLIFE_REPAIR_AGENT_IDS,
  DEFAULT_AFTERLIFE_MODEL,
  createAfterlifeAgents,
  createExecutionProvider,
  createRepairAgents,
  modelForExecutionMode,
  omegaModelId,
} from './index.js';

function modelRequest(agentId: string): ModelRequest {
  return {
    agent: { id: agentId } as AgentSpec,
    messages: [],
    tools: [],
    modalities: ['text'],
  };
}

describe('AFTERLIFE agents', () => {
  it('defines the four named agents with the Gemini Flash-Lite default route', () => {
    const agents = createAfterlifeAgents();

    expect(DEFAULT_AFTERLIFE_MODEL).toBe('google/gemini-3.5-flash-lite');
    expect(agents.map((each) => each.spec.id)).toEqual([
      AFTERLIFE_AGENT_IDS.atlas,
      AFTERLIFE_AGENT_IDS.chaos,
      AFTERLIFE_AGENT_IDS.phoenix,
      AFTERLIFE_AGENT_IDS.argus,
    ]);
    expect(agents.map((each) => each.spec.model)).toEqual(
      Array.from({ length: 4 }, () => 'google:gemini-3.5-flash-lite')
    );
    expect(omegaModelId('vendor:model-name')).toBe('vendor:model-name');
    expect(omegaModelId('vendor/model-name')).toBe('vendor:model-name');
  });

  it('defines separate structured PHOENIX and ARGUS repair agents with fixture responses', async () => {
    const agents = createRepairAgents();
    const provider = createExecutionProvider('fixture_test');
    expect(agents.map((each) => each.spec.id)).toEqual([
      AFTERLIFE_REPAIR_AGENT_IDS.phoenix,
      AFTERLIFE_REPAIR_AGENT_IDS.argus,
    ]);
    expect(agents.map((each) => each.spec.name)).toEqual(['PHOENIX', 'ARGUS']);

    const phoenix = await provider.generate(modelRequest(AFTERLIFE_REPAIR_AGENT_IDS.phoenix));
    const argus = await provider.generate(modelRequest(AFTERLIFE_REPAIR_AGENT_IDS.argus));
    expect(JSON.parse(String(phoenix.content))).toMatchObject({
      observedFailure: expect.any(String),
      sourceReferences: [expect.objectContaining({ path: 'fixtures/checkout/src/process.ts' })],
    });
    expect(JSON.parse(String(argus.content))).toMatchObject({
      behavioralVerdict: 'passed',
      checkResults: expect.arrayContaining([
        expect.objectContaining({ checkId: 'quality_gate', outcome: 'unavailable' }),
        expect.objectContaining({ checkId: 'existing_tests', outcome: 'inconclusive' }),
      ]),
    });
  });

  it('keeps fixture execution deterministic and separate from live model routing', async () => {
    const fixture = createExecutionProvider('fixture_test');
    const response = await fixture.generate(modelRequest(AFTERLIFE_AGENT_IDS.atlas));

    expect(fixture.id).toBe('afterlife:fixture');
    expect(response.content).toContain('captured payment');
    expect(modelForExecutionMode('fixture_test', DEFAULT_AFTERLIFE_MODEL)).toBe(
      'afterlife:fixture'
    );
    expect(modelForExecutionMode('recorded_replay', DEFAULT_AFTERLIFE_MODEL)).toBe(
      'afterlife:recorded_replay'
    );
    expect(modelForExecutionMode('live', DEFAULT_AFTERLIFE_MODEL)).toBe(DEFAULT_AFTERLIFE_MODEL);
  });

  it('replays only the supplied recorded responses in order', async () => {
    const first = JSON.stringify({ observedBehavior: 'first', invariants: [], risks: [] });
    const second = JSON.stringify({ interruptions: [], expectedRecovery: 'second' });
    const replay = createExecutionProvider('recorded_replay', undefined, [first, second]);

    await expect(replay.generate(modelRequest('atlas'))).resolves.toEqual({
      content: first,
    });
    await expect(replay.generate(modelRequest('chaos'))).resolves.toEqual({
      content: second,
    });
    await expect(replay.generate(modelRequest('phoenix'))).rejects.toThrow(
      'does not contain a response'
    );
  });

  it('rejects malformed and unbounded structured agent output', async () => {
    const malformed = createExecutionProvider('recorded_replay', undefined, [
      '{"observedBehavior":"incomplete","invariants":[]}',
    ]);
    const oversized = createExecutionProvider('recorded_replay', undefined, [
      JSON.stringify({ observedBehavior: 'x'.repeat(1001), invariants: [], risks: [] }),
    ]);

    await expect(malformed.generate(modelRequest('atlas'))).rejects.toThrow('invalid_output');
    await expect(oversized.generate(modelRequest('atlas'))).rejects.toThrow('invalid_output');
  });

  it('requires explicit input for recorded replay and a vendor-qualified live model', () => {
    expect(() => createExecutionProvider('recorded_replay')).toThrow(
      'requires at least one recorded'
    );
    expect(() => omegaModelId('model-without-vendor')).toThrow('vendor:model');
  });
});
