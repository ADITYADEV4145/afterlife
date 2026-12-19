import { describe, expect, it } from 'vitest';
import { isSeededFixtureRepairExpectation } from './verification.js';

describe('seeded fixture repair test expectation', () => {
  it('recognizes the unchanged integration assertion in colored Vitest output', () => {
    const output = [
      '\u001B[31m❯\u001B[39m tests/integration/checkout-experiment.test.ts',
      '\u001B[31m→ expected 0 to be greater than 0\u001B[39m',
      '\u001B[2m Test Files \u001B[22m\u001B[1m1 failed\u001B[22m | \u001B[32m1 passed\u001B[39m (2)',
      '\u001B[2m Tests \u001B[22m\u001B[1m1 failed\u001B[22m | \u001B[32m1 passed\u001B[22m (2)',
    ].join('\n');

    expect(isSeededFixtureRepairExpectation(output)).toBe(true);
  });

  it('does not accept unrelated integration failures or incomplete summaries', () => {
    const output = [
      'tests/integration/checkout-experiment.test.ts',
      'database is locked',
      'Test Files 1 failed | 1 passed (2)',
      'Tests 1 failed | 1 passed (2)',
    ].join('\n');

    expect(isSeededFixtureRepairExpectation(output)).toBe(false);
  });
});
