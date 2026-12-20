import type {
  Candidate,
  Experiment,
  Incident,
  Project,
  Receipt,
  Replay,
  Report,
  Run,
  RunEvent,
  Supervisor,
} from './api/contract';
import { measured } from '@afterlife/dashboard-contract';

const original = 'sample-original';
const runId = 'sample-checkout-run';
const evidence = 'sample-orphaned-authorization';
const configuration = 'Seed 42 · interrupt after authorization · 500 ms timeout';
const project: Project = {
  id: 'sample-checkout',
  name: 'Checkout fixture',
  description: 'An illustrative checkout and its durable effects.',
  components: [
    { id: 'sample-client', name: 'Checkout client', kind: 'client' },
    { id: 'sample-app', name: 'Application', kind: 'process' },
    { id: 'sample-payment', name: 'Simulated payments', kind: 'service' },
    { id: 'sample-orders', name: 'Order storage', kind: 'database' },
    { id: 'sample-inventory', name: 'Inventory', kind: 'database' },
    { id: 'sample-outbox', name: 'Confirmation outbox', kind: 'queue' },
  ],
  edges: [
    'sample-client',
    'sample-payment',
    'sample-orders',
    'sample-inventory',
    'sample-outbox',
  ].map((id) =>
    id === 'sample-client' ? { from: id, to: 'sample-app' } : { from: 'sample-app', to: id }
  ),
};
const run: Run = {
  id: runId,
  projectId: project.id,
  mode: 'fixture_test',
  status: 'completed',
  startedAt: '2026-12-19T02:00:00Z',
  elapsedMs: 6000,
  revision: original,
  checkpoint: 'sample-checkout-restarted',
  currentAgent: null,
  metrics: {
    experimentsCompleted: 1,
    experimentsDeclared: 1,
    confirmedFailures: 1,
    experimentsWithViolations: 1,
    invariantViolations: 1,
    verifiedRepairs: 0,
    unresolvedDecisions: 1,
    boundariesReached: 1,
    boundariesDeclared: 2,
  },
  agents: [
    {
      id: 'CHAOS',
      status: 'completed',
      task: 'Interrupt after authorization',
      completed: 1,
      action: 'Recorded a missing order',
      observedAt: '2026-12-19T02:00:06Z',
      handoff: null,
      waitingReason: null,
      evidence,
    },
  ],
  integrations: {
    omega: 'unavailable',
    tirion: 'unavailable',
    vortex: 'unavailable',
    sonar: 'unavailable',
  },
};
const incident: Incident = {
  id: 'sample-payment-incident',
  title: 'Payment interrupted after authorization',
  severity: 'high',
  severityReason: 'An authorization outlived the checkout process without a corresponding order.',
  fingerprint: 'sample-orphaned-authorization',
  invariant: 'An authorized payment has a persisted order or an explicit compensation.',
  reproduction: 'Interrupt checkout after authorization, before order persistence.',
  originalRevision: original,
  candidateRevision: 'sample-candidate',
  evidence: [evidence],
};
const frames: Replay['original']['frames'] = [
  {
    id: 'sample-authorized',
    runId,
    sequence: 1,
    kind: 'authorization',
    timestamp: '2026-12-19T02:00:01Z',
    title: 'Authorization granted',
    detail: 'The sample payment was authorized before an order was written.',
    componentId: 'sample-payment',
    boundary: 'sample-authorization',
    operationId: 'sample-checkout-order',
    state: {
      paymentLedger: [{ id: 'sample-payment-1', status: 'authorized', amountMinor: 4999 }],
      orderCount: 0,
      inventory: { widget: 10 },
      confirmationCount: 0,
      applicationState: 'available',
    },
  },
  {
    id: 'sample-interrupted',
    runId,
    sequence: 2,
    kind: 'application_interrupted',
    timestamp: '2026-12-19T02:00:02Z',
    title: 'Application interrupted',
    detail: 'Checkout is unavailable. The authorization remains recorded.',
    componentId: 'sample-app',
    boundary: 'sample-after-authorization',
    state: { applicationState: 'unavailable' },
  },
  {
    id: 'sample-recovered',
    runId,
    sequence: 3,
    kind: 'application_recovered',
    timestamp: '2026-12-19T02:00:03Z',
    title: 'Application restarted',
    componentId: 'sample-app',
    state: { applicationState: 'available' },
  },
  {
    id: 'sample-violated',
    runId,
    sequence: 4,
    kind: 'invariant_violated',
    timestamp: '2026-12-19T02:00:06Z',
    title: 'Authorization has no persisted order',
    detail: 'The sample ledger still contains the authorization and measured order count is zero.',
    componentId: 'sample-orders',
    boundary: 'sample-after-authorization',
    state: { orderCount: 0 },
  },
];
const events: RunEvent[] = frames;
const experiments: Experiment[] = [
  {
    id: 'sample-case',
    class: 'Crash consistency',
    boundary: 'sample-after-authorization',
    revision: original,
    seed: '42',
    configuration,
    expected: 'Persist an order or compensate authorization.',
    observed: 'Authorization persisted; no corresponding order.',
    attempts: [{ id: 'sample-attempt', status: 'failed', observed: 'No order after restart' }],
    evaluations: [{ invariant: 'Order accompanies authorization', outcome: 'violated', evidence }],
    incidentId: incident.id,
  },
];
const replay: Replay[] = [
  {
    incidentId: incident.id,
    original: { revision: original, outcome: 'violated', frames },
    candidate: null,
    configuration,
    reason:
      'Illustrative snapshots for the checkout interruption. No candidate execution was recorded.',
  },
];
const candidates: Candidate[] = [
  {
    id: 'sample-repair',
    incidentId: incident.id,
    revision: 'sample-candidate',
    title: 'Reconcile authorization on restart',
    investigation: 'The sample authorization remains present after the application restarts.',
    verdict: 'inconclusive',
    reason: 'No candidate execution or quality result is available.',
    sonar: 'unavailable',
    verification: [{ label: 'Original scenario replay', mandatory: true, status: 'unavailable' }],
    evidence,
    diff: 'sample-review-diff',
  },
];
const supervisor: Supervisor = {
  enabled: false,
  status: 'unavailable',
  runId,
  workerId: null,
  operation: null,
  checkpoint: null,
  completedOperations: [],
  artifactDigests: [],
  workflowId: null,
};
const receipts: Receipt[] = [
  {
    id: 'sample-reconciliation-receipt',
    runId,
    previousWorkerId: null,
    newWorkerId: null,
    previousFencingToken: 4,
    fencingToken: 5,
    previousOwnerExpiresAt: '2026-12-19T02:00:08.000Z',
    skippedSteps: ['Persist checkout intent', 'Authorize payment'],
    reexecutedSteps: ['Reconcile order'],
    checkpoint: 'sample-checkpoint-authorization',
    workflowId: null,
    completedBefore: [],
    reused: [],
    newlyCompleted: [],
    retried: [],
    ambiguous: ['sample-order-persistence'],
    interruptedAttempts: [],
    reconciled: [],
    remaining: ['sample-order-persistence'],
    duplicateEffects: null,
    durationMs: null,
  },
];
const report: Report = {
  version: 1,
  handover: {
    version: 1,
    id: 'sample-handover',
    source: 'SAMPLE',
    runId,
    campaignId: null,
    repository: project.name,
    branch: null,
    revision: null,
    start: run.startedAt,
    completion: '2026-12-19T02:05:00Z',
    generatedAt: '2026-12-19T02:05:00Z',
    timezone: 'UTC',
    outcome: 'ATTENTION_REQUIRED',
    outcomeSources: [{ kind: 'incident', id: incident.id, runId }],
    headline: 'The payment outlived the checkout',
    nextAction: 'Replay the authorization failure before reviewing a candidate.',
    priorityIncident: { kind: 'incident', id: incident.id, runId },
    measurements: {
      elapsedMs: measured(Date.parse('2026-12-19T02:05:00Z') - Date.parse(run.startedAt), [
        { kind: 'run', id: runId, runId },
      ]),
      activeExecutionMs: measured(null, []),
      workflows: measured(null, []),
      scenarios: measured(
        experiments.length,
        experiments.map((entry) => ({ kind: 'scenario', id: entry.id, runId }))
      ),
      incidents: measured(1, [{ kind: 'incident', id: incident.id, runId }]),
      agentInterruptions: measured(null, []),
      successfulRecoveries: measured(null, []),
      failedRecoveries: measured(null, []),
      unknownRecoveries: measured(null, []),
      medianRecoveryMs: measured(null, []),
      repeatedWork: measured(null, []),
      acceptedRepairs: measured(0, [{ kind: 'repair', id: candidates[0]!.id, runId }]),
      rejectedRepairs: measured(null, []),
      pendingRepairs: measured(
        candidates.length,
        candidates.map((entry) => ({ kind: 'repair', id: entry.id, runId }))
      ),
      unresolvedIncidents: measured(1, [{ kind: 'incident', id: incident.id, runId }]),
      verificationMs: measured(null, []),
    },
    sonar: 'unavailable',
    tirion: [],
    cost: null,
    limitations: [
      'Illustrative sample only. No provider delivery, live agent execution, or recovery was observed.',
    ],
    timeline: [
      { at: run.startedAt, title: 'Campaign started', source: { kind: 'run', id: runId, runId } },
      {
        at: '2026-12-19T02:01:00Z',
        title: 'Authorization failure observed',
        source: { kind: 'incident', id: incident.id, runId },
      },
      {
        at: '2026-12-19T02:05:00Z',
        title: 'Campaign completed',
        source: { kind: 'run', id: runId, runId },
      },
    ],
    evidence: [{ kind: 'artifact', id: evidence, runId }],
  },
  runId,
  generatedAt: '2026-12-19T02:05:00Z',
  headline: 'The payment outlived the checkout',
  summary:
    'In this illustrative run, checkout restarted without an order for the authorized payment.',
  stats: {
    applicationInterruptions: 1,
    workerInterruptions: null,
    uniqueDefects: 1,
    repeatedFailures: 0,
    candidates: 1,
    acceptedForReview: 0,
  },
  incident,
  verified: { title: 'No candidates verified', evidence: [] },
  rejected: { title: 'No candidate rejection recorded', evidence: [] },
  recoveryReceipts: receipts,
  sonar: 'unavailable',
  decisions: ['Review the candidate only after repeating the original scenario.'],
  evidence: [evidence],
  limitations: ['Sample data only. No backend, sponsor analysis, or worker recovery was observed.'],
};
const artifacts: Record<string, string> = {
  'sample-review-diff':
    'diff --git a/order-status.ts b/order-status.ts\n--- a/order-status.ts\n+++ b/order-status.ts\n@@ -1 +1 @@\n-export const label = "pending";\n+export const label = "awaiting reconciliation";\n',
  [evidence]:
    'SAMPLE ONLY: The illustrative checkout has one authorization and no persisted corresponding order.',
};

export const sample = {
  project,
  run,
  events,
  experiments,
  incidents: [incident],
  replay,
  candidates,
  supervisor,
  receipts,
  report,
  artifacts,
};
