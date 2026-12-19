import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import {
  CHECKOUT_CONTRACT,
  buildCheckoutCampaignReport,
  checkoutCampaignPlanFromJson,
  checkoutFixtureRevision,
  createCheckoutExperimentPlan,
  replayExperimentWithExecution,
  replayRecordedExperiment,
  type RunCheckoutCampaignOptions,
} from '@afterlife/experiments';
import { runAfterlifeWorker } from '@afterlife/worker';
import { afterEach, describe, expect, it } from 'vitest';

const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

describe('checkout experiment workflow integration', () => {
  const tempDirectories: string[] = [];
  const stores: AfterlifeStore[] = [];

  afterEach(() => {
    for (const store of stores.splice(0)) store.close();
    for (const path of tempDirectories.splice(0)) rmSync(path, { recursive: true, force: true });
  });

  function createCampaign(variant: 'reference' | 'seeded_teaching') {
    const root = mkdtempSync(join(tmpdir(), 'afterlife-checkout-experiment-'));
    tempDirectories.push(root);
    const dbPath = join(root, 'afterlife.sqlite');
    const artifactsRoot = join(root, 'artifacts');
    const store = new AfterlifeStore(dbPath);
    stores.push(store);
    const projectId = randomUUID();
    const runId = randomUUID();
    const now = new Date().toISOString();
    const plan = createCheckoutExperimentPlan({
      runId,
      variant,
      fixtureRevision: checkoutFixtureRevision(),
      contract: CHECKOUT_CONTRACT,
    });
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: runId,
      name: `checkout-${variant}`,
      sourceRevision: validSha,
      configurationHash: validSha,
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
      sourceRevision: validSha,
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {
        workspaceRoot: resolve(root),
        workflowType: 'checkout-experiment',
        experimentPlan: plan,
      },
    });
    return { root, dbPath, artifactsRoot, runId, store, plan };
  }

  function optionsFor(
    campaign: ReturnType<typeof createCampaign>,
    preferredCaseIds: readonly string[] = []
  ): RunCheckoutCampaignOptions {
    const run = campaign.store.getRun(campaign.runId);
    const persisted = campaign.store.getExperimentCampaignForRun(campaign.runId);
    if (run === null || persisted === null) throw new Error('Campaign records are missing.');
    const plan = checkoutCampaignPlanFromJson(persisted.planJson);
    return {
      store: campaign.store,
      artifactStore: new RunArtifactStore(campaign.store, campaign.artifactsRoot),
      plan,
      sourceRevision: run.sourceRevision,
      configurationHash: run.configurationHash,
      runAttemptNumber: run.attemptNumber,
      ownerId: 'integration-report',
      workspaceRoot: join(campaign.root, 'checkout-experiments'),
      preferredCaseIds,
    };
  }

  it('runs measured reference and seeded-teaching campaigns through the real Omega worker', async () => {
    const reference = createCampaign('reference');
    const referenceRun = await runAfterlifeWorker({
      store: reference.store,
      runId: reference.runId,
      artifactsRoot: reference.artifactsRoot,
      model: 'google/gemini-3.5-flash-lite',
    });
    const referenceReport = buildCheckoutCampaignReport(optionsFor(reference));
    expect(referenceRun.status).toBe('completed');
    expect(referenceReport.status).toBe('completed');
    expect(referenceReport.totals.experiments).toBe(15);
    expect(referenceReport.totals.attempts).toBe(30);
    expect(referenceReport.totals.completedExperiments).toBe(15);
    expect(referenceReport.matrix.experiments.passedCases).toBe(15);
    expect(referenceReport.matrix.experiments.inconclusiveCases).toBe(0);
    expect(referenceReport.totals.violatedExperiments).toBe(0);
    expect(referenceReport.totals.distinctFailureGroups).toBe(0);
    const referenceExperimentId = referenceReport.cases[0]?.experimentId;
    if (referenceExperimentId === undefined) {
      throw new Error('No planned case is available for replay.');
    }
    const referenceArtifacts = new RunArtifactStore(reference.store, reference.artifactsRoot);
    const recorded = replayRecordedExperiment(
      reference.store,
      referenceArtifacts,
      referenceExperimentId
    );
    expect(recorded.mode).toBe('recorded_replay');
    expect(recorded.attempts[0]?.evidence.length).toBeGreaterThan(0);
    const originalAttempts = reference.store.listExperimentCaseAttempts(referenceExperimentId);
    const replay = await replayExperimentWithExecution({
      ...optionsFor(reference),
      ownerId: 'integration-replay',
      experimentId: referenceExperimentId,
    });
    expect(replay.attemptId).not.toBe(originalAttempts[0]?.attemptId);
    expect(reference.store.listExperimentCaseAttempts(referenceExperimentId)).toHaveLength(
      originalAttempts.length + 1
    );

    const teaching = createCampaign('seeded_teaching');
    const teachingRun = await runAfterlifeWorker({
      store: teaching.store,
      runId: teaching.runId,
      artifactsRoot: teaching.artifactsRoot,
      model: 'google/gemini-3.5-flash-lite',
    });
    const teachingReport = buildCheckoutCampaignReport(optionsFor(teaching));
    const infrastructureFailures = teachingReport.cases.flatMap((experimentCase) =>
      teaching.store
        .listExperimentCaseAttempts(experimentCase.experimentId)
        .filter((attempt) => attempt.status === 'infrastructure_error')
        .map((attempt) => ({
          experimentId: experimentCase.experimentId,
          caseDigest: experimentCase.caseDigest,
          caseClass: experimentCase.caseClass,
          errorCode: attempt.resultJson?.errorCode,
          errorMessage: attempt.resultJson?.errorMessage,
        }))
    );
    expect(
      teachingRun.status,
      JSON.stringify(
        {
          teachingRun,
          campaignStatus: teachingReport.status,
          totals: teachingReport.totals,
          infrastructureFailures,
        },
        null,
        2
      )
    ).toBe('completed');
    expect(teachingReport.status).toBe('completed');
    expect(teachingReport.totals.experiments).toBe(15);
    expect(teachingReport.totals.attempts).toBe(30);
    expect(teachingReport.totals.completedExperiments).toBe(15);
    expect(teachingReport.matrix.experiments.inconclusiveCases).toBe(0);
    expect(teachingReport.totals.violatedExperiments).toBeGreaterThan(0);
    expect(teachingReport.totals.distinctFailureGroups).toBeGreaterThan(0);
  }, 120_000);
});
