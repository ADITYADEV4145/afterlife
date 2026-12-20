import { describe, expect, it } from 'vitest';
import type { CampaignWorkerRecord } from '@afterlife/storage';
import { canSignalRegisteredWorker, readProcessStartTicks } from './process.js';

const worker: CampaignWorkerRecord = {
  id: 'worker-1',
  campaignId: 'campaign-1',
  runId: 'run-1',
  role: 'agent_review',
  expectedRunMode: 'fixture_test',
  scheduleEvidence: {},
  phase: 'start',
  pid: 100,
  processStartTicks: '12345',
  startedAt: '2026-01-01T00:00:00.000Z',
  endedAt: null,
  exitCode: null,
  exitSignal: null,
  terminatedBySupervisor: false,
};

describe('registered process ownership guard', () => {
  it('rejects an unregistered PID and a PID whose start ticks changed', () => {
    expect(
      canSignalRegisteredWorker({
        worker: null,
        campaignId: worker.campaignId,
        pid: worker.pid,
        registeredStartTicks: worker.processStartTicks,
        currentStartTicks: worker.processStartTicks,
        runStatus: 'running',
      })
    ).toBe(false);
    expect(
      canSignalRegisteredWorker({
        worker,
        campaignId: worker.campaignId,
        pid: worker.pid,
        registeredStartTicks: worker.processStartTicks,
        currentStartTicks: '99999',
        runStatus: 'running',
      })
    ).toBe(false);
  });

  it('refuses to signal a worker whose run is terminal', () => {
    expect(
      canSignalRegisteredWorker({
        worker,
        campaignId: worker.campaignId,
        pid: worker.pid,
        registeredStartTicks: worker.processStartTicks,
        currentStartTicks: worker.processStartTicks,
        runStatus: 'completed',
      })
    ).toBe(false);
  });

  it('reads the current process start ticks from procfs', () => {
    expect(readProcessStartTicks(process.pid)).toMatch(/^\d+$/);
  });
});
