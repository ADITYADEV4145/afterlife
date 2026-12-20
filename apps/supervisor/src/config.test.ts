import { describe, expect, it } from 'vitest';
import {
  calculateRecoveryWork,
  campaignConfigSchema,
  expectedRunModeForRole,
  mulberry32,
  scheduleInterruption,
} from './config.js';

function validConfig() {
  return {
    durationMs: 60_000,
    cycleIntervalMs: 1000,
    roles: ['experiment_campaign'],
    mode: 'fixture_test',
    seed: 7,
    maxInterruptions: 2,
    minInterruptionIntervalMs: 0,
    interruptProbability: 1,
    interruptDelayRangeMs: [0, 100],
    maxRecoveryAttempts: 2,
    recoveryTimeoutMs: 10_000,
    maxModelRequests: 100,
  };
}

describe('supervisor campaign configuration and deterministic scheduling', () => {
  it('reproduces seeded interruption and delay decisions', () => {
    const config = campaignConfigSchema.parse(validConfig());
    expect(config.maxConcurrentWorkers).toBe(1);
    const makeSchedule = () => {
      const random = mulberry32(config.seed);
      return Array.from({ length: 5 }, () =>
        scheduleInterruption(random, {
          allowed: true,
          probability: config.interruptProbability,
          delayRangeMs: config.interruptDelayRangeMs,
        })
      );
    };

    expect(makeSchedule()).toEqual(makeSchedule());
    expect(makeSchedule().every((decision) => decision.interrupt)).toBe(true);
  });

  it('keeps fixture experiment runs in fixture mode inside live campaigns', () => {
    expect(expectedRunModeForRole('agent_review', 'live')).toBe('live');
    expect(expectedRunModeForRole('repair', 'fixture_test')).toBe('fixture_test');
    expect(expectedRunModeForRole('experiment_campaign', 'live')).toBe('fixture_test');
  });

  it('consumes the same PRNG values when scheduling is disallowed', () => {
    const draws = [0.1, 0.7];
    let drawCount = 0;
    const decision = scheduleInterruption(
      () => {
        drawCount += 1;
        return draws.shift() ?? 0;
      },
      { allowed: false, probability: 1, delayRangeMs: [0, 100] }
    );

    expect(decision).toEqual({ interrupt: false, randomValue: 0.1, delayMs: null });
    expect(drawCount).toBe(2);
  });

  it('rejects invalid campaign limits, duplicate roles, and unsupported role combinations', () => {
    expect(() => campaignConfigSchema.parse({ ...validConfig(), durationMs: 0 })).toThrow();
    expect(() =>
      campaignConfigSchema.parse({ ...validConfig(), interruptProbability: 1.1 })
    ).toThrow();
    expect(() =>
      campaignConfigSchema.parse({ ...validConfig(), mode: 'recorded_replay' })
    ).toThrow();
    expect(() =>
      campaignConfigSchema.parse({ ...validConfig(), interruptDelayRangeMs: [100, 1] })
    ).toThrow();
    expect(() => campaignConfigSchema.parse({ ...validConfig(), roles: ['repair'] })).toThrow();
    expect(() =>
      campaignConfigSchema.parse({
        ...validConfig(),
        roles: ['experiment_campaign', 'experiment_campaign'],
      })
    ).toThrow();
  });

  it('calculates repeated, resumed, and lost work from recovery receipts', () => {
    expect(
      calculateRecoveryWork({
        completedBefore: ['checkpoint-a', 'checkpoint-b', 'checkpoint-c'],
        completedStepsSkipped: ['checkpoint-a'],
        stepsExecutedAfterResume: ['checkpoint-b', 'checkpoint-d'],
      })
    ).toEqual({
      repeatedCompleted: ['checkpoint-b'],
      resumedUnfinished: ['checkpoint-d'],
      lostWork: ['checkpoint-c'],
    });
  });
});
