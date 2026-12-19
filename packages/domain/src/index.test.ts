import { describe, it, expect } from 'vitest';
import { dirname } from 'node:path';
import {
  compareCodeUnits,
  trustedChildPath,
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
  notificationDeliverySchema,
  verificationResultSchema,
  artifactSchema,
  externalOperationSchema,
  runEventSchema,
  morningReportSchema,
  transitionRunStatus,
  transitionExternalOperationStatus,
  transitionRepairCandidateStatus,
  transitionExperimentStatus,
} from '../src/index.js';

describe('Shared Helpers', () => {
  it('compareCodeUnits sorts correctly without locale awareness', () => {
    expect(compareCodeUnits('abc', 'abd')).toBe(-1);
    expect(compareCodeUnits('abd', 'abc')).toBe(1);
    expect(compareCodeUnits('abc', 'abc')).toBe(0);
    expect(compareCodeUnits('Z', 'a')).toBe(-1);
  });

  it('trustedChildPath initializes with dirname(process.execPath) directly, adds unique directories from absolute configured binaries and fixed system directories in exact first-seen order without inspecting inherited PATH', () => {
    const originalPath = process.env.PATH;
    const expectedExecDir = dirname(process.execPath);

    try {
      process.env.PATH = '/malicious/directory:/bin';
      const configuredBinaries = ['/opt/tools/tirion', '/opt/tools/git', '/opt/extra/binary'];
      const trusted = trustedChildPath(configuredBinaries);
      const parts = trusted.split(':');

      expect(parts).toEqual([
        ...new Set([
          expectedExecDir,
          '/opt/tools',
          '/opt/extra',
          '/usr/local/sbin',
          '/usr/local/bin',
          '/usr/sbin',
          '/usr/bin',
          '/sbin',
          '/bin',
        ]),
      ]);
      expect(parts).not.toContain('/malicious/directory');
    } finally {
      process.env.PATH = originalPath;
    }
  });
});

describe('State Transitions & External Operation Contract', () => {
  it('handles valid and invalid run status transitions', () => {
    expect(transitionRunStatus('created', 'queued')).toBe('queued');
    expect(transitionRunStatus('queued', 'running')).toBe('running');
    expect(transitionRunStatus('running', 'completed')).toBe('completed');
    expect(() => transitionRunStatus('completed', 'running')).toThrow();
  });

  it('handles valid external operation statuses and rejects cancelled', () => {
    expect(transitionExternalOperationStatus('planned', 'started')).toBe('started');
    expect(transitionExternalOperationStatus('started', 'completed')).toBe('completed');
    expect(transitionExternalOperationStatus('completed', 'reconciled')).toBe('reconciled');
    expect(transitionExternalOperationStatus('planned', 'skipped_with_reason')).toBe(
      'skipped_with_reason'
    );
    expect(() => transitionExternalOperationStatus('reconciled', 'started')).toThrow();
    // Verify cancelled is not allowed in external operation status schema
    expect(() =>
      externalOperationSchema.parse({
        id: 'ext_cancel',
        schemaVersion: 1,
        createdAt: '2026-03-30T12:00:00Z',
        correlationId: 'corr_1',
        runId: 'run_1',
        logicalKey: 'key_1',
        serviceName: 'github',
        operationName: 'test',
        status: 'cancelled',
        attemptNumber: 1,
        executionMode: 'live',
        payload: {},
        sourceRevision: 'rev_1',
        configurationHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      })
    ).toThrow();
  });

  it('handles valid and invalid repair candidate status transitions', () => {
    expect(transitionRepairCandidateStatus('proposed', 'approved')).toBe('approved');
    expect(transitionRepairCandidateStatus('approved', 'applied')).toBe('applied');
    expect(transitionRepairCandidateStatus('applied', 'verified')).toBe('verified');
    expect(() => transitionRepairCandidateStatus('verified', 'proposed')).toThrow();
  });

  it('handles valid and invalid experiment status transitions', () => {
    expect(transitionExperimentStatus('planned', 'running')).toBe('running');
    expect(transitionExperimentStatus('running', 'completed')).toBe('completed');
    expect(() => transitionExperimentStatus('completed', 'running')).toThrow();
  });
});

