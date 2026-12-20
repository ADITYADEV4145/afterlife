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
  const startIndex = lines.findIndex((line) =>
    line.includes('const paymentKey = reference ? request.intentId : request.requestId;')
  );
  const endIndex = lines.findIndex((line) =>
    line.includes('const confirmationKey = reference ? request.intentId : request.requestId;')
  );
  if (startIndex < 0 || endIndex < startIndex) {
    throw new Error('The seeded payment idempotency lines are unavailable.');
  }
  return { startLine: startIndex + 1, endLine: endIndex + 1 };
}

function makeAnalysis(
  input: {
    readonly evidenceReferences?: readonly string[];
    readonly sourceReferences?: PhoenixAnalysis['sourceReferences'];
    readonly claim?: string;
  } = {}
): PhoenixAnalysis {
  const range = paymentKeyRange();
  const sourceReference = {
    path: sourcePath,
    ...range,
    symbol: 'request.requestId',
  };
  return {
    observedFailure: 'One logical intent produced duplicate successful payments.',
    evidenceBackedExplanation: 'The persisted evidence shows distinct request IDs for one intent.',
    facts: [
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
        'Cite code as source:<path>:<start>-<end> using numberedSource line numbers; each sourceReferences symbol must be a token within those cited lines or the name of the function enclosing them.',
    });
  });

  it('rejects a bare source path as a fact reference', () => {
    expectPhoenixErrorCode(
      () =>
        validatePhoenixEvidence(makeAnalysis({ evidenceReferences: [sourcePath] }), makeEvidence()),
      'phoenix_evidence_reference_invalid'
    );
  });

  it('rejects an artifact UUID as a fact reference', () => {
    expectPhoenixErrorCode(
      () =>
        validatePhoenixEvidence(
          makeAnalysis({ evidenceReferences: [`artifact:${randomUUID()}`] }),
          makeEvidence()
        ),
      'phoenix_evidence_reference_invalid'
    );
  });

  it('accepts the enclosing function symbol for a source range', () => {
    const range = paymentKeyRange();
    const analysis = makeAnalysis({
      sourceReferences: [{ path: sourcePath, ...range, symbol: 'runCheckout' }],
    });
    expect(validatePhoenixEvidence(analysis, makeEvidence())).toEqual(analysis);
  });

  it('accepts a literal token in the cited source range', () => {
    const range = paymentKeyRange();
    const analysis = makeAnalysis({
      sourceReferences: [{ path: sourcePath, ...range, symbol: 'paymentKey' }],
    });
    expect(validatePhoenixEvidence(analysis, makeEvidence())).toEqual(analysis);
  });

  it('rejects a function symbol that does not enclose the cited source range', () => {
    const range = paymentKeyRange();
    const analysis = makeAnalysis({
      sourceReferences: [{ path: sourcePath, ...range, symbol: 'ensureConfirmation' }],
    });
    expectPhoenixErrorCode(
      () => validatePhoenixEvidence(analysis, makeEvidence()),
      'phoenix_symbol_not_in_range'
    );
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

  it('rejects a source outside the deterministic evidence package', () => {
    const range = paymentKeyRange();
    const missingPath = 'fixtures/checkout/src/missing.ts';
    const analysis = makeAnalysis({
      evidenceReferences: [`source:${missingPath}:${range.startLine}-${range.endLine}`],
      sourceReferences: [{ path: missingPath, ...range, symbol: 'request.requestId' }],
    });
    expectPhoenixErrorCode(
      () => validatePhoenixEvidence(analysis, makeEvidence()),
      'phoenix_source_outside_package'
    );
  });

  it('accepts a corrected source citation using the seeded payment-key line range', () => {
    const range = paymentKeyRange();
    const analysis = makeAnalysis({
      evidenceReferences: [`source:${sourcePath}:${range.startLine}-${range.endLine}`],
    });

    expect(validatePhoenixEvidence(analysis, makeEvidence())).toEqual(analysis);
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
          execute: async () => ({
            analysis: validatePhoenixEvidence(analysis, makeEvidence()),
          }),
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
