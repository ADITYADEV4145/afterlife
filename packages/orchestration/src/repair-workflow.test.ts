import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AfterlifeStore } from '@afterlife/storage';
import {
  PhoenixEvidenceError,
  runDurableStep,
  type PhoenixEvidenceErrorCode,
  type RepairEvidencePackage,
} from '@afterlife/repair';
import { describe, expect, it } from 'vitest';
import {
  buildPhoenixPromptView,
  validatePhoenixEvidence,
  type PhoenixAnalysis,
} from './repair-workflow.js';
import { nextRunEventSequence } from './run-event-sequence.js';

const sourcePath = 'fixtures/checkout/src/process.ts';
const sourceText = readFileSync(
  fileURLToPath(new URL('../../../fixtures/checkout/src/process.ts', import.meta.url)),
  'utf8'
);
const artifactDigests = ['1'.repeat(64), '2'.repeat(64)];

function makeEvidence(
  sourceFiles: readonly { readonly path: string; readonly content: string }[] = [
    { path: sourcePath, content: sourceText },
  ]
): RepairEvidencePackage {
  return {
    task: { relevantArtifactDigests: artifactDigests },
    sourceFiles,
  } as unknown as RepairEvidencePackage;
}

function paymentKeyRange() {
  const lines = sourceText.split('\n');
  const startIndex = lines.findIndex((line) => line.includes('const paymentKey ='));
  const endIndex = lines.findIndex((line) => line.includes('const confirmationKey ='));
  if (startIndex < 0 || endIndex < startIndex) {
    throw new Error('The seeded payment idempotency lines are unavailable.');
  }
  return { startLine: startIndex + 1, endLine: endIndex + 1 };
}

function checkoutCitationRange() {
  const lines = sourceText.split('\n');
  const referenceIndex = lines.findIndex((line) =>
    line.includes('const reference = request.variant ===')
  );
  const paymentKeyIndex = lines.findIndex((line) => line.includes('const paymentKey ='));
  const endIndex = lines.findIndex((line) => line.includes('const confirmationKey ='));
  const startIndex = referenceIndex >= 0 ? referenceIndex : paymentKeyIndex;
  if (startIndex < 0 || endIndex < startIndex) {
    throw new Error('The seeded checkout payment-key lines are unavailable.');
  }
  return { startLine: startIndex + 1, endLine: endIndex + 1 };
}

function checkoutContinuationRange() {
  const lines = sourceText.split('\n');
  const firstRange = checkoutCitationRange();
  const completionIndex = lines.findIndex(
    (line, index) =>
      index >= firstRange.endLine &&
      line.includes("recordOperationEvent(app, request, 'confirmation_enqueued');")
  );
  if (completionIndex < 0) {
    throw new Error('The seeded checkout confirmation lines are unavailable.');
  }
  return { startLine: firstRange.endLine + 1, endLine: completionIndex + 2 };
}

function makeAnalysis(
  input: {
    readonly evidenceReferences?: readonly string[];
    readonly sourceReferences?: PhoenixAnalysis['sourceReferences'];
    readonly claim?: string;
    readonly facts?: PhoenixAnalysis['facts'];
  } = {}
): PhoenixAnalysis {
  const range = paymentKeyRange();
  const sourceReference = {
    path: sourcePath,
    ...range,
    symbol: 'paymentKey',
  };
  return {
    observedFailure: 'One logical intent produced duplicate successful payments.',
    evidenceBackedExplanation: 'The persisted evidence shows distinct request IDs for one intent.',
    facts: input.facts ?? [
      {
        claim: input.claim ?? 'The duplicate requests use separate request IDs.',
        evidenceReferences: [
          ...(input.evidenceReferences ?? [
            `source:${sourcePath}:${range.startLine}-${range.endLine}`,
          ]),
        ],
      },
    ],
    sourceReferences: input.sourceReferences ?? [sourceReference],
    strategy: 'Use the logical intent ID as the idempotency key.',
    expectedConsequences: [],
    regressionRequirements: ['Preserve one payment for a duplicate intent.'],
    risks: [],
    confidence: 0.9,
    uncertainties: [],
    verificationRecommendations: ['Run the seeded repair regression.'],
  };
}

