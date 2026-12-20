import { z } from 'zod';
import { supervisedCampaignRoleSchema } from '@afterlife/storage';

export const campaignConfigSchema = z
  .strictObject({
    durationMs: z.number().int().positive(),
    cycleIntervalMs: z.number().int().nonnegative(),
    roles: z.array(supervisedCampaignRoleSchema).min(1),
    mode: z.enum(['live', 'fixture_test']),
    seed: z.number().int(),
    maxInterruptions: z.number().int().nonnegative(),
    minInterruptionIntervalMs: z.number().int().nonnegative(),
    interruptProbability: z.number().min(0).max(1),
    interruptDelayRangeMs: z
      .tuple([z.number().int().nonnegative(), z.number().int().nonnegative()])
      .refine(([minimum, maximum]) => minimum <= maximum),
    maxRecoveryAttempts: z.number().int().positive(),
    recoveryTimeoutMs: z.number().int().positive(),
    maxModelRequests: z.number().int().nonnegative(),
    maxConcurrentWorkers: z.number().int().positive().default(1),
  })
  .superRefine((config, context) => {
    if (new Set(config.roles).size !== config.roles.length) {
      context.addIssue({
        code: 'custom',
        message: 'Campaign roles must not contain duplicates.',
        path: ['roles'],
      });
    }
    if (config.roles.includes('repair') && !config.roles.includes('experiment_campaign')) {
      context.addIssue({
        code: 'custom',
        message: 'Repair campaigns require an experiment_campaign source role.',
        path: ['roles'],
      });
    }
  });

export type CampaignConfig = z.infer<typeof campaignConfigSchema>;

export function expectedRunModeForRole(
  role: CampaignConfig['roles'][number],
  campaignMode: CampaignConfig['mode']
): CampaignConfig['mode'] {
  return role === 'experiment_campaign' ? 'fixture_test' : campaignMode;
}

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = Math.trunc((state + 0x6d2b79f5) % 0x1_0000_0000);
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function scheduleInterruption(
  random: () => number,
  input: {
    readonly allowed: boolean;
    readonly probability: number;
    readonly delayRangeMs: readonly [number, number];
  }
): { readonly interrupt: boolean; readonly randomValue: number; readonly delayMs: number | null } {
  const randomValue = random();
  const delayRandomValue = random();
  const interrupt = input.allowed && randomValue < input.probability;
  if (!interrupt) return { interrupt: false, randomValue, delayMs: null };
  const [minimum, maximum] = input.delayRangeMs;
  return {
    interrupt: true,
    randomValue,
    delayMs: minimum + Math.floor(delayRandomValue * (maximum - minimum + 1)),
  };
}

export function calculateRecoveryWork(input: {
  readonly completedBefore: readonly string[];
  readonly completedStepsSkipped: readonly string[];
  readonly stepsExecutedAfterResume: readonly string[];
}): {
  readonly repeatedCompleted: string[];
  readonly resumedUnfinished: string[];
  readonly lostWork: string[];
} {
  const completedBefore = [...new Set(input.completedBefore)];
  const skipped = new Set(input.completedStepsSkipped);
  const executed = new Set(input.stepsExecutedAfterResume);
  return {
    repeatedCompleted: completedBefore.filter((step) => executed.has(step)),
    resumedUnfinished: [...new Set(input.stepsExecutedAfterResume)].filter(
      (step) => !completedBefore.includes(step)
    ),
    lostWork: completedBefore.filter((step) => !skipped.has(step) && !executed.has(step)),
  };
}
