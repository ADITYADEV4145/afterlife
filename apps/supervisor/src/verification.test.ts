import { describe, expect, it } from 'vitest';
import type { CampaignWorkerRecord } from '@afterlife/storage';
import { workerTerminationFinding } from './verification.js';

const worker: CampaignWorkerRecord = {
  id: 'worker-termination-test',
  campaignId: 'campaign-test',
  runId: 'run-test',
  role: 'agent_review',
  expectedRunMode: 'fixture_test',
  scheduleEvidence: {},
  phase: 'start',
  pid: 1234,
  processStartTicks: '123456',
  startedAt: '2026-01-01T00:00:00.000Z',
  endedAt: '2026-01-01T00:00:01.000Z',
  exitCode: 1,
  exitSignal: null,
  terminatedBySupervisor: false,
};

describe('worker termination verification', () => {
  it('finds a nonzero or signalled exit without an interruption', () => {
    expect(workerTerminationFinding(worker, new Set())).toBe(
      'worker_terminated_without_interruption:worker-termination-test'
    );
    expect(
      workerTerminationFinding({ ...worker, exitCode: 0, exitSignal: 'SIGTERM' }, new Set())
    ).toBe('worker_terminated_without_interruption:worker-termination-test');
  });

  it('does not report a worker termination that has an interruption', () => {
    expect(workerTerminationFinding(worker, new Set([worker.id]))).toBeNull();
    expect(workerTerminationFinding({ ...worker, exitCode: 0 }, new Set())).toBeNull();
  });
});
