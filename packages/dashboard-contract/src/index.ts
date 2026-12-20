import { z } from 'zod';
import { handoverSchema } from './handover.js';

export * from './handover.js';

const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const identifier = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/);

export const executionModeSchema = z.enum(['live', 'fixture_test', 'recorded_replay']);
export type ExecutionMode = z.infer<typeof executionModeSchema>;

export const sonarStatusSchema = z.enum([
  'pending',
  'passed',
  'failed',
  'unavailable',
  'stale',
  'unknown',
]);
export type SonarStatus = z.infer<typeof sonarStatusSchema>;

export const artifactSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
});
export type Artifact = z.infer<typeof artifactSchema>;

export const healthSchema = z.object({
  status: z.string(),
  localDemoEnabled: z.boolean(),
  runCreationEnabled: z.boolean().optional(),
});
export type Health = z.infer<typeof healthSchema>;

export const campaignVerificationSchema = z.object({
  campaignId: z.string(),
  ok: z.boolean(),
  findings: z.array(z.string()),
  notes: z.array(z.string()).default([]),
});
export const campaignExportSchema = z.object({
  campaign: z.record(z.string(), z.unknown()),
  config: z.record(z.string(), z.unknown()),
  workers: z.array(z.record(z.string(), z.unknown())),
  interruptions: z.array(z.record(z.string(), z.unknown())),
  recoveryReceipts: z.array(z.record(z.string(), z.unknown())),
  verification: campaignVerificationSchema,
});
export type CampaignExport = z.infer<typeof campaignExportSchema>;

export const campaignKillPreviewSchema = z.array(
  z.object({
    id: z.string(),
    role: z.string(),
    pid: z.number().int().positive(),
    runId: z.string(),
    phase: z.string(),
  })
);
export type CampaignKillPreview = z.infer<typeof campaignKillPreviewSchema>;

export const campaignCommandRequestSchema = z
  .strictObject({
    command: z.literal('kill_all_agents'),
    confirmCampaignId: z.string().min(1),
    expectedWorkerIds: z.array(z.string().min(1)),
  })
  .refine(({ expectedWorkerIds }) => new Set(expectedWorkerIds).size === expectedWorkerIds.length);
export type CampaignCommandRequest = z.infer<typeof campaignCommandRequestSchema>;

export const campaignCommandResponseSchema = z.object({
  id: z.string(),
  campaignId: z.string(),
  command: z.literal('kill_all_agents'),
  requestedAt: timestamp,
  requestedBy: z.string(),
  status: z.enum(['pending', 'applied', 'rejected']),
  appliedAt: timestamp.nullable(),
  resultJson: z.record(z.string(), z.unknown()).nullable(),
});
export type CampaignCommandResponse = z.infer<typeof campaignCommandResponseSchema>;

export const projectComponentSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
});
export type ProjectComponent = z.infer<typeof projectComponentSchema>;

export const projectEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
});
export type ProjectEdge = z.infer<typeof projectEdgeSchema>;

export const projectSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  components: z.array(projectComponentSchema),
  edges: z.array(projectEdgeSchema),
});
export type Project = z.infer<typeof projectSchema>;

export const runMetricsSchema = z.object({
  experimentsCompleted: z.number().nonnegative().nullable(),
  experimentsDeclared: z.number().nonnegative().nullable(),
  confirmedFailures: z.number().nonnegative().nullable(),
  experimentsWithViolations: count.nullable().optional(),
  invariantViolations: count.nullable().optional(),
  repairsReadyForReview: count.nullable().optional(),
  verifiedRepairs: z.number().nonnegative().nullable(),
  unresolvedDecisions: z.number().nonnegative().nullable(),
  boundariesReached: z.number().nonnegative().nullable(),
  boundariesDeclared: z.number().nonnegative().nullable(),
});
export type RunMetrics = z.infer<typeof runMetricsSchema>;

export const runAgentIdSchema = z.enum([
  'ATLAS',
  'CHAOS',
  'PHOENIX',
  'ARGUS',
  'LOKI',
  'SUPERVISOR',
]);
export type RunAgentId = z.infer<typeof runAgentIdSchema>;

