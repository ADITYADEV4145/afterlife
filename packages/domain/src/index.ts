import { delimiter, dirname, isAbsolute, resolve } from 'node:path';
import { z } from 'zod';

const SYSTEM_EXECUTABLE_DIRECTORIES = [
  '/usr/local/sbin',
  '/usr/local/bin',
  '/usr/sbin',
  '/usr/bin',
  '/sbin',
  '/bin',
] as const;

export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function trustedChildPath(extraBinaries: readonly string[] = []): string {
  const directories = new Set<string>([dirname(process.execPath)]);

  for (const binary of extraBinaries) {
    if (isAbsolute(binary)) {
      directories.add(dirname(resolve(binary)));
    }
  }

  for (const directory of SYSTEM_EXECUTABLE_DIRECTORIES) {
    directories.add(directory);
  }

  return [...directories].join(delimiter);
}
// Enums & Literals
export const executionModeSchema = z.enum(['live', 'fixture_test', 'recorded_replay']);
export type ExecutionMode = z.infer<typeof executionModeSchema>;

export const runStatusSchema = z.enum([
  'created',
  'queued',
  'running',
  'recovering',
  'blocked',
  'completed',
  'failed',
  'cancelled',
]);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const externalOperationStatusSchema = z.enum([
  'planned',
  'started',
  'completed',
  'failed',
  'interrupted',
  'unknown',
  'reconciled',
  'skipped_with_reason',
]);
export type ExternalOperationStatus = z.infer<typeof externalOperationStatusSchema>;

export const verificationStatusSchema = z.enum(['passed', 'failed', 'inconclusive', 'unavailable']);
export type VerificationStatus = z.infer<typeof verificationStatusSchema>;

// SHA-256 Digest refinement: exactly 64 hexadecimal characters
const sha256DigestSchema = z
  .string()
  .regex(/^[a-fA-F0-9]{64}$/, 'Must be a 64-character hex SHA-256 digest');

// Base persisted record schema helper
const baseRecordSchema = z.strictObject({
  id: z.string().min(1),
  schemaVersion: z.literal(1),
  createdAt: z.string().datetime(), // ISO UTC timestamp
  updatedAt: z.string().datetime().optional(),
  correlationId: z.string().min(1),
});

// 1. Project (removed executionMode and attemptNumber)
export const projectSchema = baseRecordSchema.extend({
  name: z.string().min(1),
  description: z.string().optional(),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  evidenceReferences: z.array(z.string()).default([]),
});
export type Project = z.infer<typeof projectSchema>;

// 2. Run
export const runSchema = baseRecordSchema.extend({
  projectId: z.string().min(1),
  status: runStatusSchema,
  executionMode: executionModeSchema,
  sequenceNumber: z.number().int().nonnegative(),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  attemptNumber: z.number().int().positive(),
  evidenceReferences: z.array(z.string()).default([]),
  metadata: z.record(z.string(), z.unknown()).default({}),
});
export type Run = z.infer<typeof runSchema>;

// 3. WorkflowCheckpoint
export const workflowCheckpointSchema = baseRecordSchema.extend({
  runId: z.string().min(1),
  sequenceNumber: z.number().int().nonnegative(),
  nodeId: z.string().min(1),
  stateData: z.record(z.string(), z.unknown()),
  completedNodes: z.array(z.string()),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
  evidenceReferences: z.array(z.string()).default([]),
});
export type WorkflowCheckpoint = z.infer<typeof workflowCheckpointSchema>;

export const recoveryWorkflowKindSchema = z.enum(['agent_review', 'experiment_campaign', 'repair']);
export type RecoveryWorkflowKind = z.infer<typeof recoveryWorkflowKindSchema>;

export const recoveryReceiptOutcomeSchema = z.enum(['completed', 'failed', 'cancelled']);
export type RecoveryReceiptOutcome = z.infer<typeof recoveryReceiptOutcomeSchema>;

