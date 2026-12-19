import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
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
  morningReportSchema,
  transitionRunStatus,
  transitionExternalOperationStatus,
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
} from '@afterlife/domain';

const { DatabaseSync } = createRequire(import.meta.url)(
  'node:sqlite'
) as typeof import('node:sqlite');

export type StoreOptions = string | { dbPath?: string };

type SQLInputValue = string | number | bigint | Uint8Array | null;
type RecordValidator<T> = { parse(value: unknown): T };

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

export interface WorkerLease {
  runId: string;
  ownerId: string;
  fencingToken: number;
  expiresAt: string;
  updatedAt: string;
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
      Pick<ExternalOperation, 'skipReason' | 'failureDetails' | 'evidenceReferences'>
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

  public acquireWorkerLease(options: AcquireWorkerLeaseOptions): WorkerLease | null {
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
      };
    });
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