export const runSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  mode: executionModeSchema,
  status: z.string(),
  startedAt: timestamp,
  elapsedMs: z.number().nonnegative().nullable(),
  revision: z.string(),
  checkpoint: z.string().nullable(),
  currentAgent: runAgentIdSchema.nullable(),
  metrics: runMetricsSchema,
  agents: z
    .array(
      z.object({
        id: runAgentIdSchema,
        status: z.string(),
        task: z.string().nullable(),
        completed: count.nullable(),
        action: z.string().nullable(),
        handoff: z.string().nullable(),
        waitingReason: z.string().nullable(),
        evidence: identifier.nullable(),
        observedAt: timestamp.optional(),
        heartbeatAt: timestamp.optional(),
        checkpoint: z.string().optional(),
        failed: count.optional(),
        recoveries: count.optional(),
      })
    )
    .max(6),
  integrations: z.object({
    omega: z.string(),
    tirion: z.string(),
    vortex: z.string(),
    sonar: sonarStatusSchema,
  }),
});
export type Run = z.infer<typeof runSchema>;

export const runEventSchema = z.object({
  id: z.string(),
  runId: z.string(),
  sequence: z.number().int().nonnegative(),
  kind: z.string(),
  timestamp,
  title: z.string(),
  agent: runAgentIdSchema.optional(),
  severity: z.string().optional(),
  traceId: identifier.optional(),
  checkpoint: z.string().optional(),
  detail: z.string().optional(),
  boundary: z.string().optional(),
  operationId: z.string().optional(),
  recoveryReceiptId: z.string().optional(),
  componentId: z.string().optional(),
  evidence: z.string().optional(),
  artifact: artifactSchema.optional(),
});
export type RunEvent = z.infer<typeof runEventSchema>;

export const experimentEvaluationSchema = z.object({
  invariant: z.string().min(1).max(300),
  invariantName: z.string().optional(),
  invariantDescription: z.string().optional(),
  outcome: z.enum([
    'passed',
    'violated',
    'pending',
    'inconclusive',
    'not_applicable',
    'unreachable',
  ]),
  evidence: z.string().optional(),
});
export type ExperimentEvaluation = z.infer<typeof experimentEvaluationSchema>;

export const experimentAttemptSchema = z.object({
  id: z.string(),
  status: z.string(),
  observed: z.string(),
});
export type ExperimentAttempt = z.infer<typeof experimentAttemptSchema>;

export const experimentSchema = z.object({
  id: z.string(),
  class: z.string(),
  boundary: z.string(),
  revision: z.string(),
  seed: z.string(),
  configuration: z.string(),
  expected: z.string(),
  observed: z.string(),
  attempts: z.array(experimentAttemptSchema),
  evaluations: z.array(experimentEvaluationSchema).max(100),
  incidentId: z.string().optional(),
  agentRunId: z.string().optional(),
  reproductionFrequency: z
    .object({ reproduced: count, attempted: count })
    .refine(({ reproduced, attempted }) => reproduced <= attempted)
    .optional(),
  snapshotDifferences: z.array(z.string()).optional(),
});
export type Experiment = z.infer<typeof experimentSchema>;

export const incidentSchema = z.object({
  id: z.string(),
  title: z.string(),
  severity: z.string(),
  severityReason: z.string(),
  fingerprint: z.string(),
  invariant: z.string(),
  invariantName: z.string().optional(),
  invariantDescription: z.string().optional(),
  experimentId: z.string().optional(),
  violationCount: count.optional(),
  reproduction: z.string(),
  originalRevision: z.string(),
  candidateRevision: z.string().nullable(),
  evidence: z.array(z.string()),
});
export type Incident = z.infer<typeof incidentSchema>;

export const paymentLedgerEntrySchema = z.object({
  id: z.string(),
  status: z.string(),
  amountMinor: z.number(),
});
export type PaymentLedgerEntry = z.infer<typeof paymentLedgerEntrySchema>;