export const recoveryReceiptSchema = z
  .strictObject({
    id: z.string().min(1),
    runId: z.string().min(1),
    workflowKind: recoveryWorkflowKindSchema,
    previousOwnerId: z.string().min(1).nullable(),
    previousFencingToken: z.number().int().positive().nullable(),
    previousLeaseExpiresAt: z.string().datetime().nullable(),
    newOwnerId: z.string().min(1),
    newFencingToken: z.number().int().positive(),
    resumedFromCheckpointId: z.string().min(1).nullable(),
    completedStepsSkipped: z.array(z.string().min(1)),
    stepsExecutedAfterResume: z.array(z.string().min(1)),
    resumedAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    outcome: recoveryReceiptOutcomeSchema.nullable(),
  })
  .superRefine((receipt, context) => {
    const priorLeaseFields = [
      receipt.previousOwnerId,
      receipt.previousFencingToken,
      receipt.previousLeaseExpiresAt,
    ];
    if (priorLeaseFields.some((field) => field === null) && priorLeaseFields.some(Boolean)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Previous lease fields must be populated together.',
        path: ['previousFencingToken'],
      });
    }
    if (
      receipt.previousFencingToken !== null &&
      receipt.newFencingToken !== receipt.previousFencingToken + 1
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A replacement lease must increment its fencing token by one.',
        path: ['newFencingToken'],
      });
    }
    if ((receipt.completedAt === null) !== (receipt.outcome === null)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Receipt completion time and outcome must be set together.',
        path: ['outcome'],
      });
    }
  });
export type RecoveryReceipt = z.infer<typeof recoveryReceiptSchema>;

// 4. AgentIdentity
export const agentIdentitySchema = baseRecordSchema.extend({
  name: z.string().min(1),
  role: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  capabilities: z.array(z.string()),
});
export type AgentIdentity = z.infer<typeof agentIdentitySchema>;

// 5. AgentInvocation
export const agentInvocationStatusSchema = z.enum([
  'initiated',
  'completed',
  'failed',
  'timed_out',
]);
export type AgentInvocationStatus = z.infer<typeof agentInvocationStatusSchema>;

export const agentInvocationOutcomeSchema = z.discriminatedUnion('outcome', [
  z.strictObject({
    outcome: z.literal('initiated'),
    tokenUsage: z
      .strictObject({
        promptTokens: z.number().int().nonnegative(),
        completionTokens: z.number().int().nonnegative(),
        totalTokens: z.number().int().nonnegative(),
      })
      .optional(),
  }),
  z.strictObject({
    outcome: z.literal('completed'),
    outputDigest: sha256DigestSchema.optional(),
    tokenUsage: z
      .strictObject({
        promptTokens: z.number().int().nonnegative(),
        completionTokens: z.number().int().nonnegative(),
        totalTokens: z.number().int().nonnegative(),
      })
      .optional(),
  }),
  z.strictObject({
    outcome: z.literal('failed'),
    errorCode: z.string().min(1).max(80),
    message: z.string().min(1).max(300),
    tokenUsage: z
      .strictObject({
        promptTokens: z.number().int().nonnegative(),
        completionTokens: z.number().int().nonnegative(),
        totalTokens: z.number().int().nonnegative(),
      })
      .optional(),
  }),
  z.strictObject({
    outcome: z.literal('timed_out'),
    reason: z.string().min(1).max(300),
    tokenUsage: z
      .strictObject({
        promptTokens: z.number().int().nonnegative(),
        completionTokens: z.number().int().nonnegative(),
        totalTokens: z.number().int().nonnegative(),
      })
      .optional(),
  }),
]);
export type AgentInvocationOutcome = z.infer<typeof agentInvocationOutcomeSchema>;

