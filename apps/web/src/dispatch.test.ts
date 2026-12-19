import { describe, it, expect } from 'vitest';
import { validateDispatchProps } from '../api/dispatch';

describe('Dispatch view & contract', () => {
  it('validates dispatch props correctly', () => {
    const valid = {
      report: {
        version: 1 as const,
        runId: 'run-1',
        generatedAt: '2026-12-19T02:00:00Z',
        headline: 'Test headline',
        summary: 'Test summary',
        stats: {
          applicationInterruptions: 1,
          workerInterruptions: 0,
          uniqueDefects: 2,
          repeatedFailures: 0,
          candidates: 3,
          acceptedForReview: 1,
        },
        incident: null,
        verified: { title: 'v', evidence: [] },
        rejected: { title: 'r', evidence: [] },
        recoveryReceipts: [],
        sonar: 'passed' as const,
        decisions: [],
        evidence: [],
        limitations: [],
      },
      isSample: true,
      mode: 'fixture_test' as const,
    };

    const parsed = validateDispatchProps(valid);
    expect(parsed.success).toBe(true);
  });
});