export const businessStateSchema = z.object({
  paymentLedger: z.array(paymentLedgerEntrySchema).max(1000).nullable(),
  orderCount: count.nullable(),
  inventory: z.record(z.string(), count).nullable(),
  confirmationCount: count.nullable(),
  applicationState: z.string().nullable(),
});
export type BusinessState = z.infer<typeof businessStateSchema>;
export const replayFrameSchema = runEventSchema.extend({
  state: businessStateSchema.partial().optional(),
});
const replaySide = z.object({
  revision: z.string(),
  outcome: z.string(),
  frames: z.array(replayFrameSchema).max(5000),
  recoveryDurationMs: count.nullable().optional(),
});
export const replaySchema = z.object({
  incidentId: identifier,
  original: replaySide,
  candidate: replaySide.nullable(),
  configuration: z.string(),
  reason: z.string(),
});
export type Replay = z.infer<typeof replaySchema>;

export const repairLifecycleStateSchema = z.enum([
  'PROPOSED',
  'GENERATING',
  'ANALYZING',
  'REPLAYING',
  'REJECTED',
  'VERIFIED',
  'INCONCLUSIVE',
  'BLOCKED',
  'NEEDS_HUMAN_REVIEW',
]);

export const candidateSchema = z.object({
  id: z.string(),
  incidentId: z.string(),
  incidentRunId: z.string().optional(),
  revision: z.string(),
  title: z.string(),
  investigation: z.string(),
  verdict: z.enum(['verified', 'rejected', 'pending', 'unavailable', 'inconclusive']),
  reason: z.string(),
  sonar: sonarStatusSchema,
  verification: z.array(
    z.object({
      label: z.string(),
      mandatory: z.boolean(),
      status: z.string(),
    })
  ),
  evidence: z.string().optional(),
  regression: z.string().optional(),
  diff: z.string().optional(),
  reviewBundle: z.string().optional(),
  patch: z.string().optional(),
  vortex: z.string().optional(),
  lifecycleState: repairLifecycleStateSchema.optional(),
});
export type Candidate = z.infer<typeof candidateSchema>;

export const repairHistorySchema = z.object({
  runId: z.string(),
  workflows: z.array(
    z.object({
      taskId: z.string(),
      runId: z.string(),
      origin: z.enum(['live', 'fixture_test', 'recorded_replay', 'unknown']),
      candidates: z.array(
        z.object({
          candidateId: z.string(),
          origin: z.enum(['live', 'fixture_test', 'recorded_replay', 'unknown']),
          startedAt: timestamp.nullable(),
          lifecycleTransitions: z.array(
            z.object({
              from: repairLifecycleStateSchema.nullable(),
              to: repairLifecycleStateSchema,
              occurredAt: timestamp,
              reasonCodes: z.array(z.string()),
            })
          ),
          checks: z.array(z.object({ name: z.string(), status: z.string() })),
          blockingReasons: z.array(z.string()),
          phoenixCitationReview: z
            .object({
              droppedSourceReferences: z.array(z.object({ index: count, code: z.string() })),
              droppedFacts: z.array(z.object({ index: count, code: z.string() })),
            })
            .nullable(),
          tirionOperations: z.array(
            z.object({
              operationName: z.string(),
              status: z.string(),
              classification: z.string().nullable(),
              durationMs: count.nullable(),
            })
          ),
          evidenceReturnedToTirion: z.union([
            z.array(
              z.object({
                operationName: z.string(),
                name: z.string().max(64),
                digestSha256: z.string().regex(/^[a-f0-9]{64}$/i),
              })
            ),
            z.literal('none'),
          ]),
        })
      ),
    })
  ),
});
export type RepairHistory = z.infer<typeof repairHistorySchema>;

export const candidateQualitySchema = z.object({
  candidateId: z.string(),
  sonar: sonarStatusSchema,
  vortex: z.string().nullable(),
});

