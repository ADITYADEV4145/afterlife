import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { AfterlifeStore } from '../src/index.js';
import { randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { ExternalOperation } from '@afterlife/domain';

describe('AfterlifeStore & Migration Core', () => {
  let store: AfterlifeStore;

  beforeEach(() => {
    store = new AfterlifeStore(':memory:');
  });

  afterEach(() => {
    store.close();
  });

  const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  const validTimestamp = '2026-03-30T12:00:00Z';

  const seedRun = (target: AfterlifeStore = store): string => {
    const projectId = randomUUID();
    target.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_storage',
      name: 'Storage fixture',
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      evidenceReferences: [],
    });
    const runId = randomUUID();
    target.saveRun({
      id: runId,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_storage',
      projectId,
      status: 'running',
      executionMode: 'fixture_test',
      sequenceNumber: 0,
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {},
    });
    return runId;
  };

  it('supports both path string and options object constructor, and creates parent directories for file-backed databases', () => {
    const tmpDir = join(tmpdir(), 'afterlife-test-' + randomUUID());
    const dbFilePath = join(tmpDir, 'nested', 'test.db');

    const fileStore = new AfterlifeStore({ dbPath: dbFilePath });
    expect(existsSync(dbFilePath)).toBe(true);
    fileStore.close();

    const stringStore = new AfterlifeStore(dbFilePath);
    const diag = stringStore.getDiagnostics();
    expect(diag.foreignKeys).toBe(1);
    expect(diag.synchronous).toBe(2); // FULL = 2
    expect(diag.journalMode).toBe('wal');
    stringStore.close();

    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('verifies read-only diagnostics for foreign keys, synchronous mode, and journal mode', () => {
    const diag = store.getDiagnostics();
    expect(diag.foreignKeys).toBe(1);
    expect(diag.synchronous).toBe(2); // FULL
    // In-memory SQLite may report memory or delete/wal depending on build/os, but diagnostics works
    expect(typeof diag.journalMode).toBe('string');
  });

  it('increments the durable attempt number when resuming a run', () => {
    const runId = seedRun();

    const resumed = store.beginRunResume(runId);

    expect(resumed).toMatchObject({ status: 'recovering', attemptNumber: 2 });
    expect(store.getRun(runId)).toMatchObject({ status: 'recovering', attemptNumber: 2 });
  });

  it('proves migration idempotency using a single temporary file database, reopening it, and asserting ledger version/count', () => {
    const tmpDir = join(tmpdir(), 'afterlife-migration-' + randomUUID());
    const dbPath = join(tmpDir, 'migration.db');

    const store1 = new AfterlifeStore({ dbPath });
    const diag1 = store1.getDiagnostics();
    expect(diag1.foreignKeys).toBe(1);
    expect(diag1.synchronous).toBe(2); // 2 = FULL
    expect(diag1.journalMode).toBe('wal');
    store1.close();

    // Reopen same file database
    const store2 = new AfterlifeStore(dbPath);
    const diag2 = store2.getDiagnostics();
    expect(diag2.foreignKeys).toBe(1);
    expect(diag2.synchronous).toBe(2);
    expect(diag2.journalMode).toBe('wal');

    // Check migration ledger count and version
    // @ts-expect-error accessing private db for ledger test
    const ledgerRows = store2.db
      .prepare('SELECT version, name FROM migration_ledger ORDER BY version ASC')
      .all() as { version: number; name: string }[];
    expect(ledgerRows).toEqual([
      { version: 1, name: 'initial_schema' },
      { version: 2, name: 'durable_leases_artifact_versions_and_operation_attempts' },
      { version: 3, name: 'systematic_checkout_experiment_journal' },
      { version: 4, name: 'durable_autonomous_repair_workflows' },
      { version: 5, name: 'durable_report_notification_deliveries' },
      { version: 6, name: 'durable_worker_recovery_receipts' },
      { version: 7, name: 'durable_supervised_campaigns' },
      { version: 8, name: 'persist_campaign_command_expected_worker_ids' },
    ]);
    store2.close();

    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('applies campaign migrations v7 and v8 to a v6 database and remains idempotent', () => {
    const tmpDir = join(tmpdir(), 'afterlife-campaign-migration-' + randomUUID());
    const dbPath = join(tmpDir, 'campaign.db');
    const current = new AfterlifeStore(dbPath);
    current.transaction(() => {
      // @ts-expect-error accessing private db for migration upgrade setup
      current.db.exec(`
        DROP TABLE campaign_interruptions;
        DROP TABLE campaign_commands;
        DROP TABLE campaign_workers;
        DROP TABLE supervised_campaigns;
        DELETE FROM migration_ledger WHERE version >= 7;
      `);
    });
    current.close();

    const upgraded = new AfterlifeStore(dbPath);
    // @ts-expect-error accessing private db for migration test
    const upgradedLedger = upgraded.db
      .prepare('SELECT version, name FROM migration_ledger ORDER BY version ASC')
      .all() as { version: number; name: string }[];
    expect(upgradedLedger.slice(-2)).toEqual([
      { version: 7, name: 'durable_supervised_campaigns' },
      { version: 8, name: 'persist_campaign_command_expected_worker_ids' },
    ]);
    // @ts-expect-error accessing private db for migration test
    expect(upgraded.db.prepare('PRAGMA table_info(supervised_campaigns)').all()).not.toHaveLength(
      0
    );
    // @ts-expect-error accessing private db for migration test
    const campaignCommandColumns = upgraded.db
      .prepare('PRAGMA table_info(campaign_commands)')
      .all() as { name: string }[];
    expect(campaignCommandColumns.map((column) => column.name)).toContain(
      'expected_worker_ids_json'
    );
    upgraded.close();

    const reopened = new AfterlifeStore(dbPath);
    // @ts-expect-error accessing private db for migration idempotency test
    const reopenedDb = reopened.db;
    expect(
      reopenedDb.prepare('SELECT version FROM migration_ledger WHERE version = 8').all()
    ).toHaveLength(1);
    reopened.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists fenced campaign workers, interruptions, and commands', () => {
    const runId = seedRun();
    const campaignId = randomUUID();
    const now = new Date().toISOString();
    const campaign = store.createSupervisedCampaign({
      id: campaignId,
      createdAt: now,
      updatedAt: now,
      status: 'running',
      executionMode: 'fixture_test',
      configJson: { durationMs: 60_000, roles: ['experiment_campaign'] },
      configDigest: validSha,
      supervisorOwnerId: 'supervisor-one',
      supervisorFencingToken: 1,
      startedAt: now,
      endedAt: null,
      endReason: null,
    });
    expect(store.getSupervisedCampaign(campaignId)).toEqual(campaign);
    expect(store.listSupervisedCampaigns()).toContainEqual(campaign);

    const worker = {
      id: randomUUID(),
      campaignId,
      runId,
      role: 'experiment_campaign' as const,
      expectedRunMode: 'fixture_test' as const,
      scheduleEvidence: {},
      phase: 'start' as const,
      pid: 12345,
      processStartTicks: '123456789',
      startedAt: now,
      endedAt: null,
      exitCode: null,
      exitSignal: null,
      terminatedBySupervisor: false,
    };
    store.registerCampaignWorker({
      campaignId,
      ownerId: 'supervisor-one',
      fencingToken: 1,
      worker,
    });
    const scheduledWorker = store.updateCampaignWorkerScheduleEvidence({
      campaignId,
      ownerId: 'supervisor-one',
      fencingToken: 1,
      workerId: worker.id,
      scheduleEvidence: {
        seed: 7,
        decisionIndex: 0,
        interrupt: true,
        randomValue: 0.1,
        delayMs: 50,
      },
    });
    expect(scheduledWorker.scheduleEvidence).toMatchObject({ seed: 7, interrupt: true });
    expect(store.listCampaignEvidence(campaignId)?.workers[0]).toEqual(scheduledWorker);

    const interruptionId = randomUUID();
    store.createCampaignInterruption({
      campaignId,
      ownerId: 'supervisor-one',
      fencingToken: 1,
      interruption: {
        id: interruptionId,
        campaignId,
        workerId: worker.id,
        runId,
        interruptedOperation: 'checkout-stage',
        lastConfirmedCheckpointSeq: 1,
        completedBefore: ['case-one'],
        terminatedAt: now,
        restartAt: null,
        recoveryConfirmedAt: null,
        recoveryMs: null,
        repeatedCompleted: null,
        resumedUnfinished: null,
        lostWork: null,
        outcome: 'pending',
        recoveryReceiptId: null,
        evidence: { interruptionProbability: 1 },
      },
    });
    const command = store.enqueueCampaignCommand({
      campaignId,
      ownerId: 'supervisor-one',
      fencingToken: 1,
      command: 'kill_all_agents',
      requestedBy: 'storage-test',
      requestedAt: now,
    });
    expect(store.claimCampaignCommand(campaignId, 'supervisor-one', 1)).toEqual(command);
    store.applyCampaignCommand({
      campaignId,
      ownerId: 'supervisor-one',
      fencingToken: 1,
      commandId: command.id,
      status: 'applied',
      appliedAt: now,
      resultJson: { terminatedWorkers: 1 },
    });
    store.finishCampaignWorker({
      campaignId,
      ownerId: 'supervisor-one',
      fencingToken: 1,
      workerId: worker.id,
      endedAt: now,
      exitCode: null,
      exitSignal: 'SIGKILL',
      terminatedBySupervisor: true,
    });
    store.completeCampaignInterruption({
      campaignId,
      ownerId: 'supervisor-one',
      fencingToken: 1,
      interruptionId,
      restartAt: now,
      recoveryConfirmedAt: null,
      recoveryMs: null,
      repeatedCompleted: null,
      resumedUnfinished: null,
      lostWork: null,
      outcome: 'timed_out',
      recoveryReceiptId: null,
      evidence: { reason: 'test' },
    });

    const resumed = store.takeOverSupervisedCampaign(campaignId, 'supervisor-two', now);
    expect(resumed.supervisorFencingToken).toBe(2);
    expect(() =>
      store.transitionSupervisedCampaign({
        campaignId,
        ownerId: 'supervisor-one',
        fencingToken: 1,
        status: 'stopping',
      })
    ).toThrow('fenced');
    store.transitionSupervisedCampaign({
      campaignId,
      ownerId: 'supervisor-two',
      fencingToken: 2,
      status: 'stopping',
      now,
    });
    store.transitionSupervisedCampaign({
      campaignId,
      ownerId: 'supervisor-two',
      fencingToken: 2,
      status: 'completed',
      endReason: 'test_complete',
      now,
    });

    expect(store.listCampaignEvidence(campaignId)).toMatchObject({
      campaign: { status: 'completed', supervisorFencingToken: 2 },
      workers: [{ terminatedBySupervisor: true, exitSignal: 'SIGKILL' }],
      interruptions: [{ outcome: 'timed_out', completedBefore: ['case-one'] }],
      commands: [{ status: 'applied', command: 'kill_all_agents' }],
      recoveryReceipts: [],
    });
  });

  it('persists repair workflow steps and refuses to repeat ambiguous started effects', () => {
    const runId = seedRun();
    const taskId = randomUUID();
    const now = new Date().toISOString();
    store.createRepairWorkflow({
      taskId,
      runId,
      failureFingerprint: 'a'.repeat(64),
      status: 'planned',
      payload: { candidateId: 'candidate-fixture-good' },
      createdAt: now,
      updatedAt: now,
    });

    const started = store.beginRepairWorkflowStep({ taskId, stepKey: 'evidence', now });
    expect(started.disposition).toBe('started');
    expect(
      store.beginRepairWorkflowStep({
        taskId,
        stepKey: 'evidence',
        now: new Date(Date.parse(now) + 1).toISOString(),
      }).disposition
    ).toBe('ambiguous');
    store.completeRepairWorkflowStep(taskId, 'evidence', { digest: 'b'.repeat(64) }, now);
    expect(store.beginRepairWorkflowStep({ taskId, stepKey: 'evidence' })).toMatchObject({
      disposition: 'completed',
      step: { status: 'completed', result: { digest: 'b'.repeat(64) } },
    });

    store.appendRepairWorkflowEvent({
      taskId,
      sequenceNumber: 0,
      occurredAt: now,
      eventType: 'repair.started',
      payload: { executionMode: 'fixture_test' },
    });
    expect(store.listRepairWorkflowEvents(taskId)).toHaveLength(1);
    expect(store.getRepairWorkflow(taskId)?.payload).toEqual({
      candidateId: 'candidate-fixture-good',
    });
  });

  it('keeps report delivery keys durable and never retries sent, failed, or stale sending rows', () => {
    const runId = seedRun();
    const sentInput = {
      runId,
      channelId: 'slack-main',
      reportDigest: 'd'.repeat(64),
      recipientMasked: 'webhook',
      payloadSha256: 'e'.repeat(64),
      now: validTimestamp,
    };
    expect(store.beginNotificationDelivery(sentInput).disposition).toBe('started');
    expect(
      store.completeNotificationDelivery({
        runId,
        channelId: 'slack-main',
        reportDigest: sentInput.reportDigest,
        status: 'sent',
        updatedAt: validTimestamp,
      })
    ).toMatchObject({ status: 'sent', sentAt: validTimestamp });
    expect(store.beginNotificationDelivery(sentInput).disposition).toBe('sent');

    const failedInput = {
      ...sentInput,
      channelId: 'email-main',
      reportDigest: 'f'.repeat(64),
    };
    expect(store.beginNotificationDelivery(failedInput).disposition).toBe('started');
    expect(
      store.completeNotificationDelivery({
        runId,
        channelId: failedInput.channelId,
        reportDigest: failedInput.reportDigest,
        status: 'failed',
        errorCode: 'status_503',
        updatedAt: validTimestamp,
      })
    ).toMatchObject({ status: 'failed', errorCode: 'status_503' });
    expect(store.beginNotificationDelivery(failedInput).disposition).toBe('failed');

    const staleInput = {
      ...sentInput,
      channelId: 'discord-main',
      reportDigest: '1'.repeat(64),
    };
    expect(store.beginNotificationDelivery(staleInput).disposition).toBe('started');
    expect(store.beginNotificationDelivery(staleInput)).toMatchObject({
      disposition: 'ambiguous',
      delivery: { status: 'sending' },
    });
    expect(store.listNotificationDeliveries(runId)).toHaveLength(3);
  });

  it('preserves a sending row across database reopen and treats it as ambiguous for human review', () => {
    const directory = join(tmpdir(), `afterlife-notify-${randomUUID()}`);
    const dbPath = join(directory, 'notify.sqlite');
    const firstStore = new AfterlifeStore(dbPath);
    const runId = seedRun(firstStore);
    const input = {
      runId,
      channelId: 'whatsapp-main',
      reportDigest: '2'.repeat(64),
      recipientMasked: 'whatsapp:+14•••0123',
      payloadSha256: '3'.repeat(64),
      now: validTimestamp,
    };
    try {
      expect(firstStore.beginNotificationDelivery(input).disposition).toBe('started');
      firstStore.close();

      const reopened = new AfterlifeStore(dbPath);
      try {
        expect(reopened.beginNotificationDelivery(input)).toMatchObject({
          disposition: 'ambiguous',
          delivery: { status: 'sending' },
        });
      } finally {
        reopened.close();
      }
    } finally {
      try {
        firstStore.close();
      } catch {
        // The first store was closed before reopening.
      }
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('durably journals experiment plans, claims, events, process ownership, evaluations and recovery', () => {
    const runId = seedRun();
    const campaignId = randomUUID();
    const experimentId = 'a'.repeat(64);
    const now = validTimestamp;
    store.saveExperimentCampaign({
      id: campaignId,
      runId,
      fixtureId: 'checkout',
      variant: 'reference',
      contractVersion: '1.0.0',
      fixtureRevision: validSha,
      planDigest: 'b'.repeat(64),
      planJson: { fixtureId: 'checkout', caseCount: 1 },
      status: 'planned',
      createdAt: now,
      updatedAt: now,
    });
    store.saveExperimentCase({
      experimentId,
      campaignId,
      runId,
      caseDigest: 'c'.repeat(64),
      caseClass: 'control',
      boundaryId: null,
      status: 'planned',
      planJson: { scenario: 'normal_success' },
      activeAttemptId: null,
      createdAt: now,
      updatedAt: now,
    });

    const firstAttemptId = randomUUID();
    const firstAttempt = store.beginExperimentCaseAttempt({
      experimentId,
      attemptId: firstAttemptId,
      ownerId: 'worker-one',
      startedAt: now,
    });
    expect(firstAttempt).toMatchObject({ attemptId: firstAttemptId, status: 'claimed' });
    const ownerToken = randomUUID();
    store.registerExperimentOwnedProcess({
      attemptId: firstAttemptId,
      pid: process.pid,
      ownerToken,
      executablePath: process.execPath,
      startedAt: now,
    });
    store.appendExperimentCaseEvent({
      eventId: randomUUID(),
      attemptId: firstAttemptId,
      occurredAt: now,
      eventType: 'fixture_boundary_observed',
      payload: { boundaryId: 'before_payment_commit' },
    });
    expect(store.listExperimentCaseEvents(firstAttemptId)).toHaveLength(1);
    expect(store.listActiveExperimentOwnedProcesses(runId)).toMatchObject([
      { attemptId: firstAttemptId, ownerToken, pid: process.pid },
    ]);
    store.markExperimentOwnedProcessStopped(firstAttemptId, process.pid, now);
    store.interruptExperimentCaseAttempt({
      attemptId: firstAttemptId,
      ownerId: 'worker-one',
      interruptedAt: now,
      resultJson: { reason: 'worker_restarted' },
    });
    expect(store.getExperimentCase(experimentId)).toMatchObject({
      status: 'planned',
      activeAttemptId: null,
    });

    const secondAttemptId = randomUUID();
    const secondAttempt = store.beginExperimentCaseAttempt({
      experimentId,
      attemptId: secondAttemptId,
      ownerId: 'worker-two',
      startedAt: now,
    });
    expect(secondAttempt).toMatchObject({ attemptNumber: 2, status: 'claimed' });
    const evaluation = {
      invariantId: 'I1' as const,
      contractVersion: '1.0.0',
      experimentId,
      attemptId: secondAttemptId,
      expected: { paymentCount: 1 },
      observed: { paymentCount: 1 },
      outcome: 'passed' as const,
      explanation: 'One logical payment was recorded.',
      evidenceReferences: ['artifact:synthetic'],
    };
    store.completeExperimentCaseAttempt({
      attemptId: secondAttemptId,
      experimentId,
      ownerId: 'worker-two',
      status: 'completed',
      outcome: 'passed',
      finishedAt: now,
      resultJson: { outcome: 'passed' },
      artifactId: null,
      artifactDigest: null,
      evaluations: [
        {
          evaluationId: randomUUID(),
          attemptId: secondAttemptId,
          invariantId: 'I1',
          outcome: 'passed',
          payload: evaluation,
        },
      ],
      finalCaseStatus: 'completed',
    });
    expect(store.getExperimentCase(experimentId)).toMatchObject({ status: 'completed' });
    expect(store.listExperimentCaseAttempts(experimentId)).toMatchObject([
      { attemptId: firstAttemptId, status: 'interrupted' },
      { attemptId: secondAttemptId, status: 'completed', outcome: 'passed' },
    ]);
    expect(store.listExperimentInvariantEvaluations(campaignId)).toMatchObject([
      { attemptId: secondAttemptId, invariantId: 'I1', outcome: 'passed' },
    ]);
  });

  it('supports typed round-trips for projects, runs, checkpoints, and other records with Zod validation', () => {
    const projId = randomUUID();
    const project = store.saveProject({
      id: projId,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      name: 'Integration Project',
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      evidenceReferences: [],
    });

    expect(store.getProject(projId)).toEqual(project);
    expect(store.listProjects()).toHaveLength(1);

    const runId = randomUUID();
    const run = store.saveRun({
      id: runId,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      projectId: projId,
      status: 'created',
      executionMode: 'live',
      sequenceNumber: 0,
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {},
    });

    expect(store.getRun(runId)).toEqual(run);
    expect(store.listRuns(projId)).toHaveLength(1);

    // Test explicit run-status update using domain transition function
    const updatedRun = store.updateRunStatus(runId, 'running', 1);
    expect(updatedRun.status).toBe('running');
    expect(updatedRun.sequenceNumber).toBe(1);
    expect(store.getRun(runId)?.status).toBe('running');

    const cp1 = store.saveWorkflowCheckpoint({
      id: randomUUID(),
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      runId,
      sequenceNumber: 1,
      nodeId: 'node_init',
      stateData: { step: 'init' },
      completedNodes: [],
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      executionMode: 'live',
      attemptNumber: 1,
      evidenceReferences: [],
    });

    expect(store.listWorkflowCheckpoints(runId)).toHaveLength(1);
    expect(store.getWorkflowCheckpoint(cp1.id)).toEqual(cp1);
    expect(store.getLatestCheckpoint(runId)?.nodeId).toBe('node_init');

    // Enforce strictly increasing sequence numbers for checkpoints
    expect(() => {
      store.saveWorkflowCheckpoint({
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId,
        sequenceNumber: 1, // equal to last
        nodeId: 'node_next',
        stateData: {},
        completedNodes: ['node_init'],
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
        evidenceReferences: [],
      });
    }).toThrow();

    expect(() => {
      store.saveWorkflowCheckpoint({
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId,
        sequenceNumber: 0, // less than last
        nodeId: 'node_next',
        stateData: {},
        completedNodes: ['node_init'],
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
        evidenceReferences: [],
      });
    }).toThrow();
  });

  it('enforces legal run status transitions via transitionRunStatus and rejects illegal transitions', () => {
    const projId = randomUUID();
    store.saveProject({
      id: projId,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      name: 'Status Project',
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      evidenceReferences: [],
    });

    const runId = randomUUID();
    store.saveRun({
      id: runId,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      projectId: projId,
      status: 'created',
      executionMode: 'live',
      sequenceNumber: 0,
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {},
    });

    const updated = store.updateRunStatus(runId, 'running');
    expect(updated.status).toBe('running');

    // Illegal transition from 'running' to 'created'
    expect(() => {
      store.updateRunStatus(runId, 'created');
    }).toThrow(/Invalid run status transition/);
  });

  it('rejects duplicate project IDs without replacing the original record', () => {
    const projId = randomUUID();
    const project = {
      id: projId,
      schemaVersion: 1 as const,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      name: 'Original Project',
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      evidenceReferences: [],
    };

    store.saveProject(project);

    expect(() => {
      store.saveProject({
        ...project,
        name: 'Duplicate Project',
      });
    }).toThrow(/Duplicate record ID/);

    expect(store.getProject(projId)?.name).toBe('Original Project');
  });

  it('handles append-only run events with monotonic ordering, uniqueness, and trigger protection against update and delete', () => {
    const projId = randomUUID();
    store.saveProject({
      id: projId,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      name: 'Event Project',
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      evidenceReferences: [],
    });

    const runId = randomUUID();
    store.saveRun({
      id: runId,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      projectId: projId,
      status: 'running',
      executionMode: 'live',
      sequenceNumber: 0,
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: {},
    });

    const eventId1 = randomUUID();
    store.saveRunEvent({
      id: eventId1,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      runId,
      sequenceNumber: 1,
      eventType: 'started',
      payload: {},
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      executionMode: 'live',
      attemptNumber: 1,
      evidenceReferences: [],
    });

    expect(store.listRunEvents(runId)).toHaveLength(1);

    // Reject non-monotonic sequence numbers (e.g. sequence number 1 or 0 when last was 1)
    expect(() => {
      store.saveRunEvent({
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId,
        sequenceNumber: 1, // equal to last
        eventType: 'eq_seq',
        payload: {},
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
        evidenceReferences: [],
      });
    }).toThrow();

    expect(() => {
      store.saveRunEvent({
        id: randomUUID(),
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId,
        sequenceNumber: 0, // less than last
        eventType: 'lower_seq',
        payload: {},
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
        evidenceReferences: [],
      });
    }).toThrow();

    // Verify database triggers prevent run-event UPDATE or DELETE
    expect(() => {
      // @ts-expect-error db exec
      store.db
        .prepare('UPDATE run_events SET event_type = ? WHERE id = ?')
        .run('updated', eventId1);
    }).toThrow();

    expect(() => {
      // @ts-expect-error db exec
      store.db.prepare('DELETE FROM run_events WHERE id = ?').run(eventId1);
    }).toThrow();

    expect(store.listRunEvents(runId)).toHaveLength(1);
  });

  it('supports transactions with commit on success and rollback/rethrow on failure, and rejects async callbacks', () => {
    const projId = randomUUID();

    // Successful synchronous transaction
    store.transaction(() => {
      store.saveProject({
        id: projId,
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        name: 'Tx Project',
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        evidenceReferences: [],
      });
    });

    expect(store.getProject(projId)).not.toBeNull();

    // Reject async / Promise-returning callbacks at runtime
    expect(() => {
      // @ts-expect-error async transaction callbacks are rejected by the public signature
      store.transaction(async () => {
        return 123;
      });
    }).toThrow(/Async callbacks are not permitted/);

    const projId2 = randomUUID();
    // Failed transaction rolls back
    expect(() => {
      store.transaction(() => {
        store.saveProject({
          id: projId2,
          schemaVersion: 1,
          createdAt: validTimestamp,
          correlationId: 'corr_1',
          name: 'Rollback Project',
          sourceRevision: 'rev_1',
          configurationHash: validSha,
          evidenceReferences: [],
        });
        throw new Error('Simulated failure');
      });
    }).toThrow('Simulated failure');

    expect(store.getProject(projId2)).toBeNull();
  });

  it('acquires, renews, expires, and fences durable worker leases', () => {
    const runId = seedRun();
    const start = '2026-03-30T12:00:00.000Z';
    const first = store.acquireWorkerLease({
      runId,
      ownerId: 'worker-a',
      leaseDurationMs: 1_000,
      now: start,
    });
    expect(first).toMatchObject({
      fencingToken: 1,
      previousOwnerId: null,
      previousFencingToken: null,
      previousLeaseExpiresAt: null,
      previousLeaseExpired: false,
    });
    expect(
      store.acquireWorkerLease({
        runId,
        ownerId: 'worker-b',
        leaseDurationMs: 1_000,
        now: start,
      })
    ).toBeNull();

    const second = store.acquireWorkerLease({
      runId,
      ownerId: 'worker-b',
      leaseDurationMs: 1_000,
      now: '2026-03-30T12:00:01.001Z',
    });
    expect(second).toMatchObject({
      fencingToken: 2,
      previousOwnerId: 'worker-a',
      previousFencingToken: 1,
      previousLeaseExpiresAt: '2026-03-30T12:00:01.000Z',
      previousLeaseExpired: true,
    });
    expect(() => store.assertWorkerLease(runId, 'worker-a', 1, '2026-03-30T12:00:01.002Z')).toThrow(
      /expired or fenced/
    );

    const renewed = store.renewWorkerLease({
      runId,
      ownerId: 'worker-b',
      fencingToken: 2,
      leaseDurationMs: 1_000,
      now: '2026-03-30T12:00:01.500Z',
    });
    expect(renewed.expiresAt).toBe('2026-03-30T12:00:02.500Z');
    store.releaseWorkerLease(runId, 'worker-b', 2, '2026-03-30T12:00:02.000Z');
    expect(() => store.assertWorkerLease(runId, 'worker-b', 2, '2026-03-30T12:00:02.001Z')).toThrow(
      /expired or fenced/
    );
  });

  it('revokes a dead owner lease only with its fence and appends a run event', () => {
    const runId = seedRun();
    const first = store.acquireWorkerLease({
      runId,
      ownerId: 'dead-worker',
      leaseDurationMs: 30_000,
      now: validTimestamp,
    });
    if (first === null) throw new Error('Expected initial worker lease');
    const revoke = (expectedOwnerId: string, expectedFencingToken: number) =>
      store.revokeWorkerLeaseForDeadOwner({
        runId,
        expectedOwnerId,
        expectedFencingToken,
        reason: 'kill_all_agents',
      });

    expect(() => revoke('different-worker', first.fencingToken)).toThrow(/owner or fencing token/);
    expect(() => revoke(first.ownerId, first.fencingToken + 1)).toThrow(/owner or fencing token/);
    expect(store.getWorkerLease(runId)).toMatchObject({
      ownerId: first.ownerId,
      fencingToken: first.fencingToken,
      expiresAt: first.expiresAt,
    });

    const revoked = revoke(first.ownerId, first.fencingToken);
    expect(revoked).toMatchObject({
      ownerId: first.ownerId,
      fencingToken: first.fencingToken,
      expiresAt: revoked.updatedAt,
    });
    expect(store.listRunEvents(runId).at(-1)).toMatchObject({
      eventType: 'worker.lease_revoked_by_supervisor',
      payload: {
        ownerId: first.ownerId,
        fencingToken: first.fencingToken,
        reason: 'kill_all_agents',
      },
    });
    expect(
      store.acquireWorkerLease({
        runId,
        ownerId: 'replacement-worker',
        leaseDurationMs: 30_000,
        now: new Date(Date.parse(revoked.expiresAt) + 1).toISOString(),
      })
    ).toMatchObject({ fencingToken: first.fencingToken + 1 });
  });

  it('creates, completes, and lists validated recovery receipts', () => {
    const runId = seedRun();
    const receiptId = randomUUID();
    const resumedAt = validTimestamp;
    const receipt = {
      id: receiptId,
      runId,
      workflowKind: 'agent_review' as const,
      previousOwnerId: 'worker-a',
      previousFencingToken: 1,
      previousLeaseExpiresAt: '2026-03-30T12:00:01.000Z',
      newOwnerId: 'worker-b',
      newFencingToken: 2,
      resumedFromCheckpointId: 'checkpoint-1',
      completedStepsSkipped: ['atlas', 'sample_observation'],
      stepsExecutedAfterResume: [],
      resumedAt,
      completedAt: null,
      outcome: null,
    };

    expect(() => store.createRecoveryReceipt({ ...receipt, newFencingToken: 3 })).toThrow();
    expect(store.createRecoveryReceipt(receipt)).toEqual(receipt);
    expect(store.listRecoveryReceipts(runId)).toEqual([receipt]);

    const completed = store.completeRecoveryReceipt(receiptId, {
      completedAt: '2026-03-30T12:00:05.000Z',
      outcome: 'completed',
      stepsExecutedAfterResume: ['chaos', 'phoenix', 'argus'],
    });
    expect(completed).toMatchObject({
      ...receipt,
      completedAt: '2026-03-30T12:00:05.000Z',
      outcome: 'completed',
      stepsExecutedAfterResume: ['chaos', 'phoenix', 'argus'],
    });
    expect(store.listRecoveryReceipts(runId)).toEqual([completed]);
    expect(() =>
      store.completeRecoveryReceipt(receiptId, {
        completedAt: '2026-03-30T12:00:06.000Z',
        outcome: 'completed',
        stepsExecutedAfterResume: [],
      })
    ).toThrow(/already complete/);
  });

  it('holds ambiguous external operations and preserves known-failure attempt history', () => {
    const runId = seedRun();
    const operation: ExternalOperation = {
      id: randomUUID(),
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_storage',
      runId,
      logicalKey: 'fixture:effect',
      serviceName: 'fixture',
      operationName: 'apply_effect',
      status: 'planned',
      attemptNumber: 1,
      executionMode: 'fixture_test',
      payload: {},
      evidenceReferences: [],
      sourceRevision: 'rev_1',
      configurationHash: validSha,
    };

    const first = store.beginExternalOperation(operation, validTimestamp);
    expect(first.disposition).toBe('started');
    if (first.disposition !== 'started') throw new Error('Expected first operation to start');
    const ambiguous = store.beginExternalOperation(operation, '2026-03-30T12:00:01Z');
    expect(ambiguous.disposition).toBe('ambiguous');
    if (ambiguous.disposition !== 'ambiguous')
      throw new Error('Expected the started operation to be ambiguous');
    expect(ambiguous.operation.status).toBe('unknown');
    expect(store.listExternalOperations(runId)).toHaveLength(1);

    store.transitionExternalOperation(first.operation.id, 'reconciled', {}, '2026-03-30T12:00:02Z');
    expect(store.beginExternalOperation(operation, '2026-03-30T12:00:03Z').disposition).toBe(
      'already_completed'
    );

    const interruptedOperation: ExternalOperation = {
      ...operation,
      logicalKey: 'fixture:interrupted',
    };
    const interrupted = store.beginExternalOperation(interruptedOperation, validTimestamp);
    if (interrupted.disposition !== 'started')
      throw new Error('Expected interrupted fixture to start');
    store.transitionExternalOperation(
      interrupted.operation.id,
      'interrupted',
      {},
      '2026-03-30T12:00:04Z'
    );
    expect(
      store.beginExternalOperation(interruptedOperation, '2026-03-30T12:00:05Z').disposition
    ).toBe('ambiguous');

    const retryOperation: ExternalOperation = { ...operation, logicalKey: 'fixture:known-failure' };
    const retryFirst = store.beginExternalOperation(retryOperation, validTimestamp);
    if (retryFirst.disposition !== 'started') throw new Error('Expected retry fixture to start');
    store.transitionExternalOperation(
      retryFirst.operation.id,
      'failed',
      {},
      '2026-03-30T12:00:05Z'
    );
    const retry = store.beginExternalOperation(retryOperation, '2026-03-30T12:00:06Z');
    expect(retry.disposition).toBe('started');
    if (retry.disposition !== 'started') throw new Error('Expected failed operation to be retried');
    expect(retry.operation.attemptNumber).toBe(2);
    expect(store.listExternalOperations(runId)).toHaveLength(4);
  });

  it('rejects persisted prompt and private-reasoning fields without writing their values', () => {
    const projectId = randomUUID();
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_storage',
      name: 'No private reasoning',
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      evidenceReferences: [],
    });
    const runId = randomUUID();

    expect(() =>
      store.saveRun({
        id: runId,
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_storage',
        projectId,
        status: 'created',
        executionMode: 'fixture_test',
        sequenceNumber: 0,
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        attemptNumber: 1,
        evidenceReferences: [],
        metadata: { private_reasoning: 'do not persist this text' },
      })
    ).toThrow(/Private prompt or reasoning data/);
    expect(store.getRun(runId)).toBeNull();
  });
});