export const agentInvocationSchema = baseRecordSchema
  .extend({
    runId: z.string().min(1),
    agentId: z.string().min(1),
    status: agentInvocationStatusSchema,
    model: z.string().min(1),
    executionMode: executionModeSchema,
    attemptNumber: z.number().int().positive(),
    sourceRevision: z.string().min(1),
    configurationHash: sha256DigestSchema,
    inputDigest: sha256DigestSchema,
    outputDigest: sha256DigestSchema.optional(),
    tokenUsage: z
      .strictObject({
        promptTokens: z.number().int().nonnegative(),
        completionTokens: z.number().int().nonnegative(),
        totalTokens: z.number().int().nonnegative(),
      })
      .optional(),
    outcome: agentInvocationOutcomeSchema,
    evidenceReferences: z.array(z.string()).default([]),
    prompt: z.never().optional(),
    response: z.never().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.status !== data.outcome.outcome) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `status (${data.status}) must exactly match outcome.outcome (${data.outcome.outcome})`,
        path: ['status'],
      });
    }
  });
export type AgentInvocation = z.infer<typeof agentInvocationSchema>;

// 6. AgentHandoff
export const agentHandoffSchema = baseRecordSchema.extend({
  runId: z.string().min(1),
  fromAgentId: z.string().min(1),
  toAgentId: z.string().min(1),
  contextDigest: sha256DigestSchema,
  contextReferences: z.array(z.string()).default([]),
  parentInvocationId: z.string().min(1).optional(),
  reason: z.string().min(1).max(300),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
  evidenceReferences: z.array(z.string()).default([]),
});
export type AgentHandoff = z.infer<typeof agentHandoffSchema>;

// 7. ExperimentPlan
export const experimentPlanSchema = baseRecordSchema.extend({
  projectId: z.string().min(1),
  name: z.string().min(1),
  hypothesis: z.string().min(1),
  targetSubsystem: z.string().min(1),
  injectionParameters: z.record(z.string(), z.unknown()),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
  evidenceReferences: z.array(z.string()).default([]),
});
export type ExperimentPlan = z.infer<typeof experimentPlanSchema>;

// 8. Experiment
export const experimentStatusSchema = z.enum(['planned', 'running', 'completed', 'aborted']);
export type ExperimentStatus = z.infer<typeof experimentStatusSchema>;

export const experimentSchema = baseRecordSchema.extend({
  planId: z.string().min(1),
  runId: z.string().min(1),
  status: experimentStatusSchema,
  statusDetails: z.string().optional(),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
  evidenceReferences: z.array(z.string()).default([]),
});
export type Experiment = z.infer<typeof experimentSchema>;

// 9. ExperimentAttempt
export const experimentAttemptOutcomeSchema = z.discriminatedUnion('outcome', [
  z.strictObject({
    outcome: z.literal('success'),
  }),
  z.strictObject({
    outcome: z.literal('failure'),
    errorCode: z.string().min(1),
    message: z.string().min(1),
  }),
  z.strictObject({
    outcome: z.literal('interrupted'),
    reason: z.string().min(1),
  }),
]);
export type ExperimentAttemptOutcome = z.infer<typeof experimentAttemptOutcomeSchema>;

export const experimentAttemptSchema = baseRecordSchema.extend({
  experimentId: z.string().min(1),
  attemptNumber: z.number().int().positive(),
  outcomeResult: experimentAttemptOutcomeSchema,
  durationMs: z.number().int().nonnegative(),
  executionMode: executionModeSchema,
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  evidenceReferences: z.array(z.string()).default([]),
});
export type ExperimentAttempt = z.infer<typeof experimentAttemptSchema>;

// 10. Observation
export const observationSchema = baseRecordSchema.extend({
  runId: z.string().min(1),
  source: z.string().min(1),
  metricName: z.string().min(1),
  value: z.number(),
  dimensions: z.record(z.string(), z.string()).default({}),
  capturedAt: z.string().datetime(),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
  evidenceReferences: z.array(z.string()).default([]),
});
export type Observation = z.infer<typeof observationSchema>;

// 11. Invariant
export const invariantSchema = baseRecordSchema.extend({
  projectId: z.string().min(1),
  name: z.string().min(1),
  expression: z.string().min(1),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
});
export type Invariant = z.infer<typeof invariantSchema>;

