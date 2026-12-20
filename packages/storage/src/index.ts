import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { z } from 'zod';
import {
  projectSchema,
  runSchema,
  workflowCheckpointSchema,
  agentIdentitySchema,
  agentInvocationSchema,
  agentHandoffSchema,
  experimentPlanSchema,
  experimentSchema,
  experimentAttemptSchema,
  observationSchema,
  invariantSchema,
  invariantEvaluationSchema,
  failureSchema,
  repairCandidateSchema,
  qualityAnalysisSchema,
  verificationResultSchema,
  artifactSchema,
  externalOperationSchema,
  runEventSchema,
  recoveryReceiptSchema,
  morningReportSchema,
  notificationDeliverySchema,
  compareCodeUnits,
  transitionRunStatus,
  transitionExternalOperationStatus,
  type NotificationDelivery,
  type NotificationDeliveryStatus,
  type Project,
  type Run,
  type WorkflowCheckpoint,
  type AgentIdentity,
  type AgentInvocation,
  type AgentHandoff,
  type ExperimentPlan,
  type Experiment,
  type ExperimentAttempt,
  type Observation,
  type Invariant,
  type InvariantEvaluation,
  type Failure,
  type RepairCandidate,
  type QualityAnalysis,
  type VerificationResult,
  type Artifact,
  type ExternalOperation,
  type RunEvent,
  type MorningReport,
  type RecoveryReceipt,
} from '@afterlife/domain';

const { DatabaseSync } = createRequire(import.meta.url)(
  'node:sqlite'
) as typeof import('node:sqlite');

export type StoreOptions = string | { dbPath?: string };

type SQLInputValue = string | number | bigint | Uint8Array | null;
type RecordValidator<T> = { parse(value: unknown): T };

export type NotificationDeliveryStart =
  | { readonly disposition: 'started'; readonly delivery: NotificationDelivery }
  | { readonly disposition: 'sent'; readonly delivery: NotificationDelivery }
  | { readonly disposition: 'ambiguous'; readonly delivery: NotificationDelivery }
  | { readonly disposition: 'failed'; readonly delivery: NotificationDelivery };

const privateFieldParts = [
  'prompt',
  'chainofthought',
  'privatereasoning',
  'internalreasoning',
  'rawmodeloutput',
];

function assertPersistable(value: unknown): void {
  const active = new WeakSet<object>();
  const visit = (entry: unknown, path: string): void => {
    if (entry === null || typeof entry !== 'object') return;
    if (active.has(entry)) {
      throw new Error(`Circular data is not permitted in persisted records at ${path}`);
    }

    active.add(entry);
    if (Array.isArray(entry)) {
      entry.forEach((item, index) => visit(item, `${path}[${index}]`));
    } else {
      for (const [key, child] of Object.entries(entry)) {
        const normalizedKey = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
        if (privateFieldParts.some((part) => normalizedKey.includes(part))) {
          throw new Error(
            `Private prompt or reasoning data is not permitted in persisted records at ${path}.${key}`
          );
        }
        visit(child, `${path}.${key}`);
      }
    }
    active.delete(entry);
  };

  visit(value, '$');
}