function expectPhoenixErrorCode(
  execute: () => unknown,
  expectedCode: PhoenixEvidenceErrorCode
): void {
  let thrown: unknown;
  try {
    execute();
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(PhoenixEvidenceError);
  expect((thrown as PhoenixEvidenceError).code).toBe(expectedCode);
}

function makeStore() {
  const store = new AfterlifeStore(':memory:');
  const runId = randomUUID();
  const projectId = randomUUID();
  const taskId = randomUUID();
  const now = new Date().toISOString();
  store.saveProject({
    id: projectId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    name: 'PHOENIX failure-reason test',
    sourceRevision: 'a'.repeat(40),
    configurationHash: 'b'.repeat(64),
    evidenceReferences: [],
  });
  store.saveRun({
    id: runId,
    schemaVersion: 1,
    createdAt: now,
    correlationId: runId,
    projectId,
    status: 'created',
    executionMode: 'fixture_test',
    sequenceNumber: 0,
    sourceRevision: 'a'.repeat(40),
    configurationHash: 'b'.repeat(64),
    attemptNumber: 1,
    evidenceReferences: [],
    metadata: { workflowType: 'repair' },
  });
  store.createRepairWorkflow({
    taskId,
    runId,
    failureFingerprint: 'c'.repeat(64),
    status: 'planned',
    payload: {},
    createdAt: now,
    updatedAt: now,
  });
  return { store, taskId };
}

describe('PHOENIX evidence citations', () => {
  it('numbers each source line and lists only the allowed evidence references', () => {
    const view = buildPhoenixPromptView(
      makeEvidence([{ path: 'src/sample.ts', content: 'const answer = 42;\nreturn answer;' }])
    );

    expect(view).toEqual({
      numberedSource: [{ path: 'src/sample.ts', text: '1| const answer = 42;\n2| return answer;' }],
      allowedEvidenceReferences: [
        'task.minimalReproduction',
        'task.invariantResults',
        'task.experimentConfigurations',
        `artifact:${artifactDigests[0]}`,
        `artifact:${artifactDigests[1]}`,
      ],
      referenceRules:
        'Facts may cite any in-file line range as source:<path>:<start>-<end>; each sourceReferences symbol must be a token in its cited lines or the name of the function enclosing them.',
    });
  });

  it('drops a bare source path fact while keeping a valid fact', () => {
    const facts: PhoenixAnalysis['facts'] = [
      { claim: 'Valid task evidence.', evidenceReferences: ['task.invariantResults'] },
      { claim: 'Invalid bare path.', evidenceReferences: [sourcePath] },
    ];
    const result = validatePhoenixEvidence(makeAnalysis({ facts }), makeEvidence());

    expect(result.analysis.facts).toEqual([facts[0]]);
    expect(result.citationReview.droppedFacts).toEqual([
      { index: 1, code: 'phoenix_evidence_reference_invalid' },
    ]);
  });

  it('drops an artifact UUID fact while keeping the other facts and its index', () => {
    const range = paymentKeyRange();
    const facts: PhoenixAnalysis['facts'] = [
      {
        claim: 'The payment key is visible in the source.',
        evidenceReferences: [`source:${sourcePath}:${range.startLine}-${range.endLine}`],
      },
      {
        claim: 'The UUID is not an allowed artifact digest.',
        evidenceReferences: [`artifact:${randomUUID()}`],
      },
      { claim: 'The invariant result is recorded.', evidenceReferences: ['task.invariantResults'] },
    ];
    const result = validatePhoenixEvidence(makeAnalysis({ facts }), makeEvidence());

    expect(result.analysis.facts).toEqual([facts[0], facts[2]]);
    expect(result.citationReview.droppedFacts).toEqual([
      { index: 1, code: 'phoenix_evidence_reference_invalid' },
    ]);
  });

  it('accepts the enclosing function symbol for a source range', () => {
    const range = paymentKeyRange();
    const analysis = makeAnalysis({
      sourceReferences: [{ path: sourcePath, ...range, symbol: 'runCheckout' }],
    });
    expect(validatePhoenixEvidence(analysis, makeEvidence()).analysis).toEqual(analysis);
  });

  it('accepts a literal token in the cited source range', () => {
    const range = paymentKeyRange();
    const analysis = makeAnalysis({
      sourceReferences: [{ path: sourcePath, ...range, symbol: 'paymentKey' }],
    });
    expect(validatePhoenixEvidence(analysis, makeEvidence()).analysis).toEqual(analysis);
  });

  it('accepts the live citation shape with adjacent source ranges and a task reference', () => {
    const firstRange = checkoutCitationRange();
    const secondRange = checkoutContinuationRange();
    const analysis = makeAnalysis({
      facts: [
        {
          claim: 'The checkout selects a payment idempotency key.',
          evidenceReferences: [
            `source:${sourcePath}:${firstRange.startLine}-${firstRange.endLine}`,
          ],
        },
        {
          claim: 'The checkout then persists payment, order, inventory, and confirmation state.',
          evidenceReferences: [
            `source:${sourcePath}:${secondRange.startLine}-${secondRange.endLine}`,
          ],
        },
        {
          claim: 'The invariant result documents the observed violation.',
          evidenceReferences: ['task.invariantResults'],
        },
      ],
      sourceReferences: [{ path: sourcePath, ...firstRange, symbol: 'runCheckout' }],
    });
    const result = validatePhoenixEvidence(analysis, makeEvidence());

    expect(result.analysis).toEqual(analysis);
    expect(result.citationReview).toEqual({
      droppedSourceReferences: [],
      droppedFacts: [],
    });
  });

  it('persists the citation review with the filtered analysis', async () => {
    const { store, taskId } = makeStore();
    const analysis = makeAnalysis({
      facts: [
        { claim: 'Invalid artifact reference.', evidenceReferences: [`artifact:${randomUUID()}`] },
        { claim: 'Valid task reference.', evidenceReferences: ['task.invariantResults'] },
      ],
    });
    const validation = validatePhoenixEvidence(analysis, makeEvidence());

    try {
      await runDurableStep({
        store,
        taskId,
        stepKey: 'phoenix.analysis',
        validate: (value: unknown) =>
          value as {
            analysis: PhoenixAnalysis;
            citationReview: typeof validation.citationReview;
          },
        execute: async () => validation,
      });
      expect(store.getRepairWorkflowStep(taskId, 'phoenix.analysis')).toMatchObject({
        status: 'completed',
        result: {
          analysis: validation.analysis,
          citationReview: validation.citationReview,
        },
      });
    } finally {
      store.close();
    }
  });

  it('throws when all facts have invalid evidence references', () => {
    const analysis = makeAnalysis({
      facts: [
        { claim: 'Bare path.', evidenceReferences: [sourcePath] },
        { claim: 'Unknown artifact.', evidenceReferences: [`artifact:${randomUUID()}`] },
      ],
    });
    expectPhoenixErrorCode(
      () => validatePhoenixEvidence(analysis, makeEvidence()),
      'phoenix_evidence_reference_invalid'
    );
  });

  it('drops a fact whose source range extends beyond the file', () => {
    const lineCount = sourceText.split('\n').length;
    const facts: PhoenixAnalysis['facts'] = [
      {
        claim: 'This range extends past the source file.',
        evidenceReferences: [`source:${sourcePath}:1-${lineCount + 1}`],
      },
      { claim: 'The task evidence is valid.', evidenceReferences: ['task.minimalReproduction'] },
    ];
    const result = validatePhoenixEvidence(makeAnalysis({ facts }), makeEvidence());

    expect(result.analysis.facts).toEqual([facts[1]]);
    expect(result.citationReview.droppedFacts).toEqual([
      { index: 0, code: 'phoenix_evidence_reference_invalid' },
    ]);
  });

  it('drops an invalid sourceReference while retaining a valid sourceReference', () => {
    const range = paymentKeyRange();
    const invalid = { path: sourcePath, ...range, symbol: 'ensureConfirmation' };
    const valid = { path: sourcePath, ...range, symbol: 'paymentKey' };
    const analysis = makeAnalysis({
      sourceReferences: [invalid, valid],
    });
    const result = validatePhoenixEvidence(analysis, makeEvidence());

    expect(result.analysis.sourceReferences).toEqual([valid]);
    expect(result.citationReview.droppedSourceReferences).toEqual([
      { index: 0, code: 'phoenix_symbol_not_in_range' },
    ]);
  });

  it('rejects a function symbol when the cited range is inside a different function', () => {
    const lines = sourceText.split('\n');
    const ensureConfirmationStart = lines.findIndex((line) =>
      line.includes('function ensureConfirmation(')
    );
    const confirmationToken = lines.findIndex(
      (line, index) => index > ensureConfirmationStart && line.includes("stableIdentifier('cnf',")
    );
    if (ensureConfirmationStart < 0 || confirmationToken < 0) {
      throw new Error('The seeded confirmation function lines are unavailable.');
    }
    const analysis = makeAnalysis({
      sourceReferences: [
        {
          path: sourcePath,
          startLine: confirmationToken + 1,
          endLine: confirmationToken + 1,
          symbol: 'runCheckout',
        },
      ],
    });
    expectPhoenixErrorCode(
      () => validatePhoenixEvidence(analysis, makeEvidence()),
      'phoenix_symbol_not_in_range'
    );
  });

  it('drops a sourceReference outside the evidence package while retaining a valid one', () => {
    const range = paymentKeyRange();
    const missingPath = 'fixtures/checkout/src/missing.ts';
    const missingReference = {
      path: missingPath,
      ...range,
      symbol: 'request.requestId',
    };
    const validReference = { path: sourcePath, ...range, symbol: 'paymentKey' };
    const analysis = makeAnalysis({
      sourceReferences: [missingReference, validReference],
    });
    const result = validatePhoenixEvidence(analysis, makeEvidence());

    expect(result.analysis.sourceReferences).toEqual([validReference]);
    expect(result.citationReview.droppedSourceReferences).toEqual([
      { index: 0, code: 'phoenix_source_outside_package' },
    ]);
  });

  it('accepts a corrected source citation using the seeded payment-key line range', () => {
    const range = paymentKeyRange();
    const analysis = makeAnalysis({
      evidenceReferences: [`source:${sourcePath}:${range.startLine}-${range.endLine}`],
    });
    const result = validatePhoenixEvidence(analysis, makeEvidence());

    expect(result.analysis).toEqual(analysis);
    expect(result.citationReview).toEqual({
      droppedSourceReferences: [],
      droppedFacts: [],
    });
  });

  it('persists the Phoenix error code without persisting model text', async () => {
    const { store, taskId } = makeStore();
    const modelText = 'model-output-sentinel-should-not-be-persisted';
    const analysis = makeAnalysis({
      claim: modelText,
      evidenceReferences: [sourcePath],
    });

    try {
      await expect(
        runDurableStep({
          store,
          taskId,
          stepKey: 'phoenix.analysis',
          validate: (value: unknown) => value as { analysis: PhoenixAnalysis },
          execute: async () => {
            const validation = validatePhoenixEvidence(analysis, makeEvidence());
            return {
              analysis: validation.analysis,
              citationReview: validation.citationReview,
            };
          },
        })
      ).rejects.toThrow('Repair step failed: phoenix.analysis');
      const failedStep = store.getRepairWorkflowStep(taskId, 'phoenix.analysis');
      expect(failedStep).toMatchObject({
        status: 'failed',
        result: { reason: 'phoenix_evidence_reference_invalid' },
      });
      expect(JSON.stringify(failedStep)).not.toContain(modelText);
    } finally {
      store.close();
    }
  });
});

describe('LOKI run event sequencing', () => {
  it('does not reuse a workflow event sequence after recording the detection matrix', () => {
    const { store, taskId } = makeStore();
    const workflow = store.getRepairWorkflow(taskId);
    if (workflow === null) throw new Error('Repair workflow is unavailable.');
    const run = store.getRun(workflow.runId);
    if (run === null) throw new Error('Repair run is unavailable.');
    const eventSequence = { value: 0 };
    const persistEvent = (sequenceNumber: number, eventType: string): void => {
      store.saveRunEvent({
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: new Date().toISOString(),
        correlationId: run.id,
        runId: run.id,
        sequenceNumber,
        eventType,
        payload: {},
        sourceRevision: run.sourceRevision,
        configurationHash: run.configurationHash,
        executionMode: run.executionMode,
        attemptNumber: run.attemptNumber,
        evidenceReferences: [],
      });
    };

    try {
      persistEvent(eventSequence.value, 'workflow.tool.started');
      eventSequence.value += 1;
      const matrixSequence = (store.listRunEvents(run.id).at(-1)?.sequenceNumber ?? -1) + 1;
      persistEvent(matrixSequence, 'loki.detection_matrix.recorded');
      const nextSequence = nextRunEventSequence(store, run.id, eventSequence);
      persistEvent(nextSequence, 'workflow.tool.completed');
      expect(store.listRunEvents(run.id).map((event) => event.sequenceNumber)).toEqual([0, 1, 2]);
    } finally {
      store.close();
    }
  });
});