// 12. InvariantEvaluation
export const invariantEvaluationOutcomeSchema = z.discriminatedUnion('outcome', [
  z.strictObject({
    outcome: z.literal('satisfied'),
    evidenceReferences: z.array(z.string()),
  }),
  z.strictObject({
    outcome: z.literal('violated'),
    evidenceReferences: z.array(z.string()),
    violationDetails: z.string().min(1),
  }),
  z.strictObject({
    outcome: z.literal('indeterminate'),
    reason: z.string().min(1),
  }),
]);
export type InvariantEvaluationOutcome = z.infer<typeof invariantEvaluationOutcomeSchema>;

export const invariantEvaluationSchema = baseRecordSchema.extend({
  runId: z.string().min(1),
  invariantId: z.string().min(1),
  evaluationOutcome: invariantEvaluationOutcomeSchema,
  sequenceNumber: z.number().int().nonnegative(),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
});
export type InvariantEvaluation = z.infer<typeof invariantEvaluationSchema>;

// 13. Failure
export const failureSchema = baseRecordSchema.extend({
  runId: z.string().min(1),
  component: z.string().min(1),
  errorType: z.string().min(1),
  message: z.string().min(1),
  stackTrace: z.string().optional(),
  structuredDetails: z.record(z.string(), z.unknown()),
  evidenceReferences: z.array(z.string()),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
});
export type Failure = z.infer<typeof failureSchema>;

// 14. RepairCandidate
export const repairCandidateStatusSchema = z.enum([
  'proposed',
  'approved',
  'rejected',
  'applied',
  'verified',
]);
export type RepairCandidateStatus = z.infer<typeof repairCandidateStatusSchema>;

export const repairCandidateSchema = baseRecordSchema.extend({
  failureId: z.string().min(1),
  runId: z.string().min(1),
  status: repairCandidateStatusSchema,
  patchContent: z.string(),
  rationale: z.string().min(1),
  confidenceScore: z.number().min(0).max(1),
  agentId: z.string().min(1),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
});
export type RepairCandidate = z.infer<typeof repairCandidateSchema>;

// 15. QualityAnalysis
export const qualityStatusSchema = z.enum([
  'pending',
  'passed',
  'failed',
  'unavailable',
  'stale',
  'unknown',
]);
export type QualityStatus = z.infer<typeof qualityStatusSchema>;

export const notificationDeliveryStatusSchema = z.enum(['sending', 'sent', 'failed']);
export type NotificationDeliveryStatus = z.infer<typeof notificationDeliveryStatusSchema>;

export const notificationDeliverySchema = z
  .strictObject({
    runId: z.string().min(1),
    channelId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    reportDigest: sha256DigestSchema,
    status: notificationDeliveryStatusSchema,
    recipientMasked: z.string().min(1).max(4096),
    payloadSha256: sha256DigestSchema,
    createdAt: z.string().min(1),
    updatedAt: z.string().min(1),
    sentAt: z.string().min(1).optional(),
    errorCode: z
      .string()
      .regex(/^[a-z0-9_]{1,80}$/)
      .optional(),
  })
  .superRefine((delivery, context) => {
    if (delivery.status === 'sent' && delivery.sentAt === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sentAt'],
        message: 'Sent notification deliveries require sentAt.',
      });
    }
    if (delivery.status === 'failed' && delivery.errorCode === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['errorCode'],
        message: 'Failed notification deliveries require a safe errorCode.',
      });
    }
    if (delivery.status !== 'sent' && delivery.sentAt !== undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sentAt'],
        message: 'Only sent notification deliveries may contain sentAt.',
      });
    }
    if (delivery.status !== 'failed' && delivery.errorCode !== undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['errorCode'],
        message: 'Only failed notification deliveries may contain errorCode.',
      });
    }
  });
export type NotificationDelivery = z.infer<typeof notificationDeliverySchema>;

export const qualityAnalysisSchema = baseRecordSchema.extend({
  projectId: z.string().min(1),
  runId: z.string().min(1),
  sonarProjectKey: z.string().min(1),
  applicationStatus: qualityStatusSchema,
  sonarGateValue: z.string().optional(),
  metrics: z.record(z.string(), z.number()),
  issuesCount: z.number().int().nonnegative(),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
});
export type QualityAnalysis = z.infer<typeof qualityAnalysisSchema>;