export const supervisorSchema = z.object({
  enabled: z.boolean(),
  status: z.string(),
  runId: z.string(),
  workerId: z.string().nullable(),
  lease: z
    .object({
      fencingToken: count.positive(),
      previousFencingToken: count.positive().nullable(),
      previousLeaseExpiresAt: timestamp.nullable(),
      previousOwnerId: z.string().nullable(),
      previousLeaseExpired: z.boolean().nullable(),
      acquiredAt: timestamp,
    })
    .optional(),
  operation: z.string().nullable(),
  checkpoint: z.string().nullable(),
  completedOperations: z.array(z.string()),
  artifactDigests: z.array(z.string()),
  workflowId: z.string().nullable(),
});
export type Supervisor = z.infer<typeof supervisorSchema>;

export const receiptSchema = z.object({
  id: z.string(),
  runId: z.string(),
  previousWorkerId: z.string().nullable(),
  newWorkerId: z.string().nullable(),
  previousFencingToken: count.positive().nullable().optional(),
  fencingToken: count.positive().nullable().optional(),
  previousOwnerExpiresAt: z.iso.datetime().nullable().optional(),
  skippedSteps: z.array(z.string()).optional(),
  reexecutedSteps: z.array(z.string()).optional(),
  workflowKind: z.enum(['agent_review', 'experiment_campaign', 'repair']).optional(),
  resumedAt: timestamp.optional(),
  completedAt: timestamp.nullable().optional(),
  outcome: z.enum(['completed', 'failed', 'cancelled']).nullable().optional(),
  checkpoint: z.string().nullable(),
  workflowId: z.string().nullable(),
  completedBefore: z.array(z.string()),
  reused: z.array(z.string()),
  newlyCompleted: z.array(z.string()),
  retried: z.array(z.string()),
  ambiguous: z.array(z.string()),
  interruptedAttempts: z.array(z.string()),
  reconciled: z.array(z.string()),
  remaining: z.array(z.string()),
  duplicateEffects: count.nullable(),
  durationMs: count.nullable(),
});
export type Receipt = z.infer<typeof receiptSchema>;

export const reportSchema = z.object({
  version: z.literal(1),
  handover: handoverSchema.optional(),
  repairCandidates: z.array(z.object({ runId: z.string(), candidate: candidateSchema })).optional(),
  runId: z.string(),
  generatedAt: timestamp,
  headline: z.string(),
  summary: z.string(),
  stats: z.object({
    applicationInterruptions: z.number().nonnegative().nullable(),
    workerInterruptions: z.number().nonnegative().nullable(),
    uniqueDefects: z.number().nonnegative().nullable(),
    repeatedFailures: z.number().nonnegative().nullable(),
    candidates: z.number().nonnegative().nullable(),
    acceptedForReview: z.number().nonnegative().nullable(),
  }),
  incident: incidentSchema.nullable(),
  priorityIncidentDetails: incidentSchema.optional(),
  verified: z.object({
    title: z.string(),
    evidence: z.array(z.string()),
  }),
  rejected: z.object({
    title: z.string(),
    evidence: z.array(z.string()),
  }),
  recoveryReceipts: z.array(receiptSchema),
  sonar: sonarStatusSchema,
  decisions: z.array(z.string()),
  evidence: z.array(z.string()),
  limitations: z.array(z.string()),
});
export type Report = z.infer<typeof reportSchema>;

export function listOf<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema).max(250),
    nextCursor: z.string().min(1).max(500).nullable(),
  });
}
export type ListOf<T> = {
  items: T[];
  nextCursor: string | null;
};

export const startRequestSchema = z.strictObject({
  idempotencyKey: identifier,
  projectId: identifier,
  mode: z.enum(['live', 'fixture_test']),
});
export const startRequest = startRequestSchema;
export type StartRequest = z.infer<typeof startRequestSchema>;

export const workerRequestSchema = z.strictObject({
  idempotencyKey: identifier,
  workerId: identifier,
});
export const workerRequest = workerRequestSchema;
export type WorkerRequest = z.infer<typeof workerRequestSchema>;

