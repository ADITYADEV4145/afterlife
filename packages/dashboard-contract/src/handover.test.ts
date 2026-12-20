import { describe, expect, it } from 'vitest';
import { classifyCampaign, measured, reportSource } from './handover.js';

describe('canonical handover', () => {
  it('does not turn missing evidence into campaign success', () => {
    const completed = {
      failed: false,
      partial: false,
      completed: true,
      unresolved: 0,
      ready: 0,
      mandatoryEvidenceAvailable: false,
    };
    expect(classifyCampaign(completed)).toBe('INCONCLUSIVE');
    expect(classifyCampaign({ ...completed, unresolved: 2 })).toBe('ATTENTION_REQUIRED');
    expect(classifyCampaign({ ...completed, mandatoryEvidenceAvailable: true })).toBe('HEALTHY');
  });

  it('distinguishes measured zero and source-free counts', () => {
    const source = { kind: 'campaign', id: 'campaign', runId: 'run' } as const;
    expect(measured(0, [source])).toEqual({ confidence: 'MEASURED', value: 0, sources: [source] });
    expect(measured(0, [])).toEqual({ confidence: 'UNAVAILABLE', value: null, sources: [] });
  });

  it('preserves the difference between synthetic operating modes', () => {
    expect(reportSource('fixture_test', true)).toBe('SAMPLE');
    expect(reportSource('fixture_test')).toBe('FIXTURE_TEST');
    expect(reportSource('recorded_replay')).toBe('RECORDED_REPLAY');
    expect(reportSource('live')).toBe('LIVE');
  });
});