// 16. VerificationResult
export const verificationResultOutcomeSchema = z.discriminatedUnion('outcome', [
  z.strictObject({
    outcome: z.literal('passed'),
    verificationStatus: z.literal('passed'),
    evidenceReferences: z.array(z.string()),
  }),
  z.strictObject({
    outcome: z.literal('failed'),
    verificationStatus: z.literal('failed'),
    failureReason: z.string().min(1),
    evidenceReferences: z.array(z.string()),
  }),
  z.strictObject({
    outcome: z.literal('inconclusive'),
    verificationStatus: z.literal('inconclusive'),
    reason: z.string().min(1),
  }),
  z.strictObject({
    outcome: z.literal('unavailable'),
    verificationStatus: z.literal('unavailable'),
    reason: z.string().min(1),
  }),
]);
export type VerificationResultOutcome = z.infer<typeof verificationResultOutcomeSchema>;

export const verificationResultSchema = baseRecordSchema.extend({
  repairCandidateId: z.string().min(1),
  runId: z.string().min(1),
  verificationOutcome: verificationResultOutcomeSchema,
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
});
export type VerificationResult = z.infer<typeof verificationResultSchema>;

// 17. Artifact
export const artifactSchema = baseRecordSchema.extend({
  runId: z.string().min(1),
  version: z.number().int().positive(),
  name: z
    .string()
    .min(1)
    .max(255)
    .refine((name) => name !== '.' && name !== '..' && !/[\\/]/.test(name)),
  contentType: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
  digestSha256: sha256DigestSchema,
  logicalReference: z
    .string()
    .regex(
      /^artifact:[a-zA-Z0-9_-]+$/,
      'Must be an opaque reference like artifact:<safe-id> without path separators'
    ),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
});
export type Artifact = z.infer<typeof artifactSchema>;

// 18. ExternalOperation
export const externalOperationSchema = baseRecordSchema
  .extend({
    runId: z.string().min(1),
    logicalKey: z.string().min(1),
    parentOperationId: z.string().optional(),
    serviceName: z.string().min(1),
    operationName: z.string().min(1),
    status: externalOperationStatusSchema,
    attemptNumber: z.number().int().positive(),
    executionMode: executionModeSchema,
    skipReason: z.string().trim().optional(),
    payload: z.record(z.string(), z.unknown()),
    failureDetails: z.record(z.string(), z.unknown()).optional(),
    evidenceReferences: z.array(z.string()).default([]),
    sourceRevision: z.string().min(1),
    configurationHash: sha256DigestSchema,
  })
  .superRefine((data, ctx) => {
    if (data.status === 'skipped_with_reason') {
      if (
        !data.skipReason ||
        typeof data.skipReason !== 'string' ||
        data.skipReason.trim().length === 0
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            "skipReason must be a trimmed non-empty string when status is 'skipped_with_reason'",
          path: ['skipReason'],
        });
      }
    } else {
      if (data.skipReason !== undefined && data.skipReason !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "skipReason must be rejected unless status is 'skipped_with_reason'",
          path: ['skipReason'],
        });
      }
    }
  });
export type ExternalOperation = z.infer<typeof externalOperationSchema>;

// 19. RunEvent
export const runEventSchema = baseRecordSchema.extend({
  runId: z.string().min(1),
  sequenceNumber: z.number().int().nonnegative(),
  eventType: z.string().min(1),
  agentId: z.string().optional(),
  operationId: z.string().optional(),
  payload: z.record(z.string(), z.unknown()),
  sourceRevision: z.string().min(1),
  configurationHash: sha256DigestSchema,
  executionMode: executionModeSchema,
  attemptNumber: z.number().int().positive(),
  evidenceReferences: z.array(z.string()).default([]),
});
export type RunEvent = z.infer<typeof runEventSchema>;