function parseStoredJsonObject(value: string): Record<string, unknown> {
  const parsed = JSON.parse(value) as unknown;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Persisted experiment payload must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

export interface WorkerLease {
  runId: string;
  ownerId: string;
  fencingToken: number;
  expiresAt: string;
  updatedAt: string;
}

export interface AcquiredWorkerLease extends WorkerLease {
  previousOwnerId: string | null;
  previousFencingToken: number | null;
  previousLeaseExpiresAt: string | null;
  previousLeaseExpired: boolean;
}

export interface AcquireWorkerLeaseOptions {
  runId: string;
  ownerId: string;
  leaseDurationMs: number;
  now?: string;
}

export interface WorkerLeaseToken extends AcquireWorkerLeaseOptions {
  fencingToken: number;
}

export type ExternalOperationStart =
  | { disposition: 'started'; operation: ExternalOperation }
  | { disposition: 'already_completed'; operation: ExternalOperation }
  | { disposition: 'ambiguous'; operation: ExternalOperation }
  | { disposition: 'skipped'; operation: ExternalOperation };

export type ExperimentCampaignStatus = 'planned' | 'running' | 'completed' | 'failed';
export type ExperimentCaseStatus =
  'planned' | 'running' | 'completed' | 'inconclusive' | 'unreachable' | 'infrastructure_error';
export type ExperimentCaseAttemptStatus =
  'claimed' | 'completed' | 'inconclusive' | 'interrupted' | 'infrastructure_error';
export type ExperimentResultOutcome = 'passed' | 'violated' | 'inconclusive';

export interface ExperimentCampaignRecord {
  readonly id: string;
  readonly runId: string;
  readonly fixtureId: 'checkout';
  readonly variant: 'reference' | 'seeded_teaching';
  readonly contractVersion: string;
  readonly fixtureRevision: string;
  readonly planDigest: string;
  readonly planJson: Record<string, unknown>;
  readonly status: ExperimentCampaignStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExperimentCaseRecord {
  readonly experimentId: string;
  readonly campaignId: string;
  readonly runId: string;
  readonly caseDigest: string;
  readonly caseClass:
    'control' | 'controlled_interruption' | 'sequential_duplicate' | 'concurrent_double_submit';
  readonly boundaryId: string | null;
  readonly status: ExperimentCaseStatus;
  readonly planJson: Record<string, unknown>;
  readonly activeAttemptId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ExperimentCaseAttemptRecord {
  readonly attemptId: string;
  readonly experimentId: string;
  readonly attemptNumber: number;
  readonly ownerId: string;
  readonly status: ExperimentCaseAttemptStatus;
  readonly outcome: ExperimentResultOutcome | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly resultJson: Record<string, unknown> | null;
  readonly artifactId: string | null;
  readonly artifactDigest: string | null;
}

export interface ExperimentCaseEventRecord {
  readonly eventId: string;
  readonly attemptId: string;
  readonly sequenceNumber: number;
  readonly occurredAt: string;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

export interface ExperimentInvariantEvaluationRecord {
  readonly evaluationId: string;
  readonly attemptId: string;
  readonly invariantId: string;
  readonly outcome: 'passed' | 'violated' | 'inconclusive' | 'not_applicable';
  readonly payload: Record<string, unknown>;
}

export interface ExperimentOwnedProcessRecord {
  readonly attemptId: string;
  readonly pid: number;
  readonly ownerToken: string;
  readonly executablePath: string;
  readonly startedAt: string;
  readonly stoppedAt: string | null;
}

export interface ExperimentFailureGroupRecord {
  readonly fingerprint: string;
  readonly campaignId: string;
  readonly failureKind: 'application' | 'infrastructure';
  readonly invariantId: string | null;
  readonly firstObservedAt: string;
  readonly mostRecentlyObservedAt: string;
  readonly attemptCount: number;
  readonly violationCount: number;
  readonly reproductionRate: number;
  readonly classification: 'unconfirmed' | 'reproducible' | 'intermittent';
  readonly evidenceQuality: 'complete' | 'partial' | 'insufficient';
  readonly sourceRevision: string;
  readonly payload: Record<string, unknown>;
}

export type RepairWorkflowStatus =
  'planned' | 'running' | 'recovering' | 'blocked' | 'failed' | 'rejected' | 'ready_for_review';

export type RepairWorkflowStepStatus = 'started' | 'completed' | 'failed' | 'ambiguous' | 'skipped';

export interface RepairWorkflowRecord {
  readonly taskId: string;
  readonly runId: string;
  readonly failureFingerprint: string;
  readonly status: RepairWorkflowStatus;
  readonly payload: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RepairWorkflowStepRecord {
  readonly taskId: string;
  readonly stepKey: string;
  readonly status: RepairWorkflowStepStatus;
  readonly result: Record<string, unknown> | null;
  readonly operationKey: string | null;
  readonly startedAt: string;
  readonly updatedAt: string;
}

export interface RepairWorkflowEventRecord {
  readonly taskId: string;
  readonly sequenceNumber: number;
  readonly occurredAt: string;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

export const supervisedCampaignStatusSchema = z.enum([
  'running',
  'stopping',
  'completed',
  'cancelled',
  'failed',
]);
export type SupervisedCampaignStatus = z.infer<typeof supervisedCampaignStatusSchema>;

export const supervisedCampaignRoleSchema = z.enum([
  'agent_review',
  'experiment_campaign',
  'repair',
]);
export type SupervisedCampaignRole = z.infer<typeof supervisedCampaignRoleSchema>;

export const campaignWorkerPhaseSchema = z.enum(['start', 'resume']);
export type CampaignWorkerPhase = z.infer<typeof campaignWorkerPhaseSchema>;

export const campaignInterruptionOutcomeSchema = z.enum([
  'pending',
  'recovered',
  'failed',
  'timed_out',
  'abandoned',
]);
export type CampaignInterruptionOutcome = z.infer<typeof campaignInterruptionOutcomeSchema>;

export const campaignCommandNameSchema = z.enum(['kill_all_agents', 'stop']);
export type CampaignCommandName = z.infer<typeof campaignCommandNameSchema>;

export const campaignCommandStatusSchema = z.enum(['pending', 'applied', 'rejected']);
export type CampaignCommandStatus = z.infer<typeof campaignCommandStatusSchema>;

export const supervisedCampaignRecordSchema = z.strictObject({
  id: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  status: supervisedCampaignStatusSchema,
  executionMode: z.enum(['live', 'fixture_test', 'recorded_replay']),
  configJson: z.record(z.string(), z.unknown()),
  configDigest: z.string().regex(/^[a-f0-9]{64}$/),
  supervisorOwnerId: z.string().min(1),
  supervisorFencingToken: z.number().int().positive(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable(),
  endReason: z.string().min(1).nullable(),
});
export type SupervisedCampaignRecord = z.infer<typeof supervisedCampaignRecordSchema>;

export const campaignWorkerRecordSchema = z.strictObject({
  id: z.string().min(1),
  campaignId: z.string().min(1),
  runId: z.string().min(1),
  role: supervisedCampaignRoleSchema,
  expectedRunMode: z.enum(['live', 'fixture_test', 'recorded_replay']),
  scheduleEvidence: z.record(z.string(), z.unknown()),
  phase: campaignWorkerPhaseSchema,
  pid: z.number().int().positive(),
  processStartTicks: z.string().regex(/^\d+$/),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable(),
  exitCode: z.number().int().nullable(),
  exitSignal: z.string().min(1).nullable(),
  terminatedBySupervisor: z.boolean(),
});
export type CampaignWorkerRecord = z.infer<typeof campaignWorkerRecordSchema>;

export const campaignInterruptionRecordSchema = z.strictObject({
  id: z.string().min(1),
  campaignId: z.string().min(1),
  workerId: z.string().min(1),
  runId: z.string().min(1),
  interruptedOperation: z.string().min(1),
  lastConfirmedCheckpointSeq: z.number().int().nonnegative().nullable(),
  completedBefore: z.array(z.string().min(1)),
  terminatedAt: z.string().datetime(),
  restartAt: z.string().datetime().nullable(),
  recoveryConfirmedAt: z.string().datetime().nullable(),
  recoveryMs: z.number().int().nonnegative().nullable(),
  repeatedCompleted: z.array(z.string().min(1)).nullable(),
  resumedUnfinished: z.array(z.string().min(1)).nullable(),
  lostWork: z.array(z.string().min(1)).nullable(),
  outcome: campaignInterruptionOutcomeSchema,
  recoveryReceiptId: z.string().min(1).nullable(),
  evidence: z.record(z.string(), z.unknown()),
});
export type CampaignInterruptionRecord = z.infer<typeof campaignInterruptionRecordSchema>;

export const campaignCommandRecordSchema = z.strictObject({
  id: z.string().min(1),
  campaignId: z.string().min(1),
  command: campaignCommandNameSchema,
  expectedWorkerIds: z.array(z.string().min(1)).optional(),
  requestedAt: z.string().datetime(),
  requestedBy: z.string().min(1),
  status: campaignCommandStatusSchema,
  appliedAt: z.string().datetime().nullable(),
  resultJson: z.record(z.string(), z.unknown()).nullable(),
});
export type CampaignCommandRecord = z.infer<typeof campaignCommandRecordSchema>;

export interface CampaignEvidenceBundle {
  readonly campaign: SupervisedCampaignRecord;
  readonly workers: CampaignWorkerRecord[];
  readonly interruptions: CampaignInterruptionRecord[];
  readonly commands: CampaignCommandRecord[];
  readonly recoveryReceipts: RecoveryReceipt[];
}

interface CampaignInterruptionRow {
  readonly id: string;
  readonly campaignId: string;
  readonly workerId: string;
  readonly runId: string;
  readonly interruptedOperation: string;
  readonly lastConfirmedCheckpointSeq: number | null;
  readonly completedBeforeJson: string;
  readonly terminatedAt: string;
  readonly restartAt: string | null;
  readonly recoveryConfirmedAt: string | null;
  readonly recoveryMs: number | null;
  readonly repeatedCompletedJson: string | null;
  readonly resumedUnfinishedJson: string | null;
  readonly lostWorkJson: string | null;
  readonly outcome: CampaignInterruptionOutcome;
  readonly recoveryReceiptId: string | null;
  readonly evidenceJson: string;
}

interface CampaignCommandRow {
  readonly id: string;
  readonly campaignId: string;
  readonly command: CampaignCommandName;
  readonly expectedWorkerIdsJson: string | null;
  readonly requestedAt: string;
  readonly requestedBy: string;
  readonly status: CampaignCommandStatus;
  readonly appliedAt: string | null;
  readonly resultJson: string | null;
}

export interface CompleteExperimentCaseAttemptInput {
  readonly attemptId: string;
  readonly experimentId: string;
  readonly ownerId: string;
  readonly status: Extract<
    ExperimentCaseAttemptStatus,
    'completed' | 'inconclusive' | 'infrastructure_error'
  >;
  readonly outcome: ExperimentResultOutcome;
  readonly finishedAt: string;
  readonly resultJson: Record<string, unknown>;
  readonly artifactId: string | null;
  readonly artifactDigest: string | null;
  readonly evaluations: readonly ExperimentInvariantEvaluationRecord[];
  readonly finalCaseStatus: Extract<
    ExperimentCaseStatus,
    'running' | 'completed' | 'inconclusive' | 'unreachable' | 'infrastructure_error'
  >;
}

export interface AppendExperimentCaseEventInput {
  readonly eventId: string;
  readonly attemptId: string;
  readonly occurredAt: string;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

export class AfterlifeStore {
  private db: InstanceType<typeof DatabaseSync>;

  constructor(options: StoreOptions = ':memory:') {
    const dbPath = typeof options === 'string' ? options : (options.dbPath ?? ':memory:');
    if (dbPath !== ':memory:') {
      const dir = dirname(dbPath);
      if (dir && dir !== '.' && dir !== '') {
        mkdirSync(dir, { recursive: true });
      }
    }
    this.db = new DatabaseSync(dbPath);
    this.initDatabase(dbPath);
  }

  private initDatabase(dbPath: string): void {
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA synchronous = FULL;');
    if (dbPath === ':memory:') {
      this.db.exec('PRAGMA journal_mode = memory;');
    } else {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }

    this.applyMigrations();
  }

  public getDiagnostics(): { foreignKeys: number; synchronous: number; journalMode: string } {
    const fkRow = this.db.prepare('PRAGMA foreign_keys').get() as
      { foreign_keys: number } | undefined;
    const syncRow = this.db.prepare('PRAGMA synchronous').get() as
      { synchronous: number } | undefined;
    const jmRow = this.db.prepare('PRAGMA journal_mode').get() as
      { journal_mode: string } | undefined;
    return {
      foreignKeys: fkRow?.foreign_keys ?? 0,
      synchronous: syncRow?.synchronous ?? 0,
      journalMode: jmRow?.journal_mode ?? 'unknown',
    };
  }

  public close(): void {
    this.db.close();
  }

  public transaction<T>(fn: () => T extends PromiseLike<unknown> ? never : T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn() as T;
      if (result != null && typeof (result as unknown as Promise<unknown>).then === 'function') {
        throw new Error('Async callbacks are not permitted in transaction()');
      }
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure if transaction wasn't active
      }
      throw err;
    }
  }

  private applyMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS migration_ledger (
        version INTEGER PRIMARY KEY CHECK(version > 0),
        name TEXT NOT NULL CHECK(length(name) > 0),
        applied_at TEXT NOT NULL CHECK(length(applied_at) > 0)
      );
    `);

    const migrations: { version: number; name: string; sql: string }[] = [
      {
        version: 1,
        name: 'initial_schema',
        sql: `
          -- 1. Projects
          CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            name TEXT NOT NULL CHECK(length(name) > 0),
            description TEXT CHECK(description IS NULL OR length(description) >= 0),
            source_revision TEXT NOT NULL CHECK(length(source_revision) > 0),
            configuration_hash TEXT NOT NULL CHECK(length(configuration_hash) = 64),
            evidence_references TEXT NOT NULL CHECK(length(evidence_references) >= 2),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0)
          );

          -- 2. Runs
          CREATE TABLE IF NOT EXISTS runs (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            project_id TEXT NOT NULL CHECK(length(project_id) > 0),
            status TEXT NOT NULL CHECK(status IN ('created', 'queued', 'running', 'recovering', 'blocked', 'completed', 'failed', 'cancelled')),
            execution_mode TEXT NOT NULL CHECK(execution_mode IN ('live', 'fixture_test', 'recorded_replay')),
            sequence_number INTEGER NOT NULL CHECK(sequence_number >= 0),
            source_revision TEXT NOT NULL CHECK(length(source_revision) > 0),
            configuration_hash TEXT NOT NULL CHECK(length(configuration_hash) = 64),
            attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
            evidence_references TEXT NOT NULL CHECK(length(evidence_references) >= 2),
            metadata_json TEXT NOT NULL CHECK(length(metadata_json) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_runs_project_id ON runs(project_id);
          CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);

          -- 3. Workflow Checkpoints
          CREATE TABLE IF NOT EXISTS workflow_checkpoints (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            sequence_number INTEGER NOT NULL CHECK(sequence_number >= 0),
            node_id TEXT NOT NULL CHECK(length(node_id) > 0),
            source_revision TEXT NOT NULL CHECK(length(source_revision) > 0),
            configuration_hash TEXT NOT NULL CHECK(length(configuration_hash) = 64),
            execution_mode TEXT NOT NULL CHECK(execution_mode IN ('live', 'fixture_test', 'recorded_replay')),
            attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
            evidence_references TEXT NOT NULL CHECK(length(evidence_references) >= 2),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
            UNIQUE(run_id, sequence_number)
          );
          CREATE INDEX IF NOT EXISTS idx_checkpoints_run_id ON workflow_checkpoints(run_id);

          -- 4. Agent Identities
          CREATE TABLE IF NOT EXISTS agent_identities (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            name TEXT NOT NULL CHECK(length(name) > 0),
            role TEXT NOT NULL CHECK(length(role) > 0),
            provider TEXT NOT NULL CHECK(length(provider) > 0),
            model TEXT NOT NULL CHECK(length(model) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0)
          );

          -- 5. Agent Invocations
          CREATE TABLE IF NOT EXISTS agent_invocations (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            agent_id TEXT NOT NULL CHECK(length(agent_id) > 0),
            status TEXT NOT NULL CHECK(status IN ('initiated', 'completed', 'failed', 'timed_out')),
            model TEXT NOT NULL CHECK(length(model) > 0),
            execution_mode TEXT NOT NULL CHECK(execution_mode IN ('live', 'fixture_test', 'recorded_replay')),
            attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
            input_digest TEXT NOT NULL CHECK(length(input_digest) = 64),
            output_digest TEXT CHECK(output_digest IS NULL OR length(output_digest) = 64),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
            FOREIGN KEY (agent_id) REFERENCES agent_identities(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_invocations_run_id ON agent_invocations(run_id);

          -- 6. Agent Handoffs
          CREATE TABLE IF NOT EXISTS agent_handoffs (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            from_agent_id TEXT NOT NULL CHECK(length(from_agent_id) > 0),
            to_agent_id TEXT NOT NULL CHECK(length(to_agent_id) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
            FOREIGN KEY (from_agent_id) REFERENCES agent_identities(id) ON DELETE CASCADE,
            FOREIGN KEY (to_agent_id) REFERENCES agent_identities(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_handoffs_run_id ON agent_handoffs(run_id);

          -- 7. Experiment Plans
          CREATE TABLE IF NOT EXISTS experiment_plans (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            project_id TEXT NOT NULL CHECK(length(project_id) > 0),
            name TEXT NOT NULL CHECK(length(name) > 0),
            target_subsystem TEXT NOT NULL CHECK(length(target_subsystem) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_exp_plans_project_id ON experiment_plans(project_id);

          -- 8. Experiments
          CREATE TABLE IF NOT EXISTS experiments (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            plan_id TEXT NOT NULL CHECK(length(plan_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            status TEXT NOT NULL CHECK(status IN ('planned', 'running', 'completed', 'aborted')),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (plan_id) REFERENCES experiment_plans(id) ON DELETE CASCADE,
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_experiments_run_id ON experiments(run_id);

          -- 9. Experiment Attempts
          CREATE TABLE IF NOT EXISTS experiment_attempts (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            experiment_id TEXT NOT NULL CHECK(length(experiment_id) > 0),
            attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_exp_attempts_exp_id ON experiment_attempts(experiment_id);

          -- 10. Observations
          CREATE TABLE IF NOT EXISTS observations (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            source TEXT NOT NULL CHECK(length(source) > 0),
            metric_name TEXT NOT NULL CHECK(length(metric_name) > 0),
            value REAL NOT NULL,
            captured_at TEXT NOT NULL CHECK(length(captured_at) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_observations_run_id ON observations(run_id);

          -- 11. Invariants
          CREATE TABLE IF NOT EXISTS invariants (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            project_id TEXT NOT NULL CHECK(length(project_id) > 0),
            name TEXT NOT NULL CHECK(length(name) > 0),
            severity TEXT NOT NULL CHECK(severity IN ('low', 'medium', 'high', 'critical')),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_invariants_project_id ON invariants(project_id);

          -- 12. Invariant Evaluations
          CREATE TABLE IF NOT EXISTS invariant_evaluations (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            invariant_id TEXT NOT NULL CHECK(length(invariant_id) > 0),
            sequence_number INTEGER NOT NULL CHECK(sequence_number >= 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
            FOREIGN KEY (invariant_id) REFERENCES invariants(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_inv_evals_run_id ON invariant_evaluations(run_id);

          -- 13. Failures
          CREATE TABLE IF NOT EXISTS failures (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            component TEXT NOT NULL CHECK(length(component) > 0),
            error_type TEXT NOT NULL CHECK(length(error_type) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_failures_run_id ON failures(run_id);

          -- 14. Repair Candidates
          CREATE TABLE IF NOT EXISTS repair_candidates (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            failure_id TEXT NOT NULL CHECK(length(failure_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            status TEXT NOT NULL CHECK(status IN ('proposed', 'approved', 'rejected', 'applied', 'verified')),
            confidence_score REAL NOT NULL CHECK(confidence_score >= 0 AND confidence_score <= 1),
            agent_id TEXT NOT NULL CHECK(length(agent_id) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (failure_id) REFERENCES failures(id) ON DELETE CASCADE,
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
            FOREIGN KEY (agent_id) REFERENCES agent_identities(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_repair_run_id ON repair_candidates(run_id);

          -- 15. Quality Analyses
          CREATE TABLE IF NOT EXISTS quality_analyses (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            project_id TEXT NOT NULL CHECK(length(project_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            sonar_project_key TEXT NOT NULL CHECK(length(sonar_project_key) > 0),
            application_status TEXT NOT NULL CHECK(application_status IN ('pending', 'passed', 'failed', 'unavailable', 'stale', 'unknown')),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_quality_run_id ON quality_analyses(run_id);

          -- 16. Verification Results
          CREATE TABLE IF NOT EXISTS verification_results (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            repair_candidate_id TEXT NOT NULL CHECK(length(repair_candidate_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (repair_candidate_id) REFERENCES repair_candidates(id) ON DELETE CASCADE,
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_verification_run_id ON verification_results(run_id);

          -- 17. Artifacts
          CREATE TABLE IF NOT EXISTS artifacts (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            name TEXT NOT NULL CHECK(length(name) > 0),
            content_type TEXT NOT NULL CHECK(length(content_type) > 0),
            size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
            digest_sha256 TEXT NOT NULL CHECK(length(digest_sha256) = 64),
            logical_reference TEXT NOT NULL CHECK(length(logical_reference) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_artifacts_run_id ON artifacts(run_id);

          -- 18. External Operations
          CREATE TABLE IF NOT EXISTS external_operations (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            logical_key TEXT NOT NULL CHECK(length(logical_key) > 0),
            service_name TEXT NOT NULL CHECK(length(service_name) > 0),
            operation_name TEXT NOT NULL CHECK(length(operation_name) > 0),
            status TEXT NOT NULL CHECK(status IN ('planned', 'started', 'completed', 'failed', 'interrupted', 'unknown', 'reconciled', 'skipped_with_reason')),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_ext_ops_run_id ON external_operations(run_id);

          -- 19. Run Events (Append-only, monotonically ordered, immutable triggers)
          CREATE TABLE IF NOT EXISTS run_events (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            sequence_number INTEGER NOT NULL CHECK(sequence_number >= 0),
            event_type TEXT NOT NULL CHECK(length(event_type) > 0),
            agent_id TEXT CHECK(agent_id IS NULL OR length(agent_id) > 0),
            operation_id TEXT CHECK(operation_id IS NULL OR length(operation_id) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
            UNIQUE(run_id, sequence_number)
          );
          CREATE INDEX IF NOT EXISTS idx_run_events_run_id ON run_events(run_id, sequence_number);

          CREATE TRIGGER IF NOT EXISTS trg_run_events_no_update
          BEFORE UPDATE ON run_events
          BEGIN
            SELECT RAISE(ABORT, 'Run events are append-only and cannot be updated');
          END;

          CREATE TRIGGER IF NOT EXISTS trg_run_events_no_delete
          BEFORE DELETE ON run_events
          BEGIN
            SELECT RAISE(ABORT, 'Run events are append-only and cannot be deleted');
          END;

          -- 20. Morning Reports
          CREATE TABLE IF NOT EXISTS morning_reports (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            schema_version INTEGER NOT NULL CHECK(schema_version = 1),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT CHECK(updated_at IS NULL OR length(updated_at) > 0),
            correlation_id TEXT NOT NULL CHECK(length(correlation_id) > 0),
            project_id TEXT NOT NULL CHECK(length(project_id) > 0),
            report_date TEXT NOT NULL CHECK(length(report_date) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
          );
          CREATE INDEX IF NOT EXISTS idx_morning_reports_project_id ON morning_reports(project_id);
        `,
      },
      {
        version: 2,
        name: 'durable_leases_artifact_versions_and_operation_attempts',
        sql: `
          ALTER TABLE external_operations
            ADD COLUMN attempt_number INTEGER NOT NULL DEFAULT 1 CHECK(attempt_number > 0);
          ALTER TABLE artifacts
            ADD COLUMN version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_artifacts_run_name_version
            ON artifacts(run_id, name, version);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_external_operations_run_key_attempt
            ON external_operations(run_id, logical_key, attempt_number);
          CREATE INDEX IF NOT EXISTS idx_external_operations_key
            ON external_operations(run_id, logical_key, attempt_number DESC);
          CREATE UNIQUE INDEX IF NOT EXISTS idx_experiment_attempts_experiment_number
            ON experiment_attempts(experiment_id, attempt_number);

          CREATE TABLE worker_leases (
            run_id TEXT PRIMARY KEY,
            owner_id TEXT NOT NULL CHECK(length(owner_id) > 0),
            fencing_token INTEGER NOT NULL CHECK(fencing_token > 0),
            expires_at TEXT NOT NULL CHECK(length(expires_at) > 0),
            updated_at TEXT NOT NULL CHECK(length(updated_at) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );

          CREATE TRIGGER trg_workflow_checkpoints_monotonic_insert
          BEFORE INSERT ON workflow_checkpoints
          WHEN EXISTS (
            SELECT 1 FROM workflow_checkpoints
            WHERE run_id = NEW.run_id AND sequence_number >= NEW.sequence_number
          )
          BEGIN
            SELECT RAISE(ABORT, 'Workflow checkpoints must be inserted in increasing sequence order');
          END;

          CREATE TRIGGER trg_run_events_monotonic_insert
          BEFORE INSERT ON run_events
          WHEN EXISTS (
            SELECT 1 FROM run_events
            WHERE run_id = NEW.run_id AND sequence_number >= NEW.sequence_number
          )
          BEGIN
            SELECT RAISE(ABORT, 'Run events must be inserted in increasing sequence order');
          END;
        `,
      },
      {
        version: 3,
        name: 'systematic_checkout_experiment_journal',
        sql: `
          CREATE TABLE experiment_campaigns (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            run_id TEXT NOT NULL UNIQUE,
            fixture_id TEXT NOT NULL CHECK(fixture_id = 'checkout'),
            variant TEXT NOT NULL CHECK(variant IN ('reference', 'seeded_teaching')),
            contract_version TEXT NOT NULL CHECK(length(contract_version) > 0),
            fixture_revision TEXT NOT NULL CHECK(length(fixture_revision) = 64),
            plan_digest TEXT NOT NULL CHECK(length(plan_digest) = 64),
            plan_json TEXT NOT NULL CHECK(length(plan_json) > 0),
            status TEXT NOT NULL CHECK(status IN ('planned', 'running', 'completed', 'failed')),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT NOT NULL CHECK(length(updated_at) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX idx_experiment_campaigns_status ON experiment_campaigns(status, updated_at);

          CREATE TABLE experiment_cases (
            experiment_id TEXT PRIMARY KEY CHECK(length(experiment_id) > 0),
            campaign_id TEXT NOT NULL,
            run_id TEXT NOT NULL,
            case_digest TEXT NOT NULL CHECK(length(case_digest) = 64),
            case_class TEXT NOT NULL CHECK(case_class IN (
              'control', 'controlled_interruption', 'sequential_duplicate', 'concurrent_double_submit'
            )),
            boundary_id TEXT,
            status TEXT NOT NULL CHECK(status IN (
              'planned', 'running', 'completed', 'inconclusive', 'unreachable', 'infrastructure_error'
            )),
            plan_json TEXT NOT NULL CHECK(length(plan_json) > 0),
            active_attempt_id TEXT,
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT NOT NULL CHECK(length(updated_at) > 0),
            UNIQUE(campaign_id, case_digest),
            FOREIGN KEY (campaign_id) REFERENCES experiment_campaigns(id) ON DELETE CASCADE,
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX idx_experiment_cases_campaign_status
            ON experiment_cases(campaign_id, status, experiment_id);

          CREATE TABLE experiment_case_attempts (
            attempt_id TEXT PRIMARY KEY CHECK(length(attempt_id) > 0),
            experiment_id TEXT NOT NULL,
            attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
            owner_id TEXT NOT NULL CHECK(length(owner_id) > 0),
            status TEXT NOT NULL CHECK(status IN (
              'claimed', 'completed', 'inconclusive', 'interrupted', 'infrastructure_error'
            )),
            outcome TEXT CHECK(outcome IS NULL OR outcome IN ('passed', 'violated', 'inconclusive')),
            started_at TEXT NOT NULL CHECK(length(started_at) > 0),
            finished_at TEXT,
            result_json TEXT,
            artifact_id TEXT,
            artifact_digest TEXT CHECK(artifact_digest IS NULL OR length(artifact_digest) = 64),
            UNIQUE(experiment_id, attempt_number),
            FOREIGN KEY (experiment_id) REFERENCES experiment_cases(experiment_id) ON DELETE CASCADE,
            FOREIGN KEY (artifact_id) REFERENCES artifacts(id) ON DELETE SET NULL
          );
          CREATE INDEX idx_experiment_case_attempts_experiment
            ON experiment_case_attempts(experiment_id, attempt_number);

          CREATE TABLE experiment_case_events (
            event_id TEXT PRIMARY KEY CHECK(length(event_id) > 0),
            attempt_id TEXT NOT NULL,
            sequence_number INTEGER NOT NULL CHECK(sequence_number >= 0),
            occurred_at TEXT NOT NULL CHECK(length(occurred_at) > 0),
            event_type TEXT NOT NULL CHECK(length(event_type) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            UNIQUE(attempt_id, sequence_number),
            FOREIGN KEY (attempt_id) REFERENCES experiment_case_attempts(attempt_id) ON DELETE CASCADE
          );
          CREATE INDEX idx_experiment_case_events_attempt
            ON experiment_case_events(attempt_id, sequence_number);
          CREATE TRIGGER trg_experiment_case_events_no_update
            BEFORE UPDATE ON experiment_case_events
            BEGIN
              SELECT RAISE(ABORT, 'Experiment case events are append-only');
            END;
          CREATE TRIGGER trg_experiment_case_events_no_delete
            BEFORE DELETE ON experiment_case_events
            BEGIN
              SELECT RAISE(ABORT, 'Experiment case events are append-only');
            END;

          CREATE TABLE experiment_invariant_evaluations (
            evaluation_id TEXT PRIMARY KEY CHECK(length(evaluation_id) > 0),
            attempt_id TEXT NOT NULL,
            invariant_id TEXT NOT NULL CHECK(invariant_id IN ('I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7')),
            outcome TEXT NOT NULL CHECK(outcome IN ('passed', 'violated', 'inconclusive', 'not_applicable')),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            UNIQUE(attempt_id, invariant_id),
            FOREIGN KEY (attempt_id) REFERENCES experiment_case_attempts(attempt_id) ON DELETE CASCADE
          );
          CREATE INDEX idx_experiment_evaluations_attempt_outcome
            ON experiment_invariant_evaluations(attempt_id, outcome);

          CREATE TABLE experiment_owned_processes (
            attempt_id TEXT NOT NULL,
            pid INTEGER NOT NULL CHECK(pid > 0),
            owner_token TEXT NOT NULL CHECK(length(owner_token) > 0),
            executable_path TEXT NOT NULL CHECK(length(executable_path) > 0),
            started_at TEXT NOT NULL CHECK(length(started_at) > 0),
            stopped_at TEXT,
            PRIMARY KEY(attempt_id, pid),
            UNIQUE(owner_token),
            FOREIGN KEY (attempt_id) REFERENCES experiment_case_attempts(attempt_id) ON DELETE CASCADE
          );
          CREATE INDEX idx_experiment_owned_processes_active
            ON experiment_owned_processes(stopped_at, pid);

          CREATE TABLE experiment_failure_groups (
            campaign_id TEXT NOT NULL,
            fingerprint TEXT NOT NULL CHECK(length(fingerprint) = 64),
            failure_kind TEXT NOT NULL CHECK(failure_kind IN ('application', 'infrastructure')),
            invariant_id TEXT CHECK(invariant_id IS NULL OR invariant_id IN (
              'I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7'
            )),
            first_observed_at TEXT NOT NULL CHECK(length(first_observed_at) > 0),
            most_recently_observed_at TEXT NOT NULL CHECK(length(most_recently_observed_at) > 0),
            attempt_count INTEGER NOT NULL CHECK(attempt_count >= 0),
            violation_count INTEGER NOT NULL CHECK(violation_count >= 0),
            reproduction_rate REAL NOT NULL CHECK(reproduction_rate >= 0 AND reproduction_rate <= 1),
            classification TEXT NOT NULL CHECK(classification IN (
              'unconfirmed', 'reproducible', 'intermittent'
            )),
            evidence_quality TEXT NOT NULL CHECK(evidence_quality IN (
              'complete', 'partial', 'insufficient'
            )),
            source_revision TEXT NOT NULL CHECK(length(source_revision) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            PRIMARY KEY(campaign_id, fingerprint),
            FOREIGN KEY (campaign_id) REFERENCES experiment_campaigns(id) ON DELETE CASCADE
          );
          CREATE INDEX idx_experiment_failure_groups_campaign
            ON experiment_failure_groups(campaign_id, failure_kind, invariant_id);
        `,
      },
      {
        version: 4,
        name: 'durable_autonomous_repair_workflows',
        sql: `
          CREATE TABLE repair_workflows (
            task_id TEXT PRIMARY KEY CHECK(length(task_id) > 0),
            run_id TEXT NOT NULL,
            failure_fingerprint TEXT NOT NULL CHECK(length(failure_fingerprint) = 64),
            status TEXT NOT NULL CHECK(status IN (
              'planned', 'running', 'recovering', 'blocked', 'failed', 'rejected', 'ready_for_review'
            )),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT NOT NULL CHECK(length(updated_at) > 0),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX idx_repair_workflows_run_status
            ON repair_workflows(run_id, status, created_at);

          CREATE TABLE repair_workflow_steps (
            task_id TEXT NOT NULL,
            step_key TEXT NOT NULL CHECK(length(step_key) > 0),
            status TEXT NOT NULL CHECK(status IN (
              'started', 'completed', 'failed', 'ambiguous', 'skipped'
            )),
            result_json TEXT,
            operation_key TEXT,
            started_at TEXT NOT NULL CHECK(length(started_at) > 0),
            updated_at TEXT NOT NULL CHECK(length(updated_at) > 0),
            PRIMARY KEY(task_id, step_key),
            FOREIGN KEY (task_id) REFERENCES repair_workflows(task_id) ON DELETE CASCADE
          );
          CREATE INDEX idx_repair_steps_status
            ON repair_workflow_steps(task_id, status, step_key);

          CREATE TABLE repair_workflow_events (
            task_id TEXT NOT NULL,
            sequence_number INTEGER NOT NULL CHECK(sequence_number >= 0),
            occurred_at TEXT NOT NULL CHECK(length(occurred_at) > 0),
            event_type TEXT NOT NULL CHECK(length(event_type) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            PRIMARY KEY(task_id, sequence_number),
            FOREIGN KEY (task_id) REFERENCES repair_workflows(task_id) ON DELETE CASCADE
          );
          CREATE TRIGGER trg_repair_events_no_update
            BEFORE UPDATE ON repair_workflow_events
            BEGIN
              SELECT RAISE(ABORT, 'Repair workflow events are append-only');
            END;
          CREATE TRIGGER trg_repair_events_no_delete
            BEFORE DELETE ON repair_workflow_events
            BEGIN
              SELECT RAISE(ABORT, 'Repair workflow events are append-only');
            END;
        `,
      },
      {
        version: 5,
        name: 'durable_report_notification_deliveries',
        sql: `
          CREATE TABLE notification_deliveries (
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            channel_id TEXT NOT NULL CHECK(length(channel_id) BETWEEN 1 AND 40),
            report_digest TEXT NOT NULL CHECK(length(report_digest) = 64),
            status TEXT NOT NULL CHECK(status IN ('sending', 'sent', 'failed')),
            recipient_masked TEXT NOT NULL CHECK(length(recipient_masked) <= 4096),
            payload_sha256 TEXT NOT NULL CHECK(length(payload_sha256) = 64),
            error_code TEXT CHECK(error_code IS NULL OR length(error_code) BETWEEN 1 AND 80),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT NOT NULL CHECK(length(updated_at) > 0),
            sent_at TEXT CHECK(sent_at IS NULL OR length(sent_at) > 0),
            payload_json TEXT NOT NULL CHECK(length(payload_json) > 0),
            PRIMARY KEY(run_id, channel_id, report_digest),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX idx_notification_deliveries_run_status
            ON notification_deliveries(run_id, status, created_at);
        `,
      },
      {
        version: 6,
        name: 'durable_worker_recovery_receipts',
        sql: `
          CREATE TABLE recovery_receipts (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            workflow_kind TEXT NOT NULL CHECK(workflow_kind IN (
              'agent_review', 'experiment_campaign', 'repair'
            )),
            previous_owner_id TEXT CHECK(previous_owner_id IS NULL OR length(previous_owner_id) > 0),
            previous_fencing_token INTEGER CHECK(
              previous_fencing_token IS NULL OR previous_fencing_token > 0
            ),
            previous_lease_expires_at TEXT CHECK(
              previous_lease_expires_at IS NULL OR length(previous_lease_expires_at) > 0
            ),
            new_owner_id TEXT NOT NULL CHECK(length(new_owner_id) > 0),
            new_fencing_token INTEGER NOT NULL CHECK(new_fencing_token > 0),
            resumed_from_checkpoint_id TEXT,
            completed_steps_skipped_json TEXT NOT NULL CHECK(length(completed_steps_skipped_json) > 0),
            steps_executed_after_resume_json TEXT NOT NULL CHECK(length(steps_executed_after_resume_json) > 0),
            resumed_at TEXT NOT NULL CHECK(length(resumed_at) > 0),
            completed_at TEXT CHECK(completed_at IS NULL OR length(completed_at) > 0),
            outcome TEXT CHECK(outcome IS NULL OR outcome IN ('completed', 'failed', 'cancelled')),
            CHECK(
              (previous_owner_id IS NULL AND previous_fencing_token IS NULL AND previous_lease_expires_at IS NULL)
              OR
              (previous_owner_id IS NOT NULL AND previous_fencing_token IS NOT NULL AND previous_lease_expires_at IS NOT NULL)
            ),
            CHECK(previous_fencing_token IS NULL OR new_fencing_token = previous_fencing_token + 1),
            CHECK((completed_at IS NULL) = (outcome IS NULL)),
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX idx_recovery_receipts_run_resumed
            ON recovery_receipts(run_id, resumed_at, id);
        `,
      },
      {
        version: 7,
        name: 'durable_supervised_campaigns',
        sql: `
          CREATE TABLE supervised_campaigns (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            created_at TEXT NOT NULL CHECK(length(created_at) > 0),
            updated_at TEXT NOT NULL CHECK(length(updated_at) > 0),
            status TEXT NOT NULL CHECK(status IN (
              'running', 'stopping', 'completed', 'cancelled', 'failed'
            )),
            execution_mode TEXT NOT NULL CHECK(execution_mode IN (
              'live', 'fixture_test', 'recorded_replay'
            )),
            config_json TEXT NOT NULL CHECK(json_valid(config_json)),
            config_digest TEXT NOT NULL CHECK(length(config_digest) = 64),
            supervisor_owner_id TEXT NOT NULL CHECK(length(supervisor_owner_id) > 0),
            supervisor_fencing_token INTEGER NOT NULL CHECK(supervisor_fencing_token > 0),
            started_at TEXT NOT NULL CHECK(length(started_at) > 0),
            ended_at TEXT CHECK(ended_at IS NULL OR length(ended_at) > 0),
            end_reason TEXT CHECK(end_reason IS NULL OR length(end_reason) > 0)
          );
          CREATE INDEX idx_supervised_campaigns_status_started
            ON supervised_campaigns(status, started_at, id);

          CREATE TABLE campaign_workers (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            campaign_id TEXT NOT NULL CHECK(length(campaign_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            role TEXT NOT NULL CHECK(role IN (
              'agent_review', 'experiment_campaign', 'repair'
            )),
            expected_run_mode TEXT NOT NULL CHECK(expected_run_mode IN (
              'live', 'fixture_test', 'recorded_replay'
            )),
            schedule_evidence_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(schedule_evidence_json)),
            phase TEXT NOT NULL CHECK(phase IN ('start', 'resume')),
            pid INTEGER NOT NULL CHECK(pid > 0),
            process_start_ticks TEXT NOT NULL CHECK(length(process_start_ticks) > 0),
            started_at TEXT NOT NULL CHECK(length(started_at) > 0),
            ended_at TEXT CHECK(ended_at IS NULL OR length(ended_at) > 0),
            exit_code INTEGER,
            exit_signal TEXT CHECK(exit_signal IS NULL OR length(exit_signal) > 0),
            terminated_by_supervisor INTEGER NOT NULL CHECK(terminated_by_supervisor IN (0, 1)),
            FOREIGN KEY (campaign_id) REFERENCES supervised_campaigns(id) ON DELETE CASCADE,
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
          );
          CREATE INDEX idx_campaign_workers_campaign_started
            ON campaign_workers(campaign_id, started_at, id);
          CREATE INDEX idx_campaign_workers_run ON campaign_workers(run_id, started_at, id);

          CREATE TABLE campaign_interruptions (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            campaign_id TEXT NOT NULL CHECK(length(campaign_id) > 0),
            worker_id TEXT NOT NULL CHECK(length(worker_id) > 0),
            run_id TEXT NOT NULL CHECK(length(run_id) > 0),
            interrupted_operation TEXT NOT NULL CHECK(length(interrupted_operation) > 0),
            last_confirmed_checkpoint_seq INTEGER CHECK(
              last_confirmed_checkpoint_seq IS NULL OR last_confirmed_checkpoint_seq >= 0
            ),
            completed_before_json TEXT NOT NULL CHECK(json_valid(completed_before_json)),
            terminated_at TEXT NOT NULL CHECK(length(terminated_at) > 0),
            restart_at TEXT CHECK(restart_at IS NULL OR length(restart_at) > 0),
            recovery_confirmed_at TEXT CHECK(
              recovery_confirmed_at IS NULL OR length(recovery_confirmed_at) > 0
            ),
            recovery_ms INTEGER CHECK(recovery_ms IS NULL OR recovery_ms >= 0),
            repeated_completed_json TEXT CHECK(
              repeated_completed_json IS NULL OR json_valid(repeated_completed_json)
            ),
            resumed_unfinished_json TEXT CHECK(
              resumed_unfinished_json IS NULL OR json_valid(resumed_unfinished_json)
            ),
            lost_work_json TEXT CHECK(lost_work_json IS NULL OR json_valid(lost_work_json)),
            outcome TEXT NOT NULL CHECK(outcome IN (
              'pending', 'recovered', 'failed', 'timed_out', 'abandoned'
            )),
            recovery_receipt_id TEXT CHECK(
              recovery_receipt_id IS NULL OR length(recovery_receipt_id) > 0
            ),
            evidence_json TEXT NOT NULL CHECK(json_valid(evidence_json)),
            FOREIGN KEY (campaign_id) REFERENCES supervised_campaigns(id) ON DELETE CASCADE,
            FOREIGN KEY (worker_id) REFERENCES campaign_workers(id) ON DELETE CASCADE,
            FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE,
            FOREIGN KEY (recovery_receipt_id) REFERENCES recovery_receipts(id) ON DELETE SET NULL
          );
          CREATE INDEX idx_campaign_interruptions_campaign_time
            ON campaign_interruptions(campaign_id, terminated_at, id);
          CREATE INDEX idx_campaign_interruptions_run_time
            ON campaign_interruptions(run_id, terminated_at, id);

          CREATE TABLE campaign_commands (
            id TEXT PRIMARY KEY CHECK(length(id) > 0),
            campaign_id TEXT NOT NULL CHECK(length(campaign_id) > 0),
            command TEXT NOT NULL CHECK(command IN ('kill_all_agents', 'stop')),
            requested_at TEXT NOT NULL CHECK(length(requested_at) > 0),
            requested_by TEXT NOT NULL CHECK(length(requested_by) > 0),
            status TEXT NOT NULL CHECK(status IN ('pending', 'applied', 'rejected')),
            applied_at TEXT CHECK(applied_at IS NULL OR length(applied_at) > 0),
            result_json TEXT CHECK(result_json IS NULL OR json_valid(result_json)),
            FOREIGN KEY (campaign_id) REFERENCES supervised_campaigns(id) ON DELETE CASCADE
          );
          CREATE INDEX idx_campaign_commands_pending
            ON campaign_commands(campaign_id, status, requested_at, id);
        `,
      },
      {
        version: 8,
        name: 'persist_campaign_command_expected_worker_ids',
        sql: `
          ALTER TABLE campaign_commands
            ADD COLUMN expected_worker_ids_json TEXT
            CHECK(expected_worker_ids_json IS NULL OR json_valid(expected_worker_ids_json));
        `,
      },
    ];

    this.transaction(() => {
      const appliedVersions = new Set<number>();
      const stmt = this.db.prepare('SELECT version FROM migration_ledger');
      for (const row of stmt.all() as { version: number }[]) {
        appliedVersions.add(row.version);
      }
      for (const migration of migrations) {
        if (!appliedVersions.has(migration.version)) {
          this.db.exec(migration.sql);
          const insertLedger = this.db.prepare(
            'INSERT INTO migration_ledger (version, name, applied_at) VALUES (?, ?, ?)'
          );
          insertLedger.run(migration.version, migration.name, new Date().toISOString());
        }
      }
    });
  }

  // --- Generic Helpers ---
  private saveRecord<
    T extends {
      id: string;
      schemaVersion: number;
      createdAt: string;
      updatedAt?: string | undefined;
      correlationId: string;
    },
  >(
    table: string,
    record: T,
    schema: RecordValidator<T>,
    extraColumns: Record<string, SQLInputValue> = {}
  ): T {
    const validated = schema.parse(record);
    assertPersistable(validated);
    const payloadJson = JSON.stringify(validated);

    // Check if record with this ID already exists
    const existingStmt = this.db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`);
    if (existingStmt.get(validated.id)) {
      throw new Error(`Duplicate record ID ${validated.id} in table ${table}`);
    }

    const baseCols = ['id', 'schema_version', 'created_at', 'updated_at', 'correlation_id'];
    const extraColNames = Object.keys(extraColumns);
    const allCols = [...baseCols, ...extraColNames, 'payload_json'];

    const placeholders = allCols.map(() => '?').join(', ');
    const sql = `INSERT INTO ${table} (${allCols.join(', ')}) VALUES (${placeholders})`;

    const values: SQLInputValue[] = [
      validated.id,
      validated.schemaVersion,
      validated.createdAt,
      validated.updatedAt ?? null,
      validated.correlationId,
      ...Object.values(extraColumns),
      payloadJson,
    ];

    this.db.prepare(sql).run(...values);
    return validated;
  }

  private getRecord<T>(table: string, id: string, schema: RecordValidator<T>): T | null {
    const stmt = this.db.prepare(`SELECT payload_json FROM ${table} WHERE id = ?`);
    const row = stmt.get(id) as { payload_json: string } | undefined;
    if (!row) return null;
    const parsed = JSON.parse(row.payload_json);
    return schema.parse(parsed);
  }

  private listRecords<T>(
    table: string,
    schema: RecordValidator<T>,
    whereClause = '',
    params: SQLInputValue[] = []
  ): T[] {
    const sql = `SELECT payload_json FROM ${table}${whereClause ? ` WHERE ${whereClause}` : ''}`;
    const stmt = this.db.prepare(sql);
    const rows = stmt.all(...params) as { payload_json: string }[];
    return rows.map((r) => schema.parse(JSON.parse(r.payload_json)));
  }

  // --- 1. Project ---
  public saveProject(project: Project): Project {
    return this.saveRecord('projects', project, projectSchema, {
      name: project.name,
      description: project.description ?? null,
      source_revision: project.sourceRevision,
      configuration_hash: project.configurationHash,
      evidence_references: JSON.stringify(project.evidenceReferences),
    });
  }

  public getProject(id: string): Project | null {
    return this.getRecord('projects', id, projectSchema);
  }

  public listProjects(): Project[] {
    return this.listRecords('projects', projectSchema);
  }

  // --- 2. Run ---
  public saveRun(run: Run): Run {
    return this.saveRecord('runs', run, runSchema, {
      project_id: run.projectId,
      status: run.status,
      execution_mode: run.executionMode,
      sequence_number: run.sequenceNumber,
      source_revision: run.sourceRevision,
      configuration_hash: run.configurationHash,
      attempt_number: run.attemptNumber,
      evidence_references: JSON.stringify(run.evidenceReferences),
      metadata_json: JSON.stringify(run.metadata),
    });
  }

  public updateRunStatus(runId: string, status: Run['status'], sequenceNumber?: number): Run {
    return this.transaction(() => {
      const run = this.getRun(runId);
      if (!run) {
        throw new Error(`Run not found: ${runId}`);
      }
      const nextStatus = transitionRunStatus(run.status, status);
      const updatedAt = new Date().toISOString();
      const transition = runSchema.parse({
        ...run,
        status: nextStatus,
        sequenceNumber: sequenceNumber ?? run.sequenceNumber,
        updatedAt,
      });

      assertPersistable(transition);
      const payloadJson = JSON.stringify(transition);
      const stmt = this.db.prepare(`
        UPDATE runs
        SET status = ?, sequence_number = ?, updated_at = ?, payload_json = ?
        WHERE id = ?
      `);
      stmt.run(transition.status, transition.sequenceNumber, updatedAt, payloadJson, runId);
      return transition;
    });
  }

  public beginRunResume(runId: string): Run {
    return this.transaction(() => {
      const run = this.getRun(runId);
      if (!run) {
        throw new Error(`Run not found: ${runId}`);
      }
      const updatedAt = new Date().toISOString();
      const transition = runSchema.parse({
        ...run,
        status: transitionRunStatus(run.status, 'recovering'),
        attemptNumber: run.attemptNumber + 1,
        updatedAt,
      });
      assertPersistable(transition);
      const payloadJson = JSON.stringify(transition);
      this.db
        .prepare(
          'UPDATE runs SET status = ?, attempt_number = ?, updated_at = ?, payload_json = ? WHERE id = ?'
        )
        .run(transition.status, transition.attemptNumber, updatedAt, payloadJson, runId);
      return transition;
    });
  }

  public getRun(id: string): Run | null {
    return this.getRecord('runs', id, runSchema);
  }

  public listRuns(projectId?: string): Run[] {
    if (projectId) {
      return this.listRecords('runs', runSchema, 'project_id = ?', [projectId]);
    }
    return this.listRecords('runs', runSchema);
  }

  // --- 3. WorkflowCheckpoint ---
  public saveWorkflowCheckpoint(checkpoint: WorkflowCheckpoint): WorkflowCheckpoint {
    const validated = workflowCheckpointSchema.parse(checkpoint);

    return this.transaction(() => {
      const latestStmt = this.db.prepare(
        'SELECT sequence_number FROM workflow_checkpoints WHERE run_id = ? ORDER BY sequence_number DESC LIMIT 1'
      );
      const lastRow = latestStmt.get(validated.runId) as { sequence_number: number } | undefined;
      if (lastRow && validated.sequenceNumber <= lastRow.sequence_number) {
        throw new Error(
          `Workflow checkpoint sequence number ${validated.sequenceNumber} must be strictly greater than last persisted sequence number ${lastRow.sequence_number} for run ${validated.runId}`
        );
      }

      return this.saveRecord('workflow_checkpoints', validated, workflowCheckpointSchema, {
        run_id: validated.runId,
        sequence_number: validated.sequenceNumber,
        node_id: validated.nodeId,
        source_revision: validated.sourceRevision,
        configuration_hash: validated.configurationHash,
        execution_mode: validated.executionMode,
        attempt_number: validated.attemptNumber,
        evidence_references: JSON.stringify(validated.evidenceReferences),
      });
    });
  }

  public getWorkflowCheckpoint(id: string): WorkflowCheckpoint | null {
    return this.getRecord('workflow_checkpoints', id, workflowCheckpointSchema);
  }

  public listWorkflowCheckpoints(runId: string): WorkflowCheckpoint[] {
    return this.listRecords(
      'workflow_checkpoints',
      workflowCheckpointSchema,
      'run_id = ? ORDER BY sequence_number ASC',
      [runId]
    );
  }

  public getLatestCheckpoint(runId: string): WorkflowCheckpoint | null {
    const stmt = this.db.prepare(
      'SELECT payload_json FROM workflow_checkpoints WHERE run_id = ? ORDER BY sequence_number DESC LIMIT 1'
    );
    const row = stmt.get(runId) as { payload_json: string } | undefined;
    if (!row) return null;
    return workflowCheckpointSchema.parse(JSON.parse(row.payload_json));
  }

  // --- 4. AgentIdentity ---
  public saveAgentIdentity(identity: AgentIdentity): AgentIdentity {
    return this.saveRecord('agent_identities', identity, agentIdentitySchema, {
      name: identity.name,
      role: identity.role,
      provider: identity.provider,
      model: identity.model,
    });
  }

  public getAgentIdentity(id: string): AgentIdentity | null {
    return this.getRecord('agent_identities', id, agentIdentitySchema);
  }

  public listAgentIdentities(): AgentIdentity[] {
    return this.listRecords('agent_identities', agentIdentitySchema);
  }

  // --- 5. AgentInvocation ---
  public saveAgentInvocation(invocation: AgentInvocation): AgentInvocation {
    return this.saveRecord('agent_invocations', invocation, agentInvocationSchema, {
      run_id: invocation.runId,
      agent_id: invocation.agentId,
      status: invocation.status,
      model: invocation.model,
      execution_mode: invocation.executionMode,
      attempt_number: invocation.attemptNumber,
      input_digest: invocation.inputDigest,
      output_digest: invocation.outputDigest ?? null,
    });
  }

  public getAgentInvocation(id: string): AgentInvocation | null {
    return this.getRecord('agent_invocations', id, agentInvocationSchema);
  }

  public listAgentInvocations(runId: string): AgentInvocation[] {
    return this.listRecords('agent_invocations', agentInvocationSchema, 'run_id = ?', [runId]);
  }

  // --- 6. AgentHandoff ---
  public saveAgentHandoff(handoff: AgentHandoff): AgentHandoff {
    return this.saveRecord('agent_handoffs', handoff, agentHandoffSchema, {
      run_id: handoff.runId,
      from_agent_id: handoff.fromAgentId,
      to_agent_id: handoff.toAgentId,
    });
  }

  public getAgentHandoff(id: string): AgentHandoff | null {
    return this.getRecord('agent_handoffs', id, agentHandoffSchema);
  }

  public listAgentHandoffs(runId: string): AgentHandoff[] {
    return this.listRecords('agent_handoffs', agentHandoffSchema, 'run_id = ?', [runId]);
  }

  // --- 7. ExperimentPlan ---
  public saveExperimentPlan(plan: ExperimentPlan): ExperimentPlan {
    return this.saveRecord('experiment_plans', plan, experimentPlanSchema, {
      project_id: plan.projectId,
      name: plan.name,
      target_subsystem: plan.targetSubsystem,
    });
  }

  public getExperimentPlan(id: string): ExperimentPlan | null {
    return this.getRecord('experiment_plans', id, experimentPlanSchema);
  }

  public listExperimentPlans(projectId: string): ExperimentPlan[] {
    return this.listRecords('experiment_plans', experimentPlanSchema, 'project_id = ?', [
      projectId,
    ]);
  }

  // --- 8. Experiment ---
  public saveExperiment(experiment: Experiment): Experiment {
    return this.saveRecord('experiments', experiment, experimentSchema, {
      plan_id: experiment.planId,
      run_id: experiment.runId,
      status: experiment.status,
    });
  }

  public getExperiment(id: string): Experiment | null {
    return this.getRecord('experiments', id, experimentSchema);
  }

  public listExperiments(runId: string): Experiment[] {
    return this.listRecords('experiments', experimentSchema, 'run_id = ?', [runId]);
  }

  // --- 9. ExperimentAttempt ---
  public saveExperimentAttempt(attempt: ExperimentAttempt): ExperimentAttempt {
    return this.saveRecord('experiment_attempts', attempt, experimentAttemptSchema, {
      experiment_id: attempt.experimentId,
      attempt_number: attempt.attemptNumber,
    });
  }

  public getExperimentAttempt(id: string): ExperimentAttempt | null {
    return this.getRecord('experiment_attempts', id, experimentAttemptSchema);
  }

  public listExperimentAttempts(experimentId: string): ExperimentAttempt[] {
    return this.listRecords('experiment_attempts', experimentAttemptSchema, 'experiment_id = ?', [
      experimentId,
    ]);
  }

  // --- 10. Observation ---
  public saveObservation(observation: Observation): Observation {
    return this.saveRecord('observations', observation, observationSchema, {
      run_id: observation.runId,
      source: observation.source,
      metric_name: observation.metricName,
      value: observation.value,
      captured_at: observation.capturedAt,
    });
  }

  public getObservation(id: string): Observation | null {
    return this.getRecord('observations', id, observationSchema);
  }

  public listObservations(runId: string): Observation[] {
    return this.listRecords('observations', observationSchema, 'run_id = ?', [runId]);
  }

  // --- 11. Invariant ---
  public saveInvariant(invariant: Invariant): Invariant {
    return this.saveRecord('invariants', invariant, invariantSchema, {
      project_id: invariant.projectId,
      name: invariant.name,
      severity: invariant.severity,
    });
  }

  public getInvariant(id: string): Invariant | null {
    return this.getRecord('invariants', id, invariantSchema);
  }

  public listInvariants(projectId: string): Invariant[] {
    return this.listRecords('invariants', invariantSchema, 'project_id = ?', [projectId]);
  }

  // --- 12. InvariantEvaluation ---
  public saveInvariantEvaluation(evaluation: InvariantEvaluation): InvariantEvaluation {
    return this.saveRecord('invariant_evaluations', evaluation, invariantEvaluationSchema, {
      run_id: evaluation.runId,
      invariant_id: evaluation.invariantId,
      sequence_number: evaluation.sequenceNumber,
    });
  }

  public getInvariantEvaluation(id: string): InvariantEvaluation | null {
    return this.getRecord('invariant_evaluations', id, invariantEvaluationSchema);
  }

  public listInvariantEvaluations(runId: string): InvariantEvaluation[] {
    return this.listRecords('invariant_evaluations', invariantEvaluationSchema, 'run_id = ?', [
      runId,
    ]);
  }

  // --- 13. Failure ---
  public saveFailure(failure: Failure): Failure {
    return this.saveRecord('failures', failure, failureSchema, {
      run_id: failure.runId,
      component: failure.component,
      error_type: failure.errorType,
    });
  }

  public getFailure(id: string): Failure | null {
    return this.getRecord('failures', id, failureSchema);
  }

  public listFailures(runId: string): Failure[] {
    return this.listRecords('failures', failureSchema, 'run_id = ?', [runId]);
  }

  // --- Phase 02 experiment journal ---
  public saveExperimentCampaign(campaign: ExperimentCampaignRecord): ExperimentCampaignRecord {
    assertPersistable(campaign.planJson);
    return this.transaction(() => {
      const existing = this.getExperimentCampaign(campaign.id);
      if (existing !== null) {
        if (
          existing.planDigest !== campaign.planDigest ||
          existing.runId !== campaign.runId ||
          existing.fixtureId !== campaign.fixtureId ||
          existing.variant !== campaign.variant ||
          existing.contractVersion !== campaign.contractVersion ||
          existing.fixtureRevision !== campaign.fixtureRevision
        ) {
          throw new Error('Experiment campaign identity conflicts with its persisted plan.');
        }
        return existing;
      }
      this.db
        .prepare(
          `INSERT INTO experiment_campaigns
            (id, run_id, fixture_id, variant, contract_version, fixture_revision,
             plan_digest, plan_json, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          campaign.id,
          campaign.runId,
          campaign.fixtureId,
          campaign.variant,
          campaign.contractVersion,
          campaign.fixtureRevision,
          campaign.planDigest,
          JSON.stringify(campaign.planJson),
          campaign.status,
          campaign.createdAt,
          campaign.updatedAt
        );
      return this.getExperimentCampaign(campaign.id)!;
    });
  }

  public getExperimentCampaign(id: string): ExperimentCampaignRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, run_id AS runId, fixture_id AS fixtureId, variant,
                contract_version AS contractVersion, fixture_revision AS fixtureRevision,
                plan_digest AS planDigest, plan_json AS planJson, status,
                created_at AS createdAt, updated_at AS updatedAt
         FROM experiment_campaigns WHERE id = ?`
      )
      .get(id) as
      | {
          id: string;
          runId: string;
          fixtureId: 'checkout';
          variant: 'reference' | 'seeded_teaching';
          contractVersion: string;
          fixtureRevision: string;
          planDigest: string;
          planJson: string;
          status: ExperimentCampaignStatus;
          createdAt: string;
          updatedAt: string;
        }
      | undefined;
    return row === undefined
      ? null
      : {
          ...row,
          planJson: parseStoredJsonObject(row.planJson),
        };
  }

  public getExperimentCampaignForRun(runId: string): ExperimentCampaignRecord | null {
    const row = this.db
      .prepare('SELECT id FROM experiment_campaigns WHERE run_id = ?')
      .get(runId) as { id: string } | undefined;
    return row === undefined ? null : this.getExperimentCampaign(row.id);
  }

  public updateExperimentCampaignStatus(
    campaignId: string,
    status: ExperimentCampaignStatus,
    updatedAt = new Date().toISOString()
  ): void {
    const result = this.db
      .prepare('UPDATE experiment_campaigns SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, updatedAt, campaignId);
    if (Number(result.changes) !== 1) {
      throw new Error(`Experiment campaign not found: ${campaignId}`);
    }
  }

  public saveExperimentCase(experimentCase: ExperimentCaseRecord): ExperimentCaseRecord {
    assertPersistable(experimentCase.planJson);
    return this.transaction(() => {
      const existing = this.getExperimentCase(experimentCase.experimentId);
      if (existing !== null) {
        if (
          existing.caseDigest !== experimentCase.caseDigest ||
          existing.campaignId !== experimentCase.campaignId
        ) {
          throw new Error('Experiment case identity conflicts with its persisted plan.');
        }
        return existing;
      }
      this.db
        .prepare(
          `INSERT INTO experiment_cases
            (experiment_id, campaign_id, run_id, case_digest, case_class, boundary_id,
             status, plan_json, active_attempt_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          experimentCase.experimentId,
          experimentCase.campaignId,
          experimentCase.runId,
          experimentCase.caseDigest,
          experimentCase.caseClass,
          experimentCase.boundaryId,
          experimentCase.status,
          JSON.stringify(experimentCase.planJson),
          experimentCase.activeAttemptId,
          experimentCase.createdAt,
          experimentCase.updatedAt
        );
      return this.getExperimentCase(experimentCase.experimentId)!;
    });
  }

  public getExperimentCase(experimentId: string): ExperimentCaseRecord | null {
    const row = this.db
      .prepare(
        `SELECT experiment_id AS experimentId, campaign_id AS campaignId, run_id AS runId,
                case_digest AS caseDigest, case_class AS caseClass, boundary_id AS boundaryId,
                status, plan_json AS planJson, active_attempt_id AS activeAttemptId,
                created_at AS createdAt, updated_at AS updatedAt
         FROM experiment_cases WHERE experiment_id = ?`
      )
      .get(experimentId) as
      | {
          experimentId: string;
          campaignId: string;
          runId: string;
          caseDigest: string;
          caseClass: ExperimentCaseRecord['caseClass'];
          boundaryId: string | null;
          status: ExperimentCaseStatus;
          planJson: string;
          activeAttemptId: string | null;
          createdAt: string;
          updatedAt: string;
        }
      | undefined;
    return row === undefined
      ? null
      : {
          ...row,
          planJson: parseStoredJsonObject(row.planJson),
        };
  }

  public getExperimentCaseByDigest(
    campaignId: string,
    caseDigest: string
  ): ExperimentCaseRecord | null {
    const row = this.db
      .prepare(
        'SELECT experiment_id AS experimentId FROM experiment_cases WHERE campaign_id = ? AND case_digest = ?'
      )
      .get(campaignId, caseDigest) as { experimentId: string } | undefined;
    return row === undefined ? null : this.getExperimentCase(row.experimentId);
  }

  public listExperimentCases(campaignId: string): ExperimentCaseRecord[] {
    const rows = this.db
      .prepare(
        `SELECT experiment_id AS experimentId FROM experiment_cases
         WHERE campaign_id = ? ORDER BY experiment_id COLLATE BINARY`
      )
      .all(campaignId) as { experimentId: string }[];
    return rows.flatMap((row) => {
      const experimentCase = this.getExperimentCase(row.experimentId);
      return experimentCase === null ? [] : [experimentCase];
    });
  }

  public beginExperimentCaseAttempt(input: {
    readonly experimentId: string;
    readonly ownerId: string;
    readonly attemptId?: string;
    readonly startedAt?: string;
    readonly forceTerminal?: boolean;
  }): ExperimentCaseAttemptRecord | null {
    const attemptId = input.attemptId ?? randomUUID();
    const startedAt = input.startedAt ?? new Date().toISOString();
    return this.transaction(() => {
      const experimentCase = this.getExperimentCase(input.experimentId);
      if (experimentCase === null) {
        throw new Error(`Experiment case not found: ${input.experimentId}`);
      }
      if (
        input.forceTerminal !== true &&
        (experimentCase.status === 'completed' ||
          experimentCase.status === 'inconclusive' ||
          experimentCase.status === 'unreachable' ||
          experimentCase.status === 'infrastructure_error')
      ) {
        return null;
      }
      if (experimentCase.activeAttemptId !== null) {
        const active = this.getExperimentCaseAttempt(experimentCase.activeAttemptId);
        if (active?.status === 'claimed') {
          throw new Error(`Experiment case is already claimed: ${input.experimentId}`);
        }
      }
      const latest = this.db
        .prepare(
          'SELECT COALESCE(MAX(attempt_number), 0) AS attemptNumber FROM experiment_case_attempts WHERE experiment_id = ?'
        )
        .get(input.experimentId) as { attemptNumber: number };
      const attemptNumber = Number(latest.attemptNumber) + 1;
      this.db
        .prepare(
          `INSERT INTO experiment_case_attempts
            (attempt_id, experiment_id, attempt_number, owner_id, status, outcome,
             started_at, finished_at, result_json, artifact_id, artifact_digest)
           VALUES (?, ?, ?, ?, 'claimed', NULL, ?, NULL, NULL, NULL, NULL)`
        )
        .run(attemptId, input.experimentId, attemptNumber, input.ownerId, startedAt);
      this.db
        .prepare(
          `UPDATE experiment_cases
           SET status = 'running', active_attempt_id = ?, updated_at = ?
           WHERE experiment_id = ?`
        )
        .run(attemptId, startedAt, input.experimentId);
      return this.getExperimentCaseAttempt(attemptId)!;
    });
  }

  public getExperimentCaseAttempt(attemptId: string): ExperimentCaseAttemptRecord | null {
    const row = this.db
      .prepare(
        `SELECT attempt_id AS attemptId, experiment_id AS experimentId,
                attempt_number AS attemptNumber, owner_id AS ownerId, status, outcome,
                started_at AS startedAt, finished_at AS finishedAt,
                result_json AS resultJson, artifact_id AS artifactId,
                artifact_digest AS artifactDigest
         FROM experiment_case_attempts WHERE attempt_id = ?`
      )
      .get(attemptId) as
      | {
          attemptId: string;
          experimentId: string;
          attemptNumber: number;
          ownerId: string;
          status: ExperimentCaseAttemptStatus;
          outcome: ExperimentResultOutcome | null;
          startedAt: string;
          finishedAt: string | null;
          resultJson: string | null;
          artifactId: string | null;
          artifactDigest: string | null;
        }
      | undefined;
    return row === undefined
      ? null
      : {
          ...row,
          attemptNumber: Number(row.attemptNumber),
          resultJson: row.resultJson === null ? null : parseStoredJsonObject(row.resultJson),
        };
  }

  public listExperimentCaseAttempts(experimentId: string): ExperimentCaseAttemptRecord[] {
    const rows = this.db
      .prepare(
        `SELECT attempt_id AS attemptId FROM experiment_case_attempts
         WHERE experiment_id = ? ORDER BY attempt_number ASC`
      )
      .all(experimentId) as { attemptId: string }[];
    return rows.flatMap((row) => {
      const attempt = this.getExperimentCaseAttempt(row.attemptId);
      return attempt === null ? [] : [attempt];
    });
  }

  public listClaimedExperimentCaseAttempts(runId: string): ExperimentCaseAttemptRecord[] {
    const rows = this.db
      .prepare(
        `SELECT attempts.attempt_id AS attemptId
         FROM experiment_case_attempts AS attempts
         JOIN experiment_cases AS cases ON cases.experiment_id = attempts.experiment_id
         WHERE cases.run_id = ? AND attempts.status = 'claimed'
         ORDER BY attempts.started_at ASC`
      )
      .all(runId) as { attemptId: string }[];
    return rows.flatMap((row) => {
      const attempt = this.getExperimentCaseAttempt(row.attemptId);
      return attempt === null ? [] : [attempt];
    });
  }

  public completeExperimentCaseAttempt(
    input: CompleteExperimentCaseAttemptInput
  ): ExperimentCaseAttemptRecord {
    assertPersistable(input.resultJson);
    for (const evaluation of input.evaluations) {
      assertPersistable(evaluation.payload);
    }
    return this.transaction(() => {
      const attempt = this.getExperimentCaseAttempt(input.attemptId);
      if (
        attempt === null ||
        attempt.experimentId !== input.experimentId ||
        attempt.ownerId !== input.ownerId ||
        attempt.status !== 'claimed'
      ) {
        throw new Error('Experiment attempt is not claimed by this worker.');
      }
      for (const evaluation of input.evaluations) {
        if (evaluation.attemptId !== input.attemptId) {
          throw new Error('Invariant evaluation belongs to a different experiment attempt.');
        }
        this.db
          .prepare(
            `INSERT INTO experiment_invariant_evaluations
              (evaluation_id, attempt_id, invariant_id, outcome, payload_json)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(
            evaluation.evaluationId,
            input.attemptId,
            evaluation.invariantId,
            evaluation.outcome,
            JSON.stringify(evaluation.payload)
          );
      }
      const caseUpdate = this.db
        .prepare(
          `UPDATE experiment_case_attempts
           SET status = ?, outcome = ?, finished_at = ?, result_json = ?,
               artifact_id = ?, artifact_digest = ?
           WHERE attempt_id = ?`
        )
        .run(
          input.status,
          input.outcome,
          input.finishedAt,
          JSON.stringify(input.resultJson),
          input.artifactId,
          input.artifactDigest,
          input.attemptId
        );
      const activeCaseUpdate = this.db
        .prepare(
          `UPDATE experiment_cases
           SET status = ?, active_attempt_id = NULL, updated_at = ?
           WHERE experiment_id = ? AND active_attempt_id = ?`
        )
        .run(input.finalCaseStatus, input.finishedAt, input.experimentId, input.attemptId);
      if (Number(caseUpdate.changes) !== 1) {
        throw new Error('Experiment case is not active for the completed attempt.');
      }
      if (Number(activeCaseUpdate.changes) !== 1) {
        throw new Error('Experiment case is not active for the completed attempt.');
      }
      return this.getExperimentCaseAttempt(input.attemptId)!;
    });
  }

  public interruptExperimentCaseAttempt(input: {
    readonly attemptId: string;
    readonly ownerId: string;
    readonly interruptedAt?: string;
    readonly resultJson: Record<string, unknown>;
  }): ExperimentCaseAttemptRecord {
    assertPersistable(input.resultJson);
    const interruptedAt = input.interruptedAt ?? new Date().toISOString();
    return this.transaction(() => {
      const attempt = this.getExperimentCaseAttempt(input.attemptId);
      if (attempt === null || attempt.ownerId !== input.ownerId || attempt.status !== 'claimed') {
        throw new Error('Experiment attempt cannot be marked interrupted by this worker.');
      }
      const caseUpdate = this.db
        .prepare(
          `UPDATE experiment_case_attempts
           SET status = 'interrupted', outcome = 'inconclusive', finished_at = ?, result_json = ?
           WHERE attempt_id = ?`
        )
        .run(interruptedAt, JSON.stringify(input.resultJson), input.attemptId);
      const activeCaseUpdate = this.db
        .prepare(
          `UPDATE experiment_cases
           SET status = 'planned', active_attempt_id = NULL, updated_at = ?
           WHERE experiment_id = ? AND active_attempt_id = ?`
        )
        .run(interruptedAt, attempt.experimentId, input.attemptId);
      if (Number(caseUpdate.changes) !== 1) {
        throw new Error('Experiment case is not active for the interrupted attempt.');
      }
      if (Number(activeCaseUpdate.changes) !== 1) {
        throw new Error('Experiment case is not active for the interrupted attempt.');
      }
      return this.getExperimentCaseAttempt(input.attemptId)!;
    });
  }

  public appendExperimentCaseEvent(
    input: AppendExperimentCaseEventInput
  ): ExperimentCaseEventRecord {
    assertPersistable(input.payload);
    return this.transaction(() => {
      const existing = this.db
        .prepare(
          `SELECT event_id AS eventId, attempt_id AS attemptId,
                  sequence_number AS sequenceNumber, occurred_at AS occurredAt,
                  event_type AS eventType, payload_json AS payload
           FROM experiment_case_events WHERE event_id = ?`
        )
        .get(input.eventId) as
        | {
            eventId: string;
            attemptId: string;
            sequenceNumber: number;
            occurredAt: string;
            eventType: string;
            payload: string;
          }
        | undefined;
      if (existing !== undefined) {
        if (existing.attemptId !== input.attemptId || existing.eventType !== input.eventType) {
          throw new Error('Experiment event identity conflicts with an existing event.');
        }
        return {
          ...existing,
          sequenceNumber: Number(existing.sequenceNumber),
          payload: parseStoredJsonObject(existing.payload),
        };
      }
      const sequence = this.db
        .prepare(
          'SELECT COALESCE(MAX(sequence_number), -1) + 1 AS sequenceNumber FROM experiment_case_events WHERE attempt_id = ?'
        )
        .get(input.attemptId) as { sequenceNumber: number };
      const sequenceNumber = Number(sequence.sequenceNumber);
      this.db
        .prepare(
          `INSERT INTO experiment_case_events
            (event_id, attempt_id, sequence_number, occurred_at, event_type, payload_json)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.eventId,
          input.attemptId,
          sequenceNumber,
          input.occurredAt,
          input.eventType,
          JSON.stringify(input.payload)
        );
      return {
        eventId: input.eventId,
        attemptId: input.attemptId,
        sequenceNumber,
        occurredAt: input.occurredAt,
        eventType: input.eventType,
        payload: input.payload,
      };
    });
  }

  public listExperimentCaseEvents(attemptId: string): ExperimentCaseEventRecord[] {
    const rows = this.db
      .prepare(
        `SELECT event_id AS eventId, attempt_id AS attemptId,
                sequence_number AS sequenceNumber, occurred_at AS occurredAt,
                event_type AS eventType, payload_json AS payload
         FROM experiment_case_events WHERE attempt_id = ? ORDER BY sequence_number ASC`
      )
      .all(attemptId) as {
      eventId: string;
      attemptId: string;
      sequenceNumber: number;
      occurredAt: string;
      eventType: string;
      payload: string;
    }[];
    return rows.map((row) => ({
      ...row,
      sequenceNumber: Number(row.sequenceNumber),
      payload: parseStoredJsonObject(row.payload),
    }));
  }

  public registerExperimentOwnedProcess(input: {
    readonly attemptId: string;
    readonly pid: number;
    readonly ownerToken: string;
    readonly executablePath: string;
    readonly startedAt?: string;
  }): ExperimentOwnedProcessRecord {
    const startedAt = input.startedAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO experiment_owned_processes
          (attempt_id, pid, owner_token, executable_path, started_at, stopped_at)
         VALUES (?, ?, ?, ?, ?, NULL)`
      )
      .run(input.attemptId, input.pid, input.ownerToken, input.executablePath, startedAt);
    return {
      attemptId: input.attemptId,
      pid: input.pid,
      ownerToken: input.ownerToken,
      executablePath: input.executablePath,
      startedAt,
      stoppedAt: null,
    };
  }

  public markExperimentOwnedProcessStopped(
    attemptId: string,
    pid: number,
    stoppedAt = new Date().toISOString()
  ): void {
    this.db
      .prepare(
        'UPDATE experiment_owned_processes SET stopped_at = ? WHERE attempt_id = ? AND pid = ? AND stopped_at IS NULL'
      )
      .run(stoppedAt, attemptId, pid);
  }

  public listActiveExperimentOwnedProcesses(runId: string): ExperimentOwnedProcessRecord[] {
    const rowSchema = z.strictObject({
      attemptId: z.string(),
      pid: z.number().int().positive(),
      ownerToken: z.string(),
      executablePath: z.string(),
      startedAt: z.string(),
      stoppedAt: z.string().nullable(),
    });
    return this.db
      .prepare(
        `SELECT processes.attempt_id AS attemptId, processes.pid,
                processes.owner_token AS ownerToken, processes.executable_path AS executablePath,
                processes.started_at AS startedAt, processes.stopped_at AS stoppedAt
         FROM experiment_owned_processes AS processes
         JOIN experiment_case_attempts AS attempts ON attempts.attempt_id = processes.attempt_id
         JOIN experiment_cases AS cases ON cases.experiment_id = attempts.experiment_id
         WHERE cases.run_id = ? AND processes.stopped_at IS NULL
         ORDER BY processes.started_at ASC`
      )
      .all(runId)
      .map((row) => rowSchema.parse({ ...row, pid: Number(row.pid) }));
  }

  public listExperimentInvariantEvaluations(
    campaignId: string
  ): ExperimentInvariantEvaluationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT evaluations.evaluation_id AS evaluationId,
                evaluations.attempt_id AS attemptId, evaluations.invariant_id AS invariantId,
                evaluations.outcome, evaluations.payload_json AS payload
         FROM experiment_invariant_evaluations AS evaluations
         JOIN experiment_case_attempts AS attempts ON attempts.attempt_id = evaluations.attempt_id
         JOIN experiment_cases AS cases ON cases.experiment_id = attempts.experiment_id
         WHERE cases.campaign_id = ?
         ORDER BY attempts.started_at ASC, evaluations.invariant_id COLLATE BINARY`
      )
      .all(campaignId) as {
      evaluationId: string;
      attemptId: string;
      invariantId: string;
      outcome: ExperimentInvariantEvaluationRecord['outcome'];
      payload: string;
    }[];
    return rows.map((row) => ({ ...row, payload: parseStoredJsonObject(row.payload) }));
  }

  public saveExperimentFailureGroup(group: ExperimentFailureGroupRecord): void {
    assertPersistable(group.payload);
    this.db
      .prepare(
        `INSERT INTO experiment_failure_groups
          (campaign_id, fingerprint, failure_kind, invariant_id, first_observed_at,
           most_recently_observed_at, attempt_count, violation_count, reproduction_rate,
           classification, evidence_quality, source_revision, payload_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(campaign_id, fingerprint) DO UPDATE SET
           failure_kind = excluded.failure_kind,
           invariant_id = excluded.invariant_id,
           first_observed_at = excluded.first_observed_at,
           most_recently_observed_at = excluded.most_recently_observed_at,
           attempt_count = excluded.attempt_count,
           violation_count = excluded.violation_count,
           reproduction_rate = excluded.reproduction_rate,
           classification = excluded.classification,
           evidence_quality = excluded.evidence_quality,
           source_revision = excluded.source_revision,
           payload_json = excluded.payload_json`
      )
      .run(
        group.campaignId,
        group.fingerprint,
        group.failureKind,
        group.invariantId,
        group.firstObservedAt,
        group.mostRecentlyObservedAt,
        group.attemptCount,
        group.violationCount,
        group.reproductionRate,
        group.classification,
        group.evidenceQuality,
        group.sourceRevision,
        JSON.stringify(group.payload)
      );
  }

  public listExperimentFailureGroups(campaignId: string): ExperimentFailureGroupRecord[] {
    const rows = this.db
      .prepare(
        `SELECT fingerprint, campaign_id AS campaignId, failure_kind AS failureKind,
                invariant_id AS invariantId, first_observed_at AS firstObservedAt,
                most_recently_observed_at AS mostRecentlyObservedAt,
                attempt_count AS attemptCount, violation_count AS violationCount,
                reproduction_rate AS reproductionRate, classification,
                evidence_quality AS evidenceQuality, source_revision AS sourceRevision,
                payload_json AS payload
         FROM experiment_failure_groups WHERE campaign_id = ?
         ORDER BY failure_kind COLLATE BINARY, invariant_id COLLATE BINARY, fingerprint COLLATE BINARY`
      )
      .all(campaignId) as (Omit<ExperimentFailureGroupRecord, 'payload'> & { payload: string })[];
    return rows.map((row) => ({
      ...row,
      attemptCount: Number(row.attemptCount),
      violationCount: Number(row.violationCount),
      reproductionRate: Number(row.reproductionRate),
      payload: parseStoredJsonObject(row.payload),
    }));
  }

  // --- 14. RepairCandidate ---
  public saveRepairCandidate(candidate: RepairCandidate): RepairCandidate {
    return this.saveRecord('repair_candidates', candidate, repairCandidateSchema, {
      failure_id: candidate.failureId,
      run_id: candidate.runId,
      status: candidate.status,
      confidence_score: candidate.confidenceScore,
      agent_id: candidate.agentId,
    });
  }

  public getRepairCandidate(id: string): RepairCandidate | null {
    return this.getRecord('repair_candidates', id, repairCandidateSchema);
  }

  public listRepairCandidates(runId: string): RepairCandidate[] {
    return this.listRecords('repair_candidates', repairCandidateSchema, 'run_id = ?', [runId]);
  }

  // --- 15. QualityAnalysis ---
  public saveQualityAnalysis(analysis: QualityAnalysis): QualityAnalysis {
    return this.saveRecord('quality_analyses', analysis, qualityAnalysisSchema, {
      project_id: analysis.projectId,
      run_id: analysis.runId,
      sonar_project_key: analysis.sonarProjectKey,
      application_status: analysis.applicationStatus,
    });
  }

  public getQualityAnalysis(id: string): QualityAnalysis | null {
    return this.getRecord('quality_analyses', id, qualityAnalysisSchema);
  }

  public listQualityAnalyses(projectId: string): QualityAnalysis[] {
    return this.listRecords('quality_analyses', qualityAnalysisSchema, 'project_id = ?', [
      projectId,
    ]);
  }

  // --- 16. VerificationResult ---
  public saveVerificationResult(result: VerificationResult): VerificationResult {
    return this.saveRecord('verification_results', result, verificationResultSchema, {
      repair_candidate_id: result.repairCandidateId,
      run_id: result.runId,
    });
  }

  public getVerificationResult(id: string): VerificationResult | null {
    return this.getRecord('verification_results', id, verificationResultSchema);
  }

  public listVerificationResults(runId: string): VerificationResult[] {
    return this.listRecords('verification_results', verificationResultSchema, 'run_id = ?', [
      runId,
    ]);
  }

  // --- 17. Artifact ---
  public saveArtifact(artifact: Artifact): Artifact {
    return this.saveRecord('artifacts', artifact, artifactSchema, {
      run_id: artifact.runId,
      version: artifact.version,
      name: artifact.name,
      content_type: artifact.contentType,
      size_bytes: artifact.sizeBytes,
      digest_sha256: artifact.digestSha256,
      logical_reference: artifact.logicalReference,
    });
  }

  public getArtifact(id: string): Artifact | null {
    return this.getRecord('artifacts', id, artifactSchema);
  }

  public listArtifacts(runId: string): Artifact[] {
    return this.listRecords('artifacts', artifactSchema, 'run_id = ?', [runId]);
  }

  public beginNotificationDelivery(input: {
    readonly runId: string;
    readonly channelId: string;
    readonly reportDigest: string;
    readonly recipientMasked: string;
    readonly payloadSha256: string;
    readonly now?: string;
  }): NotificationDeliveryStart {
    const now = input.now ?? new Date().toISOString();
    const requested = notificationDeliverySchema.parse({
      runId: input.runId,
      channelId: input.channelId,
      reportDigest: input.reportDigest,
      status: 'sending',
      recipientMasked: input.recipientMasked,
      payloadSha256: input.payloadSha256,
      createdAt: now,
      updatedAt: now,
    });
    return this.transaction(() => {
      const existing = this.getNotificationDelivery(
        requested.runId,
        requested.channelId,
        requested.reportDigest
      );
      if (existing !== null) {
        if (existing.status === 'sent') return { disposition: 'sent', delivery: existing };
        if (existing.status === 'failed') return { disposition: 'failed', delivery: existing };
        return { disposition: 'ambiguous', delivery: existing };
      }

      this.db
        .prepare(
          `INSERT INTO notification_deliveries
            (run_id, channel_id, report_digest, status, recipient_masked, payload_sha256,
             error_code, created_at, updated_at, sent_at, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          requested.runId,
          requested.channelId,
          requested.reportDigest,
          requested.status,
          requested.recipientMasked,
          requested.payloadSha256,
          null,
          requested.createdAt,
          requested.updatedAt,
          null,
          JSON.stringify(requested)
        );
      return { disposition: 'started', delivery: requested };
    });
  }

  public completeNotificationDelivery(input: {
    readonly runId: string;
    readonly channelId: string;
    readonly reportDigest: string;
    readonly status: Extract<NotificationDeliveryStatus, 'sent' | 'failed'>;
    readonly errorCode?: string;
    readonly updatedAt?: string;
  }): NotificationDelivery {
    return this.transaction(() => {
      const existing = this.getNotificationDelivery(
        input.runId,
        input.channelId,
        input.reportDigest
      );
      if (existing === null) throw new Error('Notification delivery was not started.');
      if (existing.status === input.status) return existing;
      if (existing.status !== 'sending') {
        throw new Error(
          `Cannot change notification delivery from ${existing.status} to ${input.status}.`
        );
      }
      const updatedAt = input.updatedAt ?? new Date().toISOString();
      const delivery = notificationDeliverySchema.parse({
        ...existing,
        status: input.status,
        updatedAt,
        ...(input.status === 'sent'
          ? { sentAt: updatedAt }
          : { errorCode: input.errorCode ?? 'delivery_failed' }),
      });
      this.db
        .prepare(
          `UPDATE notification_deliveries
           SET status = ?, error_code = ?, updated_at = ?, sent_at = ?, payload_json = ?
           WHERE run_id = ? AND channel_id = ? AND report_digest = ? AND status = 'sending'`
        )
        .run(
          delivery.status,
          delivery.errorCode ?? null,
          delivery.updatedAt,
          delivery.sentAt ?? null,
          JSON.stringify(delivery),
          delivery.runId,
          delivery.channelId,
          delivery.reportDigest
        );
      return delivery;
    });
  }

  public getNotificationDelivery(
    runId: string,
    channelId: string,
    reportDigest: string
  ): NotificationDelivery | null {
    const row = this.db
      .prepare(
        `SELECT payload_json FROM notification_deliveries
         WHERE run_id = ? AND channel_id = ? AND report_digest = ?`
      )
      .get(runId, channelId, reportDigest) as { payload_json: string } | undefined;
    return row === undefined
      ? null
      : notificationDeliverySchema.parse(JSON.parse(row.payload_json));
  }

  public listNotificationDeliveries(runId: string): NotificationDelivery[] {
    const rows = this.db
      .prepare(
        `SELECT payload_json FROM notification_deliveries
         WHERE run_id = ? ORDER BY created_at, channel_id, report_digest`
      )
      .all(runId) as { payload_json: string }[];
    return rows.map((row) => notificationDeliverySchema.parse(JSON.parse(row.payload_json)));
  }

  // --- 18. ExternalOperation ---
  public saveExternalOperation(operation: ExternalOperation): ExternalOperation {
    return this.saveRecord('external_operations', operation, externalOperationSchema, {
      run_id: operation.runId,
      logical_key: operation.logicalKey,
      attempt_number: operation.attemptNumber,
      service_name: operation.serviceName,
      operation_name: operation.operationName,
      status: operation.status,
    });
  }

  public getExternalOperation(id: string): ExternalOperation | null {
    return this.getRecord('external_operations', id, externalOperationSchema);
  }

  public listExternalOperations(runId: string): ExternalOperation[] {
    return this.listRecords(
      'external_operations',
      externalOperationSchema,
      'run_id = ? ORDER BY logical_key, attempt_number',
      [runId]
    );
  }

  public getLatestExternalOperation(runId: string, logicalKey: string): ExternalOperation | null {
    const stmt = this.db.prepare(
      'SELECT payload_json FROM external_operations WHERE run_id = ? AND logical_key = ? ORDER BY attempt_number DESC LIMIT 1'
    );
    const row = stmt.get(runId, logicalKey) as { payload_json: string } | undefined;
    if (!row) return null;
    return externalOperationSchema.parse(JSON.parse(row.payload_json));
  }

  public beginExternalOperation(
    operation: ExternalOperation,
    now = new Date().toISOString()
  ): ExternalOperationStart {
    const requested = externalOperationSchema.parse(operation);
    if (requested.status !== 'planned') {
      throw new Error('beginExternalOperation requires a planned external operation');
    }

    return this.transaction(() => {
      const existing = this.getLatestExternalOperation(requested.runId, requested.logicalKey);
      if (existing) {
        if (existing.status === 'completed' || existing.status === 'reconciled') {
          return { disposition: 'already_completed', operation: existing };
        }
        if (existing.status === 'started') {
          const ambiguous = externalOperationSchema.parse({
            ...existing,
            status: 'unknown',
            updatedAt: now,
          });
          this.updateExternalOperationRecord(ambiguous);
          return { disposition: 'ambiguous', operation: ambiguous };
        }
        if (existing.status === 'interrupted' || existing.status === 'unknown') {
          return { disposition: 'ambiguous', operation: existing };
        }
        if (existing.status === 'skipped_with_reason') {
          return { disposition: 'skipped', operation: existing };
        }
        if (existing.status === 'planned') {
          const started = externalOperationSchema.parse({
            ...existing,
            status: 'started',
            updatedAt: now,
          });
          this.updateExternalOperationRecord(started);
          return { disposition: 'started', operation: started };
        }
      }

      const started = externalOperationSchema.parse({
        ...requested,
        id: randomUUID(),
        createdAt: now,
        updatedAt: undefined,
        status: 'started',
        attemptNumber: existing ? existing.attemptNumber + 1 : 1,
      });
      this.saveExternalOperation(started);
      return { disposition: 'started', operation: started };
    });
  }

  public transitionExternalOperation(
    operationId: string,
    status: ExternalOperation['status'],
    updates: Partial<
      Pick<ExternalOperation, 'skipReason' | 'failureDetails' | 'evidenceReferences' | 'payload'>
    > = {},
    now = new Date().toISOString()
  ): ExternalOperation {
    return this.transaction(() => {
      const current = this.getExternalOperation(operationId);
      if (!current) {
        throw new Error(`External operation not found: ${operationId}`);
      }
      transitionExternalOperationStatus(current.status, status);
      const next = externalOperationSchema.parse({
        ...current,
        ...updates,
        status,
        updatedAt: now,
      });
      this.updateExternalOperationRecord(next);
      return next;
    });
  }

  private updateExternalOperationRecord(operation: ExternalOperation): void {
    assertPersistable(operation);
    const stmt = this.db.prepare(
      'UPDATE external_operations SET status = ?, updated_at = ?, payload_json = ? WHERE id = ?'
    );
    const result = stmt.run(
      operation.status,
      operation.updatedAt ?? operation.createdAt,
      JSON.stringify(operation),
      operation.id
    );
    if (Number(result.changes) !== 1) {
      throw new Error(`External operation update did not affect exactly one row: ${operation.id}`);
    }
  }

  public acquireWorkerLease(options: AcquireWorkerLeaseOptions): AcquiredWorkerLease | null {
    this.validateLeaseOptions(options);
    return this.transaction(() => {
      const now = new Date(options.now ?? new Date().toISOString());
      const nowIso = now.toISOString();
      const existing = this.db
        .prepare('SELECT owner_id, fencing_token, expires_at FROM worker_leases WHERE run_id = ?')
        .get(options.runId) as
        { owner_id: string; fencing_token: number; expires_at: string } | undefined;
      if (existing && Date.parse(existing.expires_at) > now.getTime()) {
        return null;
      }

      const fencingToken = (existing?.fencing_token ?? 0) + 1;
      const expiresAt = new Date(now.getTime() + options.leaseDurationMs).toISOString();
      this.db
        .prepare(
          `INSERT INTO worker_leases (run_id, owner_id, fencing_token, expires_at, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(run_id) DO UPDATE SET
             owner_id = excluded.owner_id,
             fencing_token = excluded.fencing_token,
             expires_at = excluded.expires_at,
             updated_at = excluded.updated_at`
        )
        .run(options.runId, options.ownerId, fencingToken, expiresAt, nowIso);

      return {
        runId: options.runId,
        ownerId: options.ownerId,
        fencingToken,
        expiresAt,
        updatedAt: nowIso,
        previousOwnerId: existing?.owner_id ?? null,
        previousFencingToken: existing?.fencing_token ?? null,
        previousLeaseExpiresAt: existing?.expires_at ?? null,
        previousLeaseExpired:
          existing !== undefined && Date.parse(existing.expires_at) <= now.getTime(),
      };
    });
  }

  public getWorkerLease(runId: string): WorkerLease | null {
    const row = this.db
      .prepare(
        `SELECT run_id AS runId, owner_id AS ownerId, fencing_token AS fencingToken,
                expires_at AS expiresAt, updated_at AS updatedAt
         FROM worker_leases WHERE run_id = ?`
      )
      .get(runId) as WorkerLease | undefined;
    if (row === undefined) return null;
    return {
      ...row,
      fencingToken: Number(row.fencingToken),
    };
  }

  public renewWorkerLease(token: WorkerLeaseToken): WorkerLease {
    this.validateLeaseOptions(token);
    return this.transaction(() => {
      const now = new Date(token.now ?? new Date().toISOString());
      const nowIso = now.toISOString();
      this.assertWorkerLease(token.runId, token.ownerId, token.fencingToken, nowIso);
      const expiresAt = new Date(now.getTime() + token.leaseDurationMs).toISOString();
      this.db
        .prepare('UPDATE worker_leases SET expires_at = ?, updated_at = ? WHERE run_id = ?')
        .run(expiresAt, nowIso, token.runId);
      return {
        runId: token.runId,
        ownerId: token.ownerId,
        fencingToken: token.fencingToken,
        expiresAt,
        updatedAt: nowIso,
      };
    });
  }

  public assertWorkerLease(
    runId: string,
    ownerId: string,
    fencingToken: number,
    now = new Date().toISOString()
  ): void {
    if (
      !Number.isSafeInteger(fencingToken) ||
      fencingToken < 1 ||
      !Number.isFinite(Date.parse(now))
    ) {
      throw new Error('Worker lease token or timestamp is invalid');
    }
    const row = this.db
      .prepare('SELECT owner_id, fencing_token, expires_at FROM worker_leases WHERE run_id = ?')
      .get(runId) as { owner_id: string; fencing_token: number; expires_at: string } | undefined;
    if (
      !row ||
      row.owner_id !== ownerId ||
      row.fencing_token !== fencingToken ||
      Date.parse(row.expires_at) <= Date.parse(now)
    ) {
      throw new Error(`Worker lease is expired or fenced for run ${runId}`);
    }
  }

  public releaseWorkerLease(
    runId: string,
    ownerId: string,
    fencingToken: number,
    now = new Date().toISOString()
  ): void {
    if (
      !Number.isSafeInteger(fencingToken) ||
      fencingToken < 1 ||
      !Number.isFinite(Date.parse(now))
    ) {
      throw new Error('Worker lease token or timestamp is invalid');
    }
    this.transaction(() => {
      const row = this.db
        .prepare('SELECT owner_id, fencing_token FROM worker_leases WHERE run_id = ?')
        .get(runId) as { owner_id: string; fencing_token: number } | undefined;
      if (!row || row.owner_id !== ownerId || row.fencing_token !== fencingToken) {
        throw new Error(`Worker lease is fenced for run ${runId}`);
      }
      this.db
        .prepare('UPDATE worker_leases SET expires_at = ?, updated_at = ? WHERE run_id = ?')
        .run(now, now, runId);
    });
  }

  public revokeWorkerLeaseForDeadOwner(input: {
    readonly runId: string;
    readonly expectedOwnerId: string;
    readonly expectedFencingToken: number;
    readonly reason: string;
  }): WorkerLease {
    if (
      !input.runId.trim() ||
      !input.expectedOwnerId.trim() ||
      !Number.isSafeInteger(input.expectedFencingToken) ||
      input.expectedFencingToken < 1 ||
      !input.reason.trim()
    ) {
      throw new Error('Worker lease revocation requires a run, owner, token, and reason.');
    }
    return this.transaction(() => {
      const run = this.getRun(input.runId);
      if (run === null) {
        throw new Error(`Run was not found for worker lease revocation: ${input.runId}`);
      }
      const current = this.db
        .prepare(
          `SELECT owner_id AS ownerId, fencing_token AS fencingToken
           FROM worker_leases WHERE run_id = ?`
        )
        .get(input.runId) as { ownerId: string; fencingToken: number } | undefined;
      if (
        current === undefined ||
        current.ownerId !== input.expectedOwnerId ||
        Number(current.fencingToken) !== input.expectedFencingToken
      ) {
        throw new Error(`Worker lease owner or fencing token changed for run ${input.runId}.`);
      }

      const now = new Date().toISOString();
      const updated = this.db
        .prepare(
          `UPDATE worker_leases SET expires_at = ?, updated_at = ?
           WHERE run_id = ? AND owner_id = ? AND fencing_token = ?`
        )
        .run(now, now, input.runId, input.expectedOwnerId, input.expectedFencingToken);
      if (Number(updated.changes) !== 1) {
        throw new Error(`Worker lease revocation was fenced for run ${input.runId}.`);
      }
      const latest = this.db
        .prepare(
          'SELECT sequence_number FROM run_events WHERE run_id = ? ORDER BY sequence_number DESC LIMIT 1'
        )
        .get(run.id) as { sequence_number: number } | undefined;
      const event: RunEvent = {
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: now,
        correlationId: run.correlationId,
        runId: run.id,
        sequenceNumber: (latest?.sequence_number ?? -1) + 1,
        eventType: 'worker.lease_revoked_by_supervisor',
        payload: {
          ownerId: input.expectedOwnerId,
          fencingToken: input.expectedFencingToken,
          reason: input.reason,
        },
        sourceRevision: run.sourceRevision,
        configurationHash: run.configurationHash,
        executionMode: run.executionMode,
        attemptNumber: run.attemptNumber,
        evidenceReferences: [],
      };
      this.saveRecord('run_events', event, runEventSchema, {
        run_id: event.runId,
        sequence_number: event.sequenceNumber,
        event_type: event.eventType,
        agent_id: null,
        operation_id: null,
      });
      return {
        runId: input.runId,
        ownerId: input.expectedOwnerId,
        fencingToken: input.expectedFencingToken,
        expiresAt: now,
        updatedAt: now,
      };
    });
  }

  private validateLeaseOptions(options: AcquireWorkerLeaseOptions): void {
    if (!options.runId.trim() || !options.ownerId.trim()) {
      throw new Error('Worker lease runId and ownerId must be non-empty');
    }
    if (!Number.isSafeInteger(options.leaseDurationMs) || options.leaseDurationMs < 1) {
      throw new Error('Worker lease duration must be a positive safe integer');
    }
    if (options.now && !Number.isFinite(Date.parse(options.now))) {
      throw new Error('Worker lease timestamp must be an ISO-compatible date');
    }
  }

  // --- 19. RunEvent ---
  public saveRunEvent(event: RunEvent): RunEvent {
    const validated = runEventSchema.parse(event);

    return this.transaction(() => {
      const latestStmt = this.db.prepare(
        'SELECT sequence_number FROM run_events WHERE run_id = ? ORDER BY sequence_number DESC LIMIT 1'
      );
      const lastRow = latestStmt.get(validated.runId) as { sequence_number: number } | undefined;
      if (lastRow && validated.sequenceNumber <= lastRow.sequence_number) {
        throw new Error(
          `Run event sequence number ${validated.sequenceNumber} is not strictly greater than last persisted sequence number ${lastRow.sequence_number} for run ${validated.runId}`
        );
      }

      return this.saveRecord('run_events', validated, runEventSchema, {
        run_id: validated.runId,
        sequence_number: validated.sequenceNumber,
        event_type: validated.eventType,
        agent_id: validated.agentId ?? null,
        operation_id: validated.operationId ?? null,
      });
    });
  }

  public getRunEvent(id: string): RunEvent | null {
    return this.getRecord('run_events', id, runEventSchema);
  }

  public listRunEvents(runId: string): RunEvent[] {
    return this.listRecords(
      'run_events',
      runEventSchema,
      'run_id = ? ORDER BY sequence_number ASC',
      [runId]
    );
  }

  public createRecoveryReceipt(receipt: RecoveryReceipt): RecoveryReceipt {
    const validated = recoveryReceiptSchema.parse(receipt);
    assertPersistable(validated);
    this.db
      .prepare(
        `INSERT INTO recovery_receipts (
          id, run_id, workflow_kind, previous_owner_id, previous_fencing_token,
          previous_lease_expires_at, new_owner_id, new_fencing_token,
          resumed_from_checkpoint_id, completed_steps_skipped_json,
          steps_executed_after_resume_json, resumed_at, completed_at, outcome
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        validated.id,
        validated.runId,
        validated.workflowKind,
        validated.previousOwnerId,
        validated.previousFencingToken,
        validated.previousLeaseExpiresAt,
        validated.newOwnerId,
        validated.newFencingToken,
        validated.resumedFromCheckpointId,
        JSON.stringify(validated.completedStepsSkipped),
        JSON.stringify(validated.stepsExecutedAfterResume),
        validated.resumedAt,
        validated.completedAt,
        validated.outcome
      );
    return validated;
  }

  public completeRecoveryReceipt(
    receiptId: string,
    completion: {
      readonly completedAt: string;
      readonly outcome: NonNullable<RecoveryReceipt['outcome']>;
      readonly stepsExecutedAfterResume: string[];
    }
  ): RecoveryReceipt {
    return this.transaction(() => {
      const current = this.getRecoveryReceipt(receiptId);
      if (current === null) {
        throw new Error(`Recovery receipt was not found: ${receiptId}`);
      }
      if (current.completedAt !== null || current.outcome !== null) {
        throw new Error(`Recovery receipt is already complete: ${receiptId}`);
      }
      const updated = recoveryReceiptSchema.parse({ ...current, ...completion });
      assertPersistable(updated);
      const result = this.db
        .prepare(
          `UPDATE recovery_receipts
           SET steps_executed_after_resume_json = ?, completed_at = ?, outcome = ?
           WHERE id = ? AND completed_at IS NULL AND outcome IS NULL`
        )
        .run(
          JSON.stringify(updated.stepsExecutedAfterResume),
          updated.completedAt,
          updated.outcome,
          receiptId
        );
      if (Number(result.changes) !== 1) {
        throw new Error(`Recovery receipt could not be completed: ${receiptId}`);
      }
      return updated;
    });
  }

  public listRecoveryReceipts(runId: string): RecoveryReceipt[] {
    const rows = this.db
      .prepare(
        `SELECT id, run_id AS runId, workflow_kind AS workflowKind,
                previous_owner_id AS previousOwnerId,
                previous_fencing_token AS previousFencingToken,
                previous_lease_expires_at AS previousLeaseExpiresAt,
                new_owner_id AS newOwnerId, new_fencing_token AS newFencingToken,
                resumed_from_checkpoint_id AS resumedFromCheckpointId,
                completed_steps_skipped_json AS completedStepsSkippedJson,
                steps_executed_after_resume_json AS stepsExecutedAfterResumeJson,
                resumed_at AS resumedAt, completed_at AS completedAt, outcome
         FROM recovery_receipts WHERE run_id = ? ORDER BY resumed_at, id`
      )
      .all(runId) as {
      id: string;
      runId: string;
      workflowKind: RecoveryReceipt['workflowKind'];
      previousOwnerId: string | null;
      previousFencingToken: number | null;
      previousLeaseExpiresAt: string | null;
      newOwnerId: string;
      newFencingToken: number;
      resumedFromCheckpointId: string | null;
      completedStepsSkippedJson: string;
      stepsExecutedAfterResumeJson: string;
      resumedAt: string;
      completedAt: string | null;
      outcome: RecoveryReceipt['outcome'];
    }[];
    return rows.map((row) =>
      recoveryReceiptSchema.parse({
        id: row.id,
        runId: row.runId,
        workflowKind: row.workflowKind,
        previousOwnerId: row.previousOwnerId,
        previousFencingToken:
          row.previousFencingToken === null ? null : Number(row.previousFencingToken),
        previousLeaseExpiresAt: row.previousLeaseExpiresAt,
        newOwnerId: row.newOwnerId,
        newFencingToken: Number(row.newFencingToken),
        resumedFromCheckpointId: row.resumedFromCheckpointId,
        completedStepsSkipped: JSON.parse(row.completedStepsSkippedJson) as string[],
        stepsExecutedAfterResume: JSON.parse(row.stepsExecutedAfterResumeJson) as string[],
        resumedAt: row.resumedAt,
        completedAt: row.completedAt,
        outcome: row.outcome,
      })
    );
  }

  private getRecoveryReceipt(id: string): RecoveryReceipt | null {
    const row = this.db.prepare('SELECT run_id FROM recovery_receipts WHERE id = ?').get(id) as
      { run_id: string } | undefined;
    return row === undefined
      ? null
      : (this.listRecoveryReceipts(row.run_id).find((receipt) => receipt.id === id) ?? null);
  }

  public createSupervisedCampaign(input: SupervisedCampaignRecord): SupervisedCampaignRecord {
    const campaign = supervisedCampaignRecordSchema.parse(input);
    assertPersistable(campaign);
    return this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO supervised_campaigns (
            id, created_at, updated_at, status, execution_mode, config_json, config_digest,
            supervisor_owner_id, supervisor_fencing_token, started_at, ended_at, end_reason
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          campaign.id,
          campaign.createdAt,
          campaign.updatedAt,
          campaign.status,
          campaign.executionMode,
          JSON.stringify(campaign.configJson),
          campaign.configDigest,
          campaign.supervisorOwnerId,
          campaign.supervisorFencingToken,
          campaign.startedAt,
          campaign.endedAt,
          campaign.endReason
        );
      return campaign;
    });
  }

  public getSupervisedCampaign(id: string): SupervisedCampaignRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, created_at AS createdAt, updated_at AS updatedAt, status,
                execution_mode AS executionMode, config_json AS configJson,
                config_digest AS configDigest, supervisor_owner_id AS supervisorOwnerId,
                supervisor_fencing_token AS supervisorFencingToken, started_at AS startedAt,
                ended_at AS endedAt, end_reason AS endReason
         FROM supervised_campaigns WHERE id = ?`
      )
      .get(id) as
      | {
          id: string;
          createdAt: string;
          updatedAt: string;
          status: SupervisedCampaignStatus;
          executionMode: 'live' | 'fixture_test' | 'recorded_replay';
          configJson: string;
          configDigest: string;
          supervisorOwnerId: string;
          supervisorFencingToken: number;
          startedAt: string;
          endedAt: string | null;
          endReason: string | null;
        }
      | undefined;
    return row === undefined
      ? null
      : supervisedCampaignRecordSchema.parse({
          ...row,
          configJson: parseStoredJsonObject(row.configJson),
          supervisorFencingToken: Number(row.supervisorFencingToken),
        });
  }

  public listSupervisedCampaigns(): SupervisedCampaignRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, created_at AS createdAt, updated_at AS updatedAt, status,
                execution_mode AS executionMode, config_json AS configJson,
                config_digest AS configDigest, supervisor_owner_id AS supervisorOwnerId,
                supervisor_fencing_token AS supervisorFencingToken, started_at AS startedAt,
                ended_at AS endedAt, end_reason AS endReason
         FROM supervised_campaigns ORDER BY started_at, id`
      )
      .all() as {
      id: string;
      createdAt: string;
      updatedAt: string;
      status: SupervisedCampaignStatus;
      executionMode: 'live' | 'fixture_test' | 'recorded_replay';
      configJson: string;
      configDigest: string;
      supervisorOwnerId: string;
      supervisorFencingToken: number;
      startedAt: string;
      endedAt: string | null;
      endReason: string | null;
    }[];
    return rows.map((row) =>
      supervisedCampaignRecordSchema.parse({
        ...row,
        configJson: parseStoredJsonObject(row.configJson),
        supervisorFencingToken: Number(row.supervisorFencingToken),
      })
    );
  }

  public takeOverSupervisedCampaign(
    campaignId: string,
    ownerId: string,
    now = new Date().toISOString()
  ): SupervisedCampaignRecord {
    if (!ownerId.trim() || !Number.isFinite(Date.parse(now))) {
      throw new Error('Supervisor owner and timestamp must be valid.');
    }
    return this.transaction(() => {
      const current = this.getSupervisedCampaign(campaignId);
      if (current === null) throw new Error('Supervised campaign was not found.');
      if (current.status !== 'running' && current.status !== 'stopping') {
        throw new Error('A terminal supervised campaign cannot be resumed.');
      }
      const updated = supervisedCampaignRecordSchema.parse({
        ...current,
        supervisorOwnerId: ownerId,
        supervisorFencingToken: current.supervisorFencingToken + 1,
        updatedAt: now,
      });
      const result = this.db
        .prepare(
          `UPDATE supervised_campaigns
           SET supervisor_owner_id = ?, supervisor_fencing_token = ?, updated_at = ?
           WHERE id = ? AND supervisor_fencing_token = ?`
        )
        .run(
          updated.supervisorOwnerId,
          updated.supervisorFencingToken,
          updated.updatedAt,
          campaignId,
          current.supervisorFencingToken
        );
      if (Number(result.changes) !== 1) {
        throw new Error('Supervised campaign ownership changed during resume.');
      }
      return updated;
    });
  }

  public assertSupervisedCampaignOwnership(
    campaignId: string,
    ownerId: string,
    fencingToken: number
  ): void {
    this.assertSupervisedCampaignFence(campaignId, ownerId, fencingToken);
  }

  public transitionSupervisedCampaign(input: {
    readonly campaignId: string;
    readonly ownerId: string;
    readonly fencingToken: number;
    readonly status: SupervisedCampaignStatus;
    readonly endReason?: string | null;
    readonly now?: string;
  }): SupervisedCampaignRecord {
    const now = input.now ?? new Date().toISOString();
    if (!Number.isFinite(Date.parse(now))) throw new Error('Campaign timestamp is invalid.');
    return this.transaction(() => {
      const current = this.assertSupervisedCampaignFence(
        input.campaignId,
        input.ownerId,
        input.fencingToken
      );
      const canTransition =
        (current.status === 'running' &&
          ['stopping', 'completed', 'cancelled', 'failed'].includes(input.status)) ||
        (current.status === 'stopping' &&
          ['completed', 'cancelled', 'failed'].includes(input.status));
      if (!canTransition) throw new Error('Supervised campaign status transition is invalid.');
      const terminal = ['completed', 'cancelled', 'failed'].includes(input.status);
      const updated = supervisedCampaignRecordSchema.parse({
        ...current,
        status: input.status,
        updatedAt: now,
        endedAt: terminal ? now : null,
        endReason: input.endReason ?? current.endReason,
      });
      assertPersistable(updated);
      const result = this.db
        .prepare(
          `UPDATE supervised_campaigns
           SET status = ?, updated_at = ?, ended_at = ?, end_reason = ?
           WHERE id = ? AND supervisor_owner_id = ? AND supervisor_fencing_token = ?`
        )
        .run(
          updated.status,
          updated.updatedAt,
          updated.endedAt,
          updated.endReason,
          input.campaignId,
          input.ownerId,
          input.fencingToken
        );
      if (Number(result.changes) !== 1) {
        throw new Error('Supervised campaign status transition was fenced.');
      }
      return updated;
    });
  }

  public registerCampaignWorker(input: {
    readonly campaignId: string;
    readonly ownerId: string;
    readonly fencingToken: number;
    readonly worker: CampaignWorkerRecord;
  }): CampaignWorkerRecord {
    const worker = campaignWorkerRecordSchema.parse(input.worker);
    if (worker.campaignId !== input.campaignId) {
      throw new Error('Campaign worker belongs to a different campaign.');
    }
    assertPersistable(worker);
    return this.transaction(() => {
      this.assertSupervisedCampaignFence(input.campaignId, input.ownerId, input.fencingToken);
      const run = this.getRun(worker.runId);
      if (run === null) throw new Error('Campaign worker run is missing.');
      this.db
        .prepare(
          `INSERT INTO campaign_workers (
            id, campaign_id, run_id, role, expected_run_mode, schedule_evidence_json,
            phase, pid, process_start_ticks, started_at,
            ended_at, exit_code, exit_signal, terminated_by_supervisor
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          worker.id,
          worker.campaignId,
          worker.runId,
          worker.role,
          worker.expectedRunMode,
          JSON.stringify(worker.scheduleEvidence),
          worker.phase,
          worker.pid,
          worker.processStartTicks,
          worker.startedAt,
          worker.endedAt,
          worker.exitCode,
          worker.exitSignal,
          worker.terminatedBySupervisor ? 1 : 0
        );
      return worker;
    });
  }

  public updateCampaignWorkerScheduleEvidence(input: {
    readonly campaignId: string;
    readonly ownerId: string;
    readonly fencingToken: number;
    readonly workerId: string;
    readonly scheduleEvidence: Record<string, unknown>;
  }): CampaignWorkerRecord {
    return this.transaction(() => {
      this.assertSupervisedCampaignFence(input.campaignId, input.ownerId, input.fencingToken);
      const worker = this.findCampaignWorker(input.workerId);
      if (worker === null || worker.campaignId !== input.campaignId) {
        throw new Error('Campaign worker was not found.');
      }
      const updated = campaignWorkerRecordSchema.parse({
        ...worker,
        scheduleEvidence: input.scheduleEvidence,
      });
      assertPersistable(updated);
      const result = this.db
        .prepare(
          `UPDATE campaign_workers SET schedule_evidence_json = ?
           WHERE id = ? AND campaign_id = ?`
        )
        .run(JSON.stringify(updated.scheduleEvidence), updated.id, updated.campaignId);
      if (Number(result.changes) !== 1) {
        throw new Error('Campaign worker schedule evidence was fenced.');
      }
      return updated;
    });
  }

  public finishCampaignWorker(input: {
    readonly campaignId: string;
    readonly ownerId: string;
    readonly fencingToken: number;
    readonly workerId: string;
    readonly endedAt: string;
    readonly exitCode: number | null;
    readonly exitSignal: string | null;
    readonly terminatedBySupervisor: boolean;
  }): CampaignWorkerRecord {
    return this.transaction(() => {
      this.assertSupervisedCampaignFence(input.campaignId, input.ownerId, input.fencingToken);
      const worker = this.findCampaignWorker(input.workerId);
      if (worker === null || worker.campaignId !== input.campaignId) {
        throw new Error('Campaign worker was not found.');
      }
      if (worker.endedAt !== null) throw new Error('Campaign worker is already finished.');
      const updated = campaignWorkerRecordSchema.parse({
        ...worker,
        endedAt: input.endedAt,
        exitCode: input.exitCode,
        exitSignal: input.exitSignal,
        terminatedBySupervisor: input.terminatedBySupervisor,
      });
      assertPersistable(updated);
      const result = this.db
        .prepare(
          `UPDATE campaign_workers
           SET ended_at = ?, exit_code = ?, exit_signal = ?, terminated_by_supervisor = ?
           WHERE id = ? AND campaign_id = ? AND ended_at IS NULL`
        )
        .run(
          updated.endedAt,
          updated.exitCode,
          updated.exitSignal,
          updated.terminatedBySupervisor ? 1 : 0,
          updated.id,
          updated.campaignId
        );
      if (Number(result.changes) !== 1) {
        throw new Error('Campaign worker finish was fenced.');
      }
      return updated;
    });
  }

  public createCampaignInterruption(input: {
    readonly campaignId: string;
    readonly ownerId: string;
    readonly fencingToken: number;
    readonly interruption: CampaignInterruptionRecord;
  }): CampaignInterruptionRecord {
    const interruption = campaignInterruptionRecordSchema.parse(input.interruption);
    if (
      interruption.campaignId !== input.campaignId ||
      interruption.outcome !== 'pending' ||
      interruption.restartAt !== null
    ) {
      throw new Error('New campaign interruptions must be pending and belong to this campaign.');
    }
    assertPersistable(interruption);
    return this.transaction(() => {
      this.assertSupervisedCampaignFence(input.campaignId, input.ownerId, input.fencingToken);
      const worker = this.findCampaignWorker(interruption.workerId);
      if (
        worker === null ||
        worker.campaignId !== input.campaignId ||
        worker.runId !== interruption.runId
      ) {
        throw new Error('Campaign interruption does not match its worker.');
      }
      this.db
        .prepare(
          `INSERT INTO campaign_interruptions (
            id, campaign_id, worker_id, run_id, interrupted_operation,
            last_confirmed_checkpoint_seq, completed_before_json, terminated_at, restart_at,
            recovery_confirmed_at, recovery_ms, repeated_completed_json,
            resumed_unfinished_json, lost_work_json, outcome, recovery_receipt_id, evidence_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          interruption.id,
          interruption.campaignId,
          interruption.workerId,
          interruption.runId,
          interruption.interruptedOperation,
          interruption.lastConfirmedCheckpointSeq,
          JSON.stringify(interruption.completedBefore),
          interruption.terminatedAt,
          interruption.restartAt,
          interruption.recoveryConfirmedAt,
          interruption.recoveryMs,
          interruption.repeatedCompleted === null
            ? null
            : JSON.stringify(interruption.repeatedCompleted),
          interruption.resumedUnfinished === null
            ? null
            : JSON.stringify(interruption.resumedUnfinished),
          interruption.lostWork === null ? null : JSON.stringify(interruption.lostWork),
          interruption.outcome,
          interruption.recoveryReceiptId,
          JSON.stringify(interruption.evidence)
        );
      return interruption;
    });
  }

  public completeCampaignInterruption(input: {
    readonly campaignId: string;
    readonly ownerId: string;
    readonly fencingToken: number;
    readonly interruptionId: string;
    readonly restartAt: string | null;
    readonly recoveryConfirmedAt: string | null;
    readonly recoveryMs: number | null;
    readonly repeatedCompleted: string[] | null;
    readonly resumedUnfinished: string[] | null;
    readonly lostWork: string[] | null;
    readonly outcome: Exclude<CampaignInterruptionOutcome, 'pending'>;
    readonly recoveryReceiptId: string | null;
    readonly evidence: Record<string, unknown>;
  }): CampaignInterruptionRecord {
    return this.transaction(() => {
      this.assertSupervisedCampaignFence(input.campaignId, input.ownerId, input.fencingToken);
      const current = this.findCampaignInterruption(input.interruptionId);
      if (current === null || current.campaignId !== input.campaignId) {
        throw new Error('Campaign interruption was not found.');
      }
      if (current.outcome !== 'pending') {
        throw new Error('Campaign interruption is already complete.');
      }
      const updated = campaignInterruptionRecordSchema.parse({
        ...current,
        restartAt: input.restartAt,
        recoveryConfirmedAt: input.recoveryConfirmedAt,
        recoveryMs: input.recoveryMs,
        repeatedCompleted: input.repeatedCompleted,
        resumedUnfinished: input.resumedUnfinished,
        lostWork: input.lostWork,
        outcome: input.outcome,
        recoveryReceiptId: input.recoveryReceiptId,
        evidence: input.evidence,
      });
      assertPersistable(updated);
      const result = this.db
        .prepare(
          `UPDATE campaign_interruptions
           SET restart_at = ?, recovery_confirmed_at = ?, recovery_ms = ?,
               repeated_completed_json = ?, resumed_unfinished_json = ?, lost_work_json = ?,
               outcome = ?, recovery_receipt_id = ?, evidence_json = ?
           WHERE id = ? AND campaign_id = ? AND outcome = 'pending'`
        )
        .run(
          updated.restartAt,
          updated.recoveryConfirmedAt,
          updated.recoveryMs,
          updated.repeatedCompleted === null ? null : JSON.stringify(updated.repeatedCompleted),
          updated.resumedUnfinished === null ? null : JSON.stringify(updated.resumedUnfinished),
          updated.lostWork === null ? null : JSON.stringify(updated.lostWork),
          updated.outcome,
          updated.recoveryReceiptId,
          JSON.stringify(updated.evidence),
          updated.id,
          updated.campaignId
        );
      if (Number(result.changes) !== 1) {
        throw new Error('Campaign interruption completion was fenced.');
      }
      return updated;
    });
  }

  public updateCampaignInterruptionEvidence(input: {
    readonly campaignId: string;
    readonly ownerId: string;
    readonly fencingToken: number;
    readonly interruptionId: string;
    readonly evidence: Record<string, unknown>;
  }): CampaignInterruptionRecord {
    return this.transaction(() => {
      this.assertSupervisedCampaignFence(input.campaignId, input.ownerId, input.fencingToken);
      const current = this.findCampaignInterruption(input.interruptionId);
      if (
        current === null ||
        current.campaignId !== input.campaignId ||
        current.outcome !== 'pending'
      ) {
        throw new Error('Pending campaign interruption was not found.');
      }
      const updated = campaignInterruptionRecordSchema.parse({
        ...current,
        evidence: { ...current.evidence, ...input.evidence },
      });
      assertPersistable(updated);
      const result = this.db
        .prepare(
          `UPDATE campaign_interruptions SET evidence_json = ?
           WHERE id = ? AND campaign_id = ? AND outcome = 'pending'`
        )
        .run(JSON.stringify(updated.evidence), updated.id, updated.campaignId);
      if (Number(result.changes) !== 1) {
        throw new Error('Campaign interruption evidence update was fenced.');
      }
      return updated;
    });
  }

  public enqueueCampaignCommand(input: {
    readonly campaignId: string;
    readonly ownerId: string;
    readonly fencingToken: number;
    readonly command: CampaignCommandName;
    readonly expectedWorkerIds?: readonly string[];
    readonly requestedBy: string;
    readonly requestedAt?: string;
    readonly id?: string;
  }): CampaignCommandRecord {
    const command = campaignCommandRecordSchema.parse({
      id: input.id ?? randomUUID(),
      campaignId: input.campaignId,
      command: input.command,
      ...(input.expectedWorkerIds === undefined
        ? {}
        : { expectedWorkerIds: [...input.expectedWorkerIds] }),
      requestedAt: input.requestedAt ?? new Date().toISOString(),
      requestedBy: input.requestedBy,
      status: 'pending',
      appliedAt: null,
      resultJson: null,
    });
    assertPersistable(command);
    return this.transaction(() => {
      this.assertSupervisedCampaignFence(input.campaignId, input.ownerId, input.fencingToken);
      this.db
        .prepare(
          `INSERT INTO campaign_commands (
            id, campaign_id, command, expected_worker_ids_json, requested_at, requested_by,
            status, applied_at, result_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          command.id,
          command.campaignId,
          command.command,
          command.expectedWorkerIds === undefined
            ? null
            : JSON.stringify(command.expectedWorkerIds),
          command.requestedAt,
          command.requestedBy,
          command.status,
          command.appliedAt,
          command.resultJson === null ? null : JSON.stringify(command.resultJson)
        );
      return command;
    });
  }

  public claimCampaignCommand(
    campaignId: string,
    ownerId: string,
    fencingToken: number
  ): CampaignCommandRecord | null {
    return this.transaction(() => {
      this.assertSupervisedCampaignFence(campaignId, ownerId, fencingToken);
      return (
        this.listCampaignCommands(campaignId).find((command) => command.status === 'pending') ??
        null
      );
    });
  }

  public applyCampaignCommand(input: {
    readonly campaignId: string;
    readonly ownerId: string;
    readonly fencingToken: number;
    readonly commandId: string;
    readonly status: Exclude<CampaignCommandStatus, 'pending'>;
    readonly resultJson: Record<string, unknown>;
    readonly appliedAt?: string;
  }): CampaignCommandRecord {
    return this.transaction(() => {
      this.assertSupervisedCampaignFence(input.campaignId, input.ownerId, input.fencingToken);
      const current = this.findCampaignCommand(input.commandId);
      if (current === null || current.campaignId !== input.campaignId) {
        throw new Error('Campaign command was not found.');
      }
      if (current.status !== 'pending') throw new Error('Campaign command was already applied.');
      const updated = campaignCommandRecordSchema.parse({
        ...current,
        status: input.status,
        appliedAt: input.appliedAt ?? new Date().toISOString(),
        resultJson: input.resultJson,
      });
      assertPersistable(updated);
      const result = this.db
        .prepare(
          `UPDATE campaign_commands
           SET status = ?, applied_at = ?, result_json = ?
           WHERE id = ? AND campaign_id = ? AND status = 'pending'`
        )
        .run(
          updated.status,
          updated.appliedAt,
          JSON.stringify(updated.resultJson),
          updated.id,
          updated.campaignId
        );
      if (Number(result.changes) !== 1) throw new Error('Campaign command application was fenced.');
      return updated;
    });
  }

  public listCampaignEvidence(campaignId: string): CampaignEvidenceBundle | null {
    const campaign = this.getSupervisedCampaign(campaignId);
    if (campaign === null) return null;
    const workers = this.listCampaignWorkers(campaignId);
    const interruptions = this.listCampaignInterruptions(campaignId);
    const commands = this.listCampaignCommands(campaignId);
    const runIds = new Set(workers.map((worker) => worker.runId));
    const recoveryReceipts = [...runIds]
      .flatMap((runId) => this.listRecoveryReceipts(runId))
      .sort((left, right) => compareCodeUnits(left.resumedAt, right.resumedAt));
    return { campaign, workers, interruptions, commands, recoveryReceipts };
  }

  private assertSupervisedCampaignFence(
    campaignId: string,
    ownerId: string,
    fencingToken: number
  ): SupervisedCampaignRecord {
    const campaign = this.getSupervisedCampaign(campaignId);
    if (
      campaign === null ||
      campaign.supervisorOwnerId !== ownerId ||
      campaign.supervisorFencingToken !== fencingToken
    ) {
      throw new Error('Supervised campaign ownership is fenced.');
    }
    return campaign;
  }

  private findCampaignWorker(id: string): CampaignWorkerRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, campaign_id AS campaignId, run_id AS runId, role,
                expected_run_mode AS expectedRunMode,
                schedule_evidence_json AS scheduleEvidenceJson, phase, pid,
                process_start_ticks AS processStartTicks, started_at AS startedAt,
                ended_at AS endedAt, exit_code AS exitCode, exit_signal AS exitSignal,
                terminated_by_supervisor AS terminatedBySupervisor
         FROM campaign_workers WHERE id = ?`
      )
      .get(id) as
      | {
          id: string;
          campaignId: string;
          runId: string;
          role: SupervisedCampaignRole;
          expectedRunMode: 'live' | 'fixture_test' | 'recorded_replay';
          scheduleEvidenceJson: string;
          phase: CampaignWorkerPhase;
          pid: number;
          processStartTicks: string;
          startedAt: string;
          endedAt: string | null;
          exitCode: number | null;
          exitSignal: string | null;
          terminatedBySupervisor: number;
        }
      | undefined;
    if (row === undefined) return null;
    const { scheduleEvidenceJson, ...worker } = row;
    return campaignWorkerRecordSchema.parse({
      ...worker,
      scheduleEvidence: JSON.parse(scheduleEvidenceJson) as Record<string, unknown>,
      pid: Number(row.pid),
      exitCode: row.exitCode === null ? null : Number(row.exitCode),
      terminatedBySupervisor: row.terminatedBySupervisor === 1,
    });
  }

  private listCampaignWorkers(campaignId: string): CampaignWorkerRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, campaign_id AS campaignId, run_id AS runId, role,
                expected_run_mode AS expectedRunMode,
                schedule_evidence_json AS scheduleEvidenceJson, phase, pid,
                process_start_ticks AS processStartTicks, started_at AS startedAt,
                ended_at AS endedAt, exit_code AS exitCode, exit_signal AS exitSignal,
                terminated_by_supervisor AS terminatedBySupervisor
         FROM campaign_workers WHERE campaign_id = ? ORDER BY started_at, id`
      )
      .all(campaignId) as {
      id: string;
      campaignId: string;
      runId: string;
      role: SupervisedCampaignRole;
      expectedRunMode: 'live' | 'fixture_test' | 'recorded_replay';
      scheduleEvidenceJson: string;
      phase: CampaignWorkerPhase;
      pid: number;
      processStartTicks: string;
      startedAt: string;
      endedAt: string | null;
      exitCode: number | null;
      exitSignal: string | null;
      terminatedBySupervisor: number;
    }[];
    return rows.map((row) => {
      const { scheduleEvidenceJson, ...worker } = row;
      return campaignWorkerRecordSchema.parse({
        ...worker,
        scheduleEvidence: JSON.parse(scheduleEvidenceJson) as Record<string, unknown>,
        pid: Number(row.pid),
        exitCode: row.exitCode === null ? null : Number(row.exitCode),
        terminatedBySupervisor: row.terminatedBySupervisor === 1,
      });
    });
  }

  private findCampaignInterruption(id: string): CampaignInterruptionRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, campaign_id AS campaignId, worker_id AS workerId, run_id AS runId,
                interrupted_operation AS interruptedOperation,
                last_confirmed_checkpoint_seq AS lastConfirmedCheckpointSeq,
                completed_before_json AS completedBeforeJson, terminated_at AS terminatedAt,
                restart_at AS restartAt, recovery_confirmed_at AS recoveryConfirmedAt,
                recovery_ms AS recoveryMs, repeated_completed_json AS repeatedCompletedJson,
                resumed_unfinished_json AS resumedUnfinishedJson, lost_work_json AS lostWorkJson,
                outcome, recovery_receipt_id AS recoveryReceiptId, evidence_json AS evidenceJson
         FROM campaign_interruptions WHERE id = ?`
      )
      .get(id) as CampaignInterruptionRow | undefined;
    return row === undefined ? null : this.parseCampaignInterruptionRow(row);
  }

  private listCampaignInterruptions(campaignId: string): CampaignInterruptionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, campaign_id AS campaignId, worker_id AS workerId, run_id AS runId,
                interrupted_operation AS interruptedOperation,
                last_confirmed_checkpoint_seq AS lastConfirmedCheckpointSeq,
                completed_before_json AS completedBeforeJson, terminated_at AS terminatedAt,
                restart_at AS restartAt, recovery_confirmed_at AS recoveryConfirmedAt,
                recovery_ms AS recoveryMs, repeated_completed_json AS repeatedCompletedJson,
                resumed_unfinished_json AS resumedUnfinishedJson, lost_work_json AS lostWorkJson,
                outcome, recovery_receipt_id AS recoveryReceiptId, evidence_json AS evidenceJson
         FROM campaign_interruptions WHERE campaign_id = ? ORDER BY terminated_at, id`
      )
      .all(campaignId) as unknown as CampaignInterruptionRow[];
    return rows.map((row) => this.parseCampaignInterruptionRow(row));
  }

  private parseCampaignInterruptionRow(row: CampaignInterruptionRow): CampaignInterruptionRecord {
    return campaignInterruptionRecordSchema.parse({
      id: row.id,
      campaignId: row.campaignId,
      workerId: row.workerId,
      runId: row.runId,
      interruptedOperation: row.interruptedOperation,
      lastConfirmedCheckpointSeq:
        row.lastConfirmedCheckpointSeq === null ? null : Number(row.lastConfirmedCheckpointSeq),
      completedBefore: JSON.parse(row.completedBeforeJson) as unknown,
      terminatedAt: row.terminatedAt,
      restartAt: row.restartAt,
      recoveryConfirmedAt: row.recoveryConfirmedAt,
      recoveryMs: row.recoveryMs === null ? null : Number(row.recoveryMs),
      repeatedCompleted:
        row.repeatedCompletedJson === null
          ? null
          : (JSON.parse(row.repeatedCompletedJson) as unknown),
      resumedUnfinished:
        row.resumedUnfinishedJson === null
          ? null
          : (JSON.parse(row.resumedUnfinishedJson) as unknown),
      lostWork: row.lostWorkJson === null ? null : (JSON.parse(row.lostWorkJson) as unknown),
      outcome: row.outcome,
      recoveryReceiptId: row.recoveryReceiptId,
      evidence: parseStoredJsonObject(row.evidenceJson),
    });
  }

  private findCampaignCommand(id: string): CampaignCommandRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, campaign_id AS campaignId, command, requested_at AS requestedAt,
                expected_worker_ids_json AS expectedWorkerIdsJson,
                requested_by AS requestedBy, status, applied_at AS appliedAt,
                result_json AS resultJson
         FROM campaign_commands WHERE id = ?`
      )
      .get(id) as CampaignCommandRow | undefined;
    return row === undefined ? null : this.parseCampaignCommandRow(row);
  }

  private listCampaignCommands(campaignId: string): CampaignCommandRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, campaign_id AS campaignId, command, requested_at AS requestedAt,
                expected_worker_ids_json AS expectedWorkerIdsJson,
                requested_by AS requestedBy, status, applied_at AS appliedAt,
                result_json AS resultJson
         FROM campaign_commands WHERE campaign_id = ? ORDER BY requested_at, id`
      )
      .all(campaignId) as unknown as CampaignCommandRow[];
    return rows.map((row) => this.parseCampaignCommandRow(row));
  }

  private parseCampaignCommandRow(row: CampaignCommandRow): CampaignCommandRecord {
    const { expectedWorkerIdsJson, ...commandRow } = row;
    return campaignCommandRecordSchema.parse({
      ...commandRow,
      ...(expectedWorkerIdsJson === null
        ? {}
        : { expectedWorkerIds: JSON.parse(expectedWorkerIdsJson) as unknown }),
      resultJson: row.resultJson === null ? null : parseStoredJsonObject(row.resultJson),
    });
  }

  public createRepairWorkflow(record: RepairWorkflowRecord): RepairWorkflowRecord {
    this.validateRepairWorkflow(record);
    assertPersistable(record);
    this.db
      .prepare(
        `INSERT INTO repair_workflows
          (task_id, run_id, failure_fingerprint, status, payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.taskId,
        record.runId,
        record.failureFingerprint,
        record.status,
        JSON.stringify(record.payload),
        record.createdAt,
        record.updatedAt
      );
    return record;
  }

  public getRepairWorkflow(taskId: string): RepairWorkflowRecord | null {
    const row = this.db
      .prepare(
        `SELECT task_id, run_id, failure_fingerprint, status, payload_json, created_at, updated_at
         FROM repair_workflows WHERE task_id = ?`
      )
      .get(taskId) as
      | {
          task_id: string;
          run_id: string;
          failure_fingerprint: string;
          status: RepairWorkflowStatus;
          payload_json: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (row === undefined) return null;
    return {
      taskId: row.task_id,
      runId: row.run_id,
      failureFingerprint: row.failure_fingerprint,
      status: row.status,
      payload: parseStoredJsonObject(row.payload_json),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  public listRepairWorkflows(runId: string): RepairWorkflowRecord[] {
    const rows = this.db
      .prepare(
        `SELECT task_id, run_id, failure_fingerprint, status, payload_json, created_at, updated_at
         FROM repair_workflows WHERE run_id = ? ORDER BY created_at, task_id`
      )
      .all(runId) as {
      task_id: string;
      run_id: string;
      failure_fingerprint: string;
      status: RepairWorkflowStatus;
      payload_json: string;
      created_at: string;
      updated_at: string;
    }[];
    return rows.map((row) => ({
      taskId: row.task_id,
      runId: row.run_id,
      failureFingerprint: row.failure_fingerprint,
      status: row.status,
      payload: parseStoredJsonObject(row.payload_json),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }

  public updateRepairWorkflow(
    taskId: string,
    status: RepairWorkflowStatus,
    payload: Record<string, unknown>,
    updatedAt = new Date().toISOString()
  ): RepairWorkflowRecord {
    assertPersistable(payload);
    const result = this.db
      .prepare(
        'UPDATE repair_workflows SET status = ?, payload_json = ?, updated_at = ? WHERE task_id = ?'
      )
      .run(status, JSON.stringify(payload), updatedAt, taskId);
    if (Number(result.changes) !== 1) {
      throw new Error(`Repair workflow was not found: ${taskId}`);
    }
    const updated = this.getRepairWorkflow(taskId);
    if (updated === null) throw new Error(`Repair workflow disappeared: ${taskId}`);
    return updated;
  }

  public beginRepairWorkflowStep(input: {
    readonly taskId: string;
    readonly stepKey: string;
    readonly operationKey?: string;
    readonly now?: string;
  }): {
    readonly disposition: 'started' | 'completed' | 'ambiguous';
    readonly step: RepairWorkflowStepRecord;
  } {
    const now = input.now ?? new Date().toISOString();
    return this.transaction(() => {
      const existing = this.getRepairWorkflowStep(input.taskId, input.stepKey);
      if (existing !== null) {
        return {
          disposition: existing.status === 'completed' ? 'completed' : 'ambiguous',
          step: existing,
        };
      }
      const step: RepairWorkflowStepRecord = {
        taskId: input.taskId,
        stepKey: input.stepKey,
        status: 'started',
        result: null,
        operationKey: input.operationKey ?? null,
        startedAt: now,
        updatedAt: now,
      };
      this.db
        .prepare(
          `INSERT INTO repair_workflow_steps
            (task_id, step_key, status, result_json, operation_key, started_at, updated_at)
           VALUES (?, ?, ?, NULL, ?, ?, ?)`
        )
        .run(
          step.taskId,
          step.stepKey,
          step.status,
          step.operationKey,
          step.startedAt,
          step.updatedAt
        );
      return { disposition: 'started', step };
    });
  }

  public getRepairWorkflowStep(taskId: string, stepKey: string): RepairWorkflowStepRecord | null {
    const row = this.db
      .prepare(
        `SELECT task_id, step_key, status, result_json, operation_key, started_at, updated_at
         FROM repair_workflow_steps WHERE task_id = ? AND step_key = ?`
      )
      .get(taskId, stepKey) as
      | {
          task_id: string;
          step_key: string;
          status: RepairWorkflowStepStatus;
          result_json: string | null;
          operation_key: string | null;
          started_at: string;
          updated_at: string;
        }
      | undefined;
    if (row === undefined) return null;
    return {
      taskId: row.task_id,
      stepKey: row.step_key,
      status: row.status,
      result: row.result_json === null ? null : parseStoredJsonObject(row.result_json),
      operationKey: row.operation_key,
      startedAt: row.started_at,
      updatedAt: row.updated_at,
    };
  }

  public listRepairWorkflowSteps(taskId: string): RepairWorkflowStepRecord[] {
    const rows = this.db
      .prepare(
        `SELECT task_id, step_key, status, result_json, operation_key, started_at, updated_at
         FROM repair_workflow_steps WHERE task_id = ? ORDER BY step_key`
      )
      .all(taskId) as {
      task_id: string;
      step_key: string;
      status: RepairWorkflowStepStatus;
      result_json: string | null;
      operation_key: string | null;
      started_at: string;
      updated_at: string;
    }[];
    return rows.map((row) => ({
      taskId: row.task_id,
      stepKey: row.step_key,
      status: row.status,
      result: row.result_json === null ? null : parseStoredJsonObject(row.result_json),
      operationKey: row.operation_key,
      startedAt: row.started_at,
      updatedAt: row.updated_at,
    }));
  }

  public completeRepairWorkflowStep(
    taskId: string,
    stepKey: string,
    result: Record<string, unknown>,
    now = new Date().toISOString()
  ): RepairWorkflowStepRecord {
    assertPersistable(result);
    const current = this.getRepairWorkflowStep(taskId, stepKey);
    if (current === null) {
      throw new Error(`Repair workflow step was not started: ${taskId}/${stepKey}`);
    }
    if (current.status === 'completed') {
      if (JSON.stringify(current.result) !== JSON.stringify(result)) {
        throw new Error(`Completed repair step result conflicts: ${taskId}/${stepKey}`);
      }
      return current;
    }
    const updated = this.db
      .prepare(
        `UPDATE repair_workflow_steps
         SET status = 'completed', result_json = ?, updated_at = ?
         WHERE task_id = ? AND step_key = ?`
      )
      .run(JSON.stringify(result), now, taskId, stepKey);
    if (Number(updated.changes) !== 1) {
      throw new Error(`Repair workflow step could not be completed: ${taskId}/${stepKey}`);
    }
    return this.getRepairWorkflowStep(taskId, stepKey)!;
  }

  public markRepairWorkflowStep(
    taskId: string,
    stepKey: string,
    status: Extract<RepairWorkflowStepStatus, 'failed' | 'ambiguous' | 'skipped'>,
    result: Record<string, unknown> | null = null,
    now = new Date().toISOString()
  ): RepairWorkflowStepRecord {
    const current = this.getRepairWorkflowStep(taskId, stepKey);
    if (current === null) {
      throw new Error(`Repair workflow step was not found: ${taskId}/${stepKey}`);
    }
    if (current.status === 'completed') {
      throw new Error(`Completed repair workflow step cannot be changed: ${taskId}/${stepKey}`);
    }
    if (result !== null) assertPersistable(result);
    const updated = this.db
      .prepare(
        `UPDATE repair_workflow_steps
         SET status = ?, result_json = ?, updated_at = ?
         WHERE task_id = ? AND step_key = ?`
      )
      .run(status, result === null ? null : JSON.stringify(result), now, taskId, stepKey);
    if (Number(updated.changes) !== 1) {
      throw new Error(`Repair workflow step was not found: ${taskId}/${stepKey}`);
    }
    return this.getRepairWorkflowStep(taskId, stepKey)!;
  }

  public appendRepairWorkflowEvent(input: RepairWorkflowEventRecord): RepairWorkflowEventRecord {
    assertPersistable(input.payload);
    this.transaction(() => {
      const latest = this.db
        .prepare(
          'SELECT sequence_number FROM repair_workflow_events WHERE task_id = ? ORDER BY sequence_number DESC LIMIT 1'
        )
        .get(input.taskId) as { sequence_number: number } | undefined;
      if (latest !== undefined && input.sequenceNumber <= latest.sequence_number) {
        throw new Error('Repair workflow event sequence must increase monotonically.');
      }
      this.db
        .prepare(
          `INSERT INTO repair_workflow_events
            (task_id, sequence_number, occurred_at, event_type, payload_json)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(
          input.taskId,
          input.sequenceNumber,
          input.occurredAt,
          input.eventType,
          JSON.stringify(input.payload)
        );
    });
    return input;
  }

  public listRepairWorkflowEvents(taskId: string): RepairWorkflowEventRecord[] {
    const rows = this.db
      .prepare(
        `SELECT task_id, sequence_number, occurred_at, event_type, payload_json
         FROM repair_workflow_events WHERE task_id = ? ORDER BY sequence_number`
      )
      .all(taskId) as {
      task_id: string;
      sequence_number: number;
      occurred_at: string;
      event_type: string;
      payload_json: string;
    }[];
    return rows.map((row) => ({
      taskId: row.task_id,
      sequenceNumber: row.sequence_number,
      occurredAt: row.occurred_at,
      eventType: row.event_type,
      payload: parseStoredJsonObject(row.payload_json),
    }));
  }

  private validateRepairWorkflow(record: RepairWorkflowRecord): void {
    if (
      record.taskId.trim().length === 0 ||
      record.runId.trim().length === 0 ||
      !/^[a-f0-9]{64}$/.test(record.failureFingerprint) ||
      !Number.isFinite(Date.parse(record.createdAt)) ||
      !Number.isFinite(Date.parse(record.updatedAt)) ||
      ![
        'planned',
        'running',
        'recovering',
        'blocked',
        'failed',
        'rejected',
        'ready_for_review',
      ].includes(record.status)
    ) {
      throw new Error('Repair workflow record is invalid.');
    }
  }

  // --- 20. MorningReport ---
  public saveMorningReport(report: MorningReport): MorningReport {
    return this.saveRecord('morning_reports', report, morningReportSchema, {
      project_id: report.projectId,
      report_date: report.reportDate,
    });
  }

  public getMorningReport(id: string): MorningReport | null {
    return this.getRecord('morning_reports', id, morningReportSchema);
  }

  public listMorningReports(projectId: string): MorningReport[] {
    return this.listRecords('morning_reports', morningReportSchema, 'project_id = ?', [projectId]);
  }
}

export { RunArtifactStore } from './artifacts.js';
export { exportRunEventsJsonl, reconcileRunEventsJsonl } from './event-export.js';
