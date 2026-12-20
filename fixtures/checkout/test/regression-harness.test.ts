import { describe, expect, it } from 'vitest';
import { replaySameIntentRetry } from '../src/regression-harness.js';

describe('checkout regression harness', () => {
  it('preserves reference effects through a sequential same-intent retry', async () => {
    await expect(replaySameIntentRetry({ variant: 'reference' })).resolves.toEqual({
      payments: 1,
      orders: 1,
      inventoryCommits: 1,
      confirmations: 1,
    });
  });
});