export const universeNameSchema = z.enum([
  'normal',
  'interrupted',
  'interrupted_retry',
  'repaired',
  'held_out',
]);
export type UniverseName = z.infer<typeof universeNameSchema>;

export const universeOutcomeStatusSchema = z.enum(['completed', 'interrupted', 'not_run']);
export const universeInvariantOutcomeSchema = z.enum([
  'passed',
  'violated',
  'inconclusive',
  'not_applicable',
]);

export const universeObservationSchema = z.strictObject({
  status: universeOutcomeStatusSchema,
  reason: z.string().nullable(),
  measurements: z.strictObject({
    successfulPayments: count.nullable(),
    committedOrders: count.nullable(),
    inventoryChange: z.number().int().nullable(),
    committedUnits: count.nullable(),
    confirmations: count.nullable(),
  }),
  persistedRequestStates: z.array(
    z.strictObject({
      intentId: z.string().min(1),
      status: z.string().min(1),
    })
  ),
  invariantResults: z.record(z.string(), universeInvariantOutcomeSchema),
  businessEquivalent: z.boolean().nullable(),
});
export type UniverseObservation = z.infer<typeof universeObservationSchema>;

export const universeComparisonRowSchema = z.strictObject({
  universe: universeNameSchema,
  boundaryId: z.string().nullable(),
  status: z.enum(['completed', 'interrupted', 'not_run']),
  reason: z.string().nullable(),
  expected: universeObservationSchema,
  observed: universeObservationSchema,
  businessEquivalent: z.boolean().nullable(),
});
export type UniverseComparisonRow = z.infer<typeof universeComparisonRowSchema>;

export const universeComparisonSchema = z.strictObject({
  schemaVersion: z.literal(1),
  runId: z.string().min(1),
  sourceRunId: z.string().min(1),
  sourceRevision: z.string().min(1),
  generatedAt: timestamp,
  seed: count,
  variant: z.enum(['reference', 'seeded_teaching']),
  boundaryId: z.string().min(1),
  rows: z.array(universeComparisonRowSchema).min(1),
});
export type UniverseComparison = z.infer<typeof universeComparisonSchema>;

const universeBoundaryOutcomeSchema = z.strictObject({
  boundaryId: z.string().nullable(),
  outcome: universeObservationSchema,
});

export const universeReplayBundleSchema = z.strictObject({
  schemaVersion: z.literal(1),
  mode: z.literal('fixture_test'),
  universe: universeNameSchema,
  sourceRunId: z.string().min(1),
  sourceRevision: z.string().min(1),
  seed: count,
  fixtureRevision: z.string().regex(/^[a-f0-9]{64}$/),
  variant: z.enum(['reference', 'seeded_teaching']),
  expectedVariant: z.literal('reference'),
  initialState: z.record(z.string(), z.unknown()),
  events: z.array(z.record(z.string(), z.unknown())),
  interruptionSchedule: z.array(
    z.strictObject({
      boundaryId: z.string().min(1),
      requestIndex: count,
    })
  ),
  expectedOutcome: z.array(universeBoundaryOutcomeSchema).min(1),
  observedOutcome: z.array(universeBoundaryOutcomeSchema).min(1),
  verificationDecisions: z.array(z.record(z.string(), z.unknown())),
  repairId: z
    .strictObject({
      runId: z.string().min(1),
      candidateId: z.string().min(1),
    })
    .nullable(),
});
export type UniverseReplayBundle = z.infer<typeof universeReplayBundleSchema>;

export const universeBundleReferenceSchema = z.strictObject({
  universe: universeNameSchema,
  artifactId: z.string().min(1),
  logicalReference: z.string().min(1),
  digestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  name: z.string().min(1),
});
export type UniverseBundleReference = z.infer<typeof universeBundleReferenceSchema>;

export const universeComparisonResponseSchema = z.strictObject({
  comparison: universeComparisonSchema,
  bundles: z.array(universeBundleReferenceSchema),
});
export type UniverseComparisonResponse = z.infer<typeof universeComparisonResponseSchema>;
