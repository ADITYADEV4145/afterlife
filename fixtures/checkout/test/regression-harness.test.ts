import { describe, expect, it } from 'vitest';
import { replaySameIntentRetry } from '../src/regression-harness.js';

describe('checkout regression harness', () => {
  it('replays a sequential same-intent retry against both fixture variants', async () => {
    const seeded = await replaySameIntentRetry({ variant: 'seeded_teaching' });
    expect(Object.values(seeded).some((count) => count > 1)).toBe(true);

    await expect(replaySameIntentRetry({ variant: 'reference' })).resolves.toEqual({
      payments: 1,
      orders: 1,
      inventoryCommits: 1,
      confirmations: 1,
    });
  });
});