describe('Zod Domain Schemas & Security/Digest Constraints', () => {
  const validTimestamp = '2026-03-30T12:00:00Z';
  const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  it('validates Project schema and rejects unknown keys, invalid digests, and removed run-only fields', () => {
    const valid = {
      id: 'proj_1',
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      name: 'Test Project',
      sourceRevision: 'git_rev_123',
      configurationHash: validSha,
    };
    const parsed = projectSchema.parse(valid);
    expect(parsed.id).toBe('proj_1');

    const invalidWithExtra = { ...valid, unknownKey: true };
    expect(() => projectSchema.parse(invalidWithExtra)).toThrow();

    const invalidHash = { ...valid, configurationHash: 'short_hash' };
    expect(() => projectSchema.parse(invalidHash)).toThrow();

    // Verify removed run-only fields executionMode and attemptNumber are rejected or ignored
    const withExecutionMode = { ...valid, executionMode: 'live' };
    expect(() => projectSchema.parse(withExecutionMode)).toThrow();

    const withAttemptNumber = { ...valid, attemptNumber: 1 };
    expect(() => projectSchema.parse(withAttemptNumber)).toThrow();
  });

  it('validates AgentInvocation schema with discriminated outcome, status matching, and rejects raw prompt or response fields', () => {
    const validInvocation = {
      id: 'inv_1',
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      runId: 'run_1',
      agentId: 'ag_1',
      status: 'completed',
      model: 'gemini-3.5-flash-lite',
      executionMode: 'live',
      attemptNumber: 1,
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      inputDigest: validSha,
      outputDigest: validSha,
      outcome: { outcome: 'completed', outputDigest: validSha },
    };
    const parsed = agentInvocationSchema.parse(validInvocation);
    expect(parsed.inputDigest).toBe(validSha);

    const withRawPrompt = { ...validInvocation, prompt: 'sensitive prompt text' };
    expect(() => agentInvocationSchema.parse(withRawPrompt)).toThrow();

    const withRawResponse = { ...validInvocation, response: 'sensitive response text' };
    expect(() => agentInvocationSchema.parse(withRawResponse)).toThrow();

    const invalidOutcome = { ...validInvocation, outcome: { outcome: 'success' } };
    expect(() => agentInvocationSchema.parse(invalidOutcome)).toThrow();

    // Test status mismatch with outcome.outcome
    const statusMismatch = {
      ...validInvocation,
      status: 'failed',
      outcome: { outcome: 'completed' },
    };
    expect(() => agentInvocationSchema.parse(statusMismatch)).toThrow();
  });

  it('validates QualityAnalysis schema across all allowed application statuses and sonar gate values', () => {
    for (const status of [
      'pending',
      'passed',
      'failed',
      'unavailable',
      'stale',
      'unknown',
    ] as const) {
      const qa = {
        id: 'qa_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        projectId: 'proj_1',
        runId: 'run_1',
        sonarProjectKey: 'proj_key',
        applicationStatus: status,
        sonarGateValue: 'OK',
        metrics: {},
        issuesCount: 0,
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
      };
      const parsed = qualityAnalysisSchema.parse(qa);
      expect(parsed.applicationStatus).toBe(status);
      expect(parsed.sonarGateValue).toBe('OK');
    }

    // Invalid quality status should throw
    const invalidQa = {
      id: 'qa_2',
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      projectId: 'proj_1',
      runId: 'run_1',
      sonarProjectKey: 'proj_key',
      applicationStatus: 'invalid_status',
      metrics: {},
      issuesCount: 0,
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      executionMode: 'live',
      attemptNumber: 1,
    };
    expect(() => qualityAnalysisSchema.parse(invalidQa)).toThrow();
  });

  it('requires a positive version and opaque logical reference for artifacts', () => {
    const artifact = {
      id: 'artifact_1',
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      runId: 'run_1',
      version: 1,
      name: 'report.json',
      contentType: 'application/json',
      sizeBytes: 2,
      digestSha256: validSha,
      logicalReference: 'artifact:report_1',
      sourceRevision: 'rev_1',
      configurationHash: validSha,
      executionMode: 'fixture_test',
      attemptNumber: 1,
    };

    expect(artifactSchema.parse(artifact)).toEqual(artifact);
    expect(() => artifactSchema.parse({ ...artifact, version: 0 })).toThrow();
    expect(() =>
      artifactSchema.parse({ ...artifact, logicalReference: 'artifact:../secret' })
    ).toThrow();
  });

  it('validates ExternalOperation with blank/defined skipReason rules on skipped and non-skipped statuses', () => {
    const baseExt = {
      id: 'ext_1',
      schemaVersion: 1,
      createdAt: validTimestamp,
      correlationId: 'corr_1',
      runId: 'run_1',
      logicalKey: 'op_key_1',
      serviceName: 'github',
      operationName: 'create_issue',
      attemptNumber: 1,
      executionMode: 'live',
      payload: {},
      sourceRevision: 'rev_1',
      configurationHash: validSha,
    };

    // skipped_with_reason requires a trimmed non-empty reason
    expect(() =>
      externalOperationSchema.parse({
        ...baseExt,
        status: 'skipped_with_reason',
        skipReason: '   ',
      })
    ).toThrow();

    expect(
      externalOperationSchema.parse({
        ...baseExt,
        status: 'skipped_with_reason',
        skipReason: ' rate limited ',
      })
    ).toMatchObject({ skipReason: 'rate limited' });

    // non-skipped status cannot have a defined skipReason
    expect(() =>
      externalOperationSchema.parse({
        ...baseExt,
        status: 'completed',
        skipReason: 'unexpected reason',
      })
    ).toThrow();

    expect(() =>
      externalOperationSchema.parse({
        ...baseExt,
        status: 'completed',
        skipReason: '   ',
      })
    ).toThrow();

    expect(() =>
      externalOperationSchema.parse({
        ...baseExt,
        status: 'completed',
      })
    ).not.toThrow();
  });

  it('validates remaining versioned domain record schemas', () => {
    expect(
      runSchema.parse({
        id: 'run_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        projectId: 'proj_1',
        status: 'running',
        executionMode: 'live',
        sequenceNumber: 0,
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        attemptNumber: 1,
      })
    ).toBeDefined();

    expect(
      workflowCheckpointSchema.parse({
        id: 'cp_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        sequenceNumber: 1,
        nodeId: 'node_a',
        stateData: {},
        completedNodes: [],
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
        evidenceReferences: [],
      })
    ).toBeDefined();

    expect(
      agentIdentitySchema.parse({
        id: 'ag_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        name: 'ATLAS',
        role: 'coordinator',
        provider: 'google',
        model: 'gemini-3.5-flash-lite',
        capabilities: ['reasoning'],
      })
    ).toBeDefined();

    expect(
      agentHandoffSchema.parse({
        id: 'ho_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        fromAgentId: 'ag_1',
        toAgentId: 'ag_2',
        contextDigest: validSha,
        contextReferences: ['artifact:ref_1'],
        parentInvocationId: 'inv_1',
        reason: 'testing handoff',
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
        evidenceReferences: [],
      })
    ).toBeDefined();

    // Reject contextPayload if present instead of contextDigest
    expect(() =>
      agentHandoffSchema.parse({
        id: 'ho_2',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        fromAgentId: 'ag_1',
        toAgentId: 'ag_2',
        contextPayload: { prompt: 'secret' },
        reason: 'testing handoff',
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
        evidenceReferences: [],
      })
    ).toThrow();

    expect(
      experimentPlanSchema.parse({
        id: 'plan_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        projectId: 'proj_1',
        name: 'Payment interruption',
        hypothesis: 'The order remains uncommitted without payment.',
        targetSubsystem: 'checkout',
        injectionParameters: { interruption: 'before_commit' },
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'fixture_test',
        attemptNumber: 1,
        evidenceReferences: [],
      })
    ).toBeDefined();

    expect(
      experimentSchema.parse({
        id: 'experiment_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        planId: 'plan_1',
        runId: 'run_1',
        status: 'planned',
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'fixture_test',
        attemptNumber: 1,
        evidenceReferences: [],
      })
    ).toBeDefined();

    expect(
      experimentAttemptSchema.parse({
        id: 'attempt_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        experimentId: 'experiment_1',
        attemptNumber: 1,
        outcomeResult: { outcome: 'success' },
        durationMs: 0,
        executionMode: 'fixture_test',
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        evidenceReferences: [],
      })
    ).toBeDefined();

    expect(
      observationSchema.parse({
        id: 'observation_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        source: 'sample-app',
        metricName: 'order_committed',
        value: 0,
        dimensions: {},
        capturedAt: validTimestamp,
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'fixture_test',
        attemptNumber: 1,
        evidenceReferences: [],
      })
    ).toBeDefined();

    expect(
      invariantSchema.parse({
        id: 'invariant_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        projectId: 'proj_1',
        name: 'Payment before order commit',
        expression: 'payment_captured precedes order_committed',
        severity: 'high',
      })
    ).toBeDefined();

    expect(
      invariantEvaluationSchema.parse({
        id: 'evaluation_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        invariantId: 'invariant_1',
        evaluationOutcome: { outcome: 'satisfied', evidenceReferences: [] },
        sequenceNumber: 0,
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'fixture_test',
        attemptNumber: 1,
      })
    ).toBeDefined();

    expect(
      failureSchema.parse({
        id: 'failure_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        component: 'checkout',
        errorType: 'InvariantViolation',
        message: 'Order commit was observed before payment.',
        structuredDetails: {},
        evidenceReferences: [],
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'fixture_test',
        attemptNumber: 1,
      })
    ).toBeDefined();

    expect(
      repairCandidateSchema.parse({
        id: 'repair_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        failureId: 'failure_1',
        runId: 'run_1',
        status: 'proposed',
        patchContent: 'candidate patch',
        rationale: 'Preserve transaction ordering.',
        confidenceScore: 0.5,
        agentId: 'phoenix',
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'fixture_test',
        attemptNumber: 1,
      })
    ).toBeDefined();

    expect(
      verificationResultSchema.parse({
        id: 'verification_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        repairCandidateId: 'repair_1',
        runId: 'run_1',
        verificationOutcome: {
          outcome: 'passed',
          verificationStatus: 'passed',
          evidenceReferences: [],
        },
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'fixture_test',
        attemptNumber: 1,
      })
    ).toBeDefined();

    expect(
      artifactSchema.parse({
        id: 'art_1',
        schemaVersion: 1,
        version: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        name: 'log.txt',
        contentType: 'text/plain',
        sizeBytes: 1024,
        digestSha256: validSha,
        logicalReference: 'artifact:log_123',
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
      })
    ).toBeDefined();

    // Reject path-like logicalReference in Artifact
    expect(() =>
      artifactSchema.parse({
        id: 'art_2',
        schemaVersion: 1,
        version: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        name: 'log.txt',
        contentType: 'text/plain',
        sizeBytes: 1024,
        digestSha256: validSha,
        logicalReference: 'artifact:run_1/log.txt',
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
      })
    ).toThrow();

    expect(() =>
      artifactSchema.parse({
        id: 'art_3',
        schemaVersion: 1,
        version: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        name: '../log.txt',
        contentType: 'text/plain',
        sizeBytes: 1024,
        digestSha256: validSha,
        logicalReference: 'artifact:log_123',
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
      })
    ).toThrow();

    expect(
      externalOperationSchema.parse({
        id: 'ext_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        logicalKey: 'op_key_1',
        serviceName: 'github',
        operationName: 'create_issue',
        status: 'skipped_with_reason',
        attemptNumber: 1,
        executionMode: 'live',
        skipReason: 'rate limited',
        payload: {},
        sourceRevision: 'rev_1',
        configurationHash: validSha,
      })
    ).toBeDefined();

    expect(
      runEventSchema.parse({
        id: 'evt_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        runId: 'run_1',
        sequenceNumber: 0,
        eventType: 'RUN_STARTED',
        agentId: 'ag_1',
        operationId: 'op_1',
        payload: {},
        sourceRevision: 'rev_1',
        configurationHash: validSha,
        executionMode: 'live',
        attemptNumber: 1,
        evidenceReferences: [],
      })
    ).toBeDefined();

    const sendingDelivery = {
      runId: 'run_1',
      channelId: 'slack-main',
      reportDigest: validSha,
      status: 'sending' as const,
      recipientMasked: 'webhook',
      payloadSha256: validSha,
      createdAt: validTimestamp,
      updatedAt: validTimestamp,
    };
    expect(notificationDeliverySchema.parse(sendingDelivery)).toEqual(sendingDelivery);
    expect(() =>
      notificationDeliverySchema.parse({ ...sendingDelivery, status: 'sent' })
    ).toThrow();
    expect(() =>
      notificationDeliverySchema.parse({
        ...sendingDelivery,
        status: 'failed',
        errorCode: 'https://smtp.example/secret',
      })
    ).toThrow();

    expect(
      morningReportSchema.parse({
        id: 'rep_m_1',
        schemaVersion: 1,
        createdAt: validTimestamp,
        correlationId: 'corr_1',
        projectId: 'proj_1',
        reportDate: '2026-03-30',
        summaryText: 'All systems operational',
        totalRuns: 10,
        successfulRuns: 10,
        failedRuns: 0,
        activeInvariantsCount: 5,
        unresolvedFailuresCount: 0,
        recommendations: [],
      })
    ).toBeDefined();
  });
});
