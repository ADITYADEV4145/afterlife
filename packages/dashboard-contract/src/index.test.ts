import { describe, expect, it } from 'vitest';
import { campaignVerificationSchema } from './index.js';

describe('campaign verification contract', () => {
  it('preserves notes and defaults them for older results', () => {
    const note = 'restart time inferred from recovery receipt';
    expect(
      campaignVerificationSchema.parse({
        campaignId: 'campaign-1',
        ok: true,
        findings: [],
        notes: [note],
      })
    ).toEqual({
      campaignId: 'campaign-1',
      ok: true,
      findings: [],
      notes: [note],
    });
    expect(
      campaignVerificationSchema.parse({
        campaignId: 'campaign-1',
        ok: true,
        findings: [],
      })
    ).toEqual({
      campaignId: 'campaign-1',
      ok: true,
      findings: [],
      notes: [],
    });
  });
});