// 20. MorningReport
export const morningReportSchema = baseRecordSchema.extend({
  projectId: z.string().min(1),
  reportDate: z.string().min(1), // e.g. YYYY-MM-DD
  summaryText: z.string().min(1),
  totalRuns: z.number().int().nonnegative(),
  successfulRuns: z.number().int().nonnegative(),
  failedRuns: z.number().int().nonnegative(),
  activeInvariantsCount: z.number().int().nonnegative(),
  unresolvedFailuresCount: z.number().int().nonnegative(),
  recommendations: z.array(z.string()),
});
export type MorningReport = z.infer<typeof morningReportSchema>;

// State Transition Functions

const validRunTransitions: Record<RunStatus, RunStatus[]> = {
  created: ['queued', 'running', 'cancelled'],
  queued: ['running', 'cancelled'],
  running: ['recovering', 'blocked', 'completed', 'failed', 'cancelled'],
  recovering: ['running', 'blocked', 'completed', 'failed', 'cancelled'],
  blocked: ['running', 'recovering', 'failed', 'cancelled'],
  completed: [],
  failed: [],
  cancelled: [],
};

export const transitionRunStatus = (currentStatus: RunStatus, nextStatus: RunStatus): RunStatus => {
  const allowed = validRunTransitions[currentStatus];
  if (!allowed || !allowed.includes(nextStatus)) {
    throw new Error(`Invalid run status transition from '${currentStatus}' to '${nextStatus}'`);
  }
  return nextStatus;
};

const validExternalOperationTransitions: Record<
  ExternalOperationStatus,
  ExternalOperationStatus[]
> = {
  planned: ['started', 'skipped_with_reason', 'failed', 'interrupted'],
  started: ['completed', 'failed', 'interrupted', 'unknown', 'reconciled', 'skipped_with_reason'],
  completed: ['reconciled'],
  failed: ['reconciled', 'planned'],
  interrupted: ['reconciled', 'started', 'unknown', 'failed'],
  unknown: ['reconciled', 'completed', 'failed', 'interrupted'],
  reconciled: [],
  skipped_with_reason: [],
};

export const transitionExternalOperationStatus = (
  currentStatus: ExternalOperationStatus,
  nextStatus: ExternalOperationStatus
): ExternalOperationStatus => {
  if (currentStatus === nextStatus) {
    return nextStatus;
  }
  const allowed = validExternalOperationTransitions[currentStatus];
  if (!allowed || !allowed.includes(nextStatus)) {
    throw new Error(
      `Invalid external operation status transition from '${currentStatus}' to '${nextStatus}'`
    );
  }
  return nextStatus;
};

const validRepairCandidateTransitions: Record<RepairCandidateStatus, RepairCandidateStatus[]> = {
  proposed: ['approved', 'rejected'],
  approved: ['applied', 'rejected'],
  rejected: [],
  applied: ['verified', 'proposed'],
  verified: [],
};

export const transitionRepairCandidateStatus = (
  currentStatus: RepairCandidateStatus,
  nextStatus: RepairCandidateStatus
): RepairCandidateStatus => {
  if (currentStatus === nextStatus) {
    return nextStatus;
  }
  const allowed = validRepairCandidateTransitions[currentStatus];
  if (!allowed || !allowed.includes(nextStatus)) {
    throw new Error(
      `Invalid repair candidate status transition from '${currentStatus}' to '${nextStatus}'`
    );
  }
  return nextStatus;
};

const validExperimentStatusTransitions: Record<ExperimentStatus, ExperimentStatus[]> = {
  planned: ['running', 'aborted'],
  running: ['completed', 'aborted'],
  completed: [],
  aborted: [],
};

export const transitionExperimentStatus = (
  currentStatus: ExperimentStatus,
  nextStatus: ExperimentStatus
): ExperimentStatus => {
  if (currentStatus === nextStatus) {
    return nextStatus;
  }
  const allowed = validExperimentStatusTransitions[currentStatus];
  if (!allowed || !allowed.includes(nextStatus)) {
    throw new Error(
      `Invalid experiment status transition from '${currentStatus}' to '${nextStatus}'`
    );
  }
  return nextStatus;
};
