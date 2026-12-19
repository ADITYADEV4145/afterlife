import type { AfterlifeStore, RunArtifactStore } from '@afterlife/storage';
import type { ExperimentCaseAttemptRecord, ExperimentCaseEventRecord } from '@afterlife/storage';
import type { PlannedCheckoutCase } from './planner.js';
import {
  checkoutCampaignPlanFromJson,
  executeExperimentReplayAttempt,
  type CheckoutCampaignReport,
  type RunCheckoutCampaignOptions,
} from './runner.js';
import { checkoutFixtureRevision } from './fixture-manifest.js';

export interface RecordedExperimentReplay {
  readonly schemaVersion: 1;
  readonly mode: 'recorded_replay';
  readonly experimentId: string;
  readonly campaignId: string;
  readonly plan: PlannedCheckoutCase;
  readonly attempts: readonly {
    readonly attempt: ExperimentCaseAttemptRecord;
    readonly events: readonly ExperimentCaseEventRecord[];
    readonly evidence: readonly {
      readonly artifactId: string;
      readonly logicalReference: string;
      readonly digestSha256: string;
      readonly content: unknown;
    }[];
  }[];
}

function experimentContext(store: AfterlifeStore, experimentId: string) {
  const experimentCase = store.getExperimentCase(experimentId);
  if (experimentCase === null) {
    throw new Error(`Experiment case was not found: ${experimentId}`);
  }
  const campaign = store.getExperimentCampaign(experimentCase.campaignId);
  if (campaign === null) {
    throw new Error('Experiment campaign was not found for the requested case.');
  }
  const plan = checkoutCampaignPlanFromJson(campaign.planJson);
  const plannedCase = plan.cases.find((entry) => entry.experimentId === experimentId);
  if (plannedCase === undefined || plannedCase.caseDigest !== experimentCase.caseDigest) {
    throw new Error('Persisted experiment case does not match its original campaign plan.');
  }
  return { experimentCase, campaign, plan, plannedCase };
}

export function replayRecordedExperiment(
  store: AfterlifeStore,
  artifactStore: RunArtifactStore,
  experimentId: string
): RecordedExperimentReplay {
  const { experimentCase, campaign, plannedCase } = experimentContext(store, experimentId);
  const attempts = store.listExperimentCaseAttempts(experimentId);
  return {
    schemaVersion: 1,
    mode: 'recorded_replay',
    experimentId,
    campaignId: campaign.id,
    plan: plannedCase,
    attempts: attempts.map((attempt) => {
      const events = store.listExperimentCaseEvents(attempt.attemptId);
      const evidence = events.flatMap((event) => {
        if (event.eventType !== 'snapshot_captured') return [];
        const artifactId = event.payload.artifactId;
        if (typeof artifactId !== 'string') return [];
        const artifact = store
          .listArtifacts(experimentCase.runId)
          .find((entry) => entry.id === artifactId);
        if (artifact === undefined) {
          throw new Error(`Recorded snapshot artifact is missing: ${artifactId}`);
        }
        return [
          {
            artifactId,
            logicalReference: artifact.logicalReference,
            digestSha256: artifact.digestSha256,
            content: JSON.parse(
              artifactStore.read(experimentCase.runId, artifactId).toString('utf8')
            ) as unknown,
          },
        ];
      });
      if (attempt.artifactId !== null) {
        const artifact = store
          .listArtifacts(experimentCase.runId)
          .find((entry) => entry.id === attempt.artifactId);
        if (artifact === undefined) {
          throw new Error(`Experiment evidence artifact is missing: ${attempt.artifactId}`);
        }
        evidence.push({
          artifactId: artifact.id,
          logicalReference: artifact.logicalReference,
          digestSha256: artifact.digestSha256,
          content: JSON.parse(
            artifactStore.read(experimentCase.runId, artifact.id).toString('utf8')
          ) as unknown,
        });
      }
      return { attempt, events, evidence };
    }),
  };
}

export async function replayExperimentWithExecution(
  input: RunCheckoutCampaignOptions & { readonly experimentId: string }
): Promise<{
  readonly mode: 'experimental_replay';
  readonly attemptId: string;
  readonly report: CheckoutCampaignReport;
}> {
  const { campaign, plan } = experimentContext(input.store, input.experimentId);
  if (
    input.plan.planDigest !== plan.planDigest ||
    input.plan.fixtureRevision !== campaign.fixtureRevision ||
    input.plan.contractVersion !== campaign.contractVersion
  ) {
    throw new Error('Experimental replay must use the persisted campaign configuration.');
  }
  if (checkoutFixtureRevision() !== campaign.fixtureRevision) {
    throw new Error(
      'Experimental replay is unavailable because the registered fixture revision changed.'
    );
  }
  const replay = await executeExperimentReplayAttempt({ ...input, plan }, input.experimentId);
  return {
    mode: 'experimental_replay',
    attemptId: replay.attemptId,
    report: replay.report,
  };
}
