import type { RecoveryReceipt, Run } from '@afterlife/domain';
import type {
  AfterlifeStore,
  ExperimentFailureGroupRecord,
  RunArtifactStore,
} from '@afterlife/storage';
import { describe, expect, it, vi } from 'vitest';
import { DashboardData } from '../../apps/api/src/projections.js';
import { sample } from '../../apps/web/src/sample.js';

const start = '2026-12-19T02:00:00Z';
const end = '2026-12-19T02:10:00Z';
const campaignRun = {
  id: 'campaign-run',
  projectId: 'fixture',
  executionMode: 'fixture_test',
  sourceRevision: 'fixture-revision',
  createdAt: start,
  status: 'completed',
  metadata: {},
} as Run;
const repairRun: Run = {
  ...campaignRun,
  id: 'repair-run',
  metadata: { sourceExperimentRunId: campaignRun.id },
};
const receipt: RecoveryReceipt = {
  id: 'repair-recovery',
  runId: repairRun.id,
  workflowKind: 'repair',
  previousOwnerId: null,
  previousFencingToken: null,
  previousLeaseExpiresAt: null,
  newOwnerId: 'fixture-worker',
  newFencingToken: 1,
  resumedFromCheckpointId: null,
  completedStepsSkipped: [],
  stepsExecutedAfterResume: [],
  resumedAt: '2026-12-19T02:08:00Z',
  completedAt: '2026-12-19T02:08:02Z',
  outcome: 'completed',
};
const group = (fingerprint: string, firstObservedAt: string): ExperimentFailureGroupRecord => ({
  fingerprint,
  campaignId: 'campaign',
  failureKind: 'application',
  invariantId: fingerprint,
  firstObservedAt,
  mostRecentlyObservedAt: firstObservedAt,
  attemptCount: 1,
  violationCount: 1,
  reproductionRate: 1,
  classification: 'reproducible',
  evidenceQuality: 'complete',
  sourceRevision: campaignRun.sourceRevision,
  payload: { reproductionConfiguration: { scenario: `Replay ${fingerprint}` } },
});

function fixture() {
  const store = {
    getRun: (id: string) => [campaignRun, repairRun].find((run) => run.id === id),
    getExperimentCampaignForRun: (id: string) =>
      id === campaignRun.id
        ? {
            id: 'campaign',
            status: 'completed',
            createdAt: start,
            updatedAt: end,
            variant: 'seeded_teaching',
          }
        : null,
    listExperimentFailureGroups: () => [
      group('already-verified', '2026-12-19T02:01:00Z'),
      group('later-unresolved', '2026-12-19T02:05:00Z'),
      group('first-unresolved', '2026-12-19T02:03:00Z'),
    ],
    listRuns: () => [campaignRun, repairRun],
    listRepairWorkflows: (id: string) =>
      id === repairRun.id
        ? [
            {
              taskId: 'repair-task',
              runId: repairRun.id,
              createdAt: start,
              updatedAt: end,
              failureFingerprint: 'already-verified',
              payload: {
                finalResult: {
                  candidates: [
                    {
                      candidateId: 'verified-candidate',
                      verdict: { fullyVerified: true, candidateStatus: 'ready_for_review' },
                    },
                  ],
                },
              },
            },
          ]
        : [],
    listRepairCandidates: () => [],
    listRepairWorkflowEvents: () => [],
    listExperimentCases: () => [],
    listRecoveryReceipts: (id: string) => (id === repairRun.id ? [receipt] : []),
    listExternalOperations: () => [],
    listArtifacts: () => [],
    getProject: () => null,
  };
  const data = new DashboardData(store as unknown as AfterlifeStore, {} as RunArtifactStore);
  vi.spyOn(data, 'run').mockReturnValue(sample.run);
  return data;
}

describe('dashboard handover projection', () => {
  it('includes a repair-only recovery in the campaign report with run-scoped references', () => {
    const report = fixture().report(campaignRun);
    const source = { kind: 'receipt', id: receipt.id, runId: repairRun.id };
    expect(report?.recoveryReceipts).toMatchObject([{ id: receipt.id, durationMs: 2000 }]);
    expect(report?.handover?.measurements.successfulRecoveries).toEqual({
      confidence: 'MEASURED',
      value: 1,
      sources: [source],
    });
    expect(
      report?.handover?.timeline.filter((event) => event.source.kind === 'receipt')
    ).toMatchObject([{ source }, { source }]);
  });
  it('includes each linked verdict with the run that owns its review evidence', () => {
    const data = fixture();
    expect(data.candidates(campaignRun)).toEqual([]);
    expect(data.report(campaignRun)?.repairCandidates).toEqual([
      {
        runId: repairRun.id,
        candidate: expect.objectContaining({ id: 'verified-candidate', verdict: 'verified' }),
      },
    ]);
    expect(data.report(repairRun)?.repairCandidates).toEqual(
      data.report(campaignRun)?.repairCandidates
    );
  });
  it('targets the first unresolved incident from either run, not the first recorded incident', () => {
    const data = fixture();
    const expected = { kind: 'incident', id: 'first-unresolved', runId: campaignRun.id };
    expect(data.report(campaignRun)?.incident?.id).toBe('already-verified');
    expect(data.report(repairRun)?.incident).toBeNull();
    expect(data.report(campaignRun)?.handover?.priorityIncident).toEqual(expected);
    expect(data.report(repairRun)?.handover?.priorityIncident).toEqual(expected);
    const details = { id: expected.id, reproduction: 'Replay first-unresolved' };
    expect(data.report(campaignRun)?.priorityIncidentDetails).toMatchObject(details);
    expect(data.report(repairRun)?.priorityIncidentDetails).toMatchObject(details);
  });
});
