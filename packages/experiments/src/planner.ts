import { z } from 'zod';
import type { CheckoutBoundaryId, CheckoutContract, CheckoutVariant } from './contract.js';
import { checkoutBoundaryIdSchema } from './contract.js';
import { digestJson } from './canonical.js';

export const experimentClassSchema = z.enum([
  'control',
  'controlled_interruption',
  'sequential_duplicate',
  'concurrent_double_submit',
]);
export type ExperimentClass = z.infer<typeof experimentClassSchema>;

export const experimentScenarioSchema = z.enum([
  'normal_success',
  'rejected_insufficient_inventory',
  'independent_intents',
  'single_intent_duplicate',
  'cancel_before_payment',
]);
export type ExperimentScenario = z.infer<typeof experimentScenarioSchema>;

export const schedulingVariantSchema = z.enum([
  'deterministic_sequential',
  'synchronized_before_payment',
]);

export const experimentBudgetSchema = z
  .object({
    maxUniqueCases: z.number().int().min(1).max(64),
    maxRepetitions: z.number().int().min(1).max(10),
    maxConcurrency: z.number().int().min(1).max(4),
    maxExperimentDurationMs: z.number().int().min(100).max(60_000),
    maxTotalRunDurationMs: z.number().int().min(1000).max(1_200_000),
    maxRetainedArtifacts: z.number().int().min(1).max(2048),
  })
  .strict();
export type ExperimentBudget = z.infer<typeof experimentBudgetSchema>;

export const DEFAULT_EXPERIMENT_BUDGET: ExperimentBudget = experimentBudgetSchema.parse({
  maxUniqueCases: 20,
  maxRepetitions: 2,
  maxConcurrency: 2,
  maxExperimentDurationMs: 10_000,
  maxTotalRunDurationMs: 300_000,
  maxRetainedArtifacts: 1024,
});

const retryPolicySchema = z
  .object({
    maxRecoveryRequests: z.number().int().min(1).max(3),
    sameIntentAllowed: z.literal(true),
  })
  .strict();
export type ExperimentRetryPolicy = z.infer<typeof retryPolicySchema>;

export const plannedCheckoutCaseSchema = z
  .object({
    experimentId: z.string().regex(/^[a-f0-9]{64}$/),
    caseDigest: z.string().regex(/^[a-f0-9]{64}$/),
    caseClass: experimentClassSchema,
    boundaryId: z.union([z.literal(null), checkoutBoundaryIdSchema]),
    scenario: experimentScenarioSchema,
    schedulingVariant: schedulingVariantSchema,
    seed: z.number().int().nonnegative(),
    retryPolicy: retryPolicySchema,
    requestedConcurrency: z.number().int().min(1).max(2),
    rationale: z.string().min(1).max(500),
  })
  .strict();
export type PlannedCheckoutCase = z.infer<typeof plannedCheckoutCaseSchema>;

export const checkoutExperimentPlanSchema = z
  .object({
    planId: z.string().regex(/^[a-f0-9]{64}$/),
    runId: z.string().min(1),
    fixtureId: z.literal('checkout'),
    variant: z.enum(['reference', 'seeded_teaching']),
    contractVersion: z.string().min(1),
    fixtureRevision: z.string().regex(/^[a-f0-9]{64}$/),
    seed: z.number().int().nonnegative(),
    budget: experimentBudgetSchema,
    retryPolicy: retryPolicySchema,
    cases: z.array(plannedCheckoutCaseSchema).min(1).max(64),
    planDigest: z.string().regex(/^[a-f0-9]{64}$/),
    deterministic: z.literal(true),
  })
  .strict()
  .superRefine((plan, context) => {
    const caseDigests = plan.cases.map((entry) => entry.caseDigest);
    const experimentIds = plan.cases.map((entry) => entry.experimentId);
    if (new Set(caseDigests).size !== caseDigests.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Experiment cases must have unique canonical digests.',
        path: ['cases'],
      });
    }
    if (new Set(experimentIds).size !== experimentIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Experiment cases must have unique identifiers.',
        path: ['cases'],
      });
    }
    for (const [index, entry] of plan.cases.entries()) {
      if (entry.experimentId !== digestJson({ runId: plan.runId, caseDigest: entry.caseDigest })) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Experiment identity does not match its canonical run and case digest.',
          path: ['cases', index, 'experimentId'],
        });
      }
      const identity = { ...entry };
      const caseDigest = identity.caseDigest;
      Reflect.deleteProperty(identity, 'caseDigest');
      Reflect.deleteProperty(identity, 'experimentId');
      Reflect.deleteProperty(identity, 'rationale');
      if (caseDigest !== digestJson(identity)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Case digest does not match its canonical experiment identity.',
          path: ['cases', index, 'caseDigest'],
        });
      }
      if (entry.requestedConcurrency > plan.budget.maxConcurrency) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Planned case concurrency exceeds the campaign budget.',
          path: ['cases', index, 'requestedConcurrency'],
        });
      }
    }
    const planIdentity = {
      runId: plan.runId,
      fixtureId: plan.fixtureId,
      variant: plan.variant,
      contractVersion: plan.contractVersion,
      fixtureRevision: plan.fixtureRevision,
      seed: plan.seed,
      budget: plan.budget,
      retryPolicy: plan.retryPolicy,
      cases: plan.cases.map(({ experimentId: _experimentId, ...candidate }) => candidate),
    };
    if (plan.planDigest !== digestJson(planIdentity)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Plan digest does not match its canonical plan contents.',
        path: ['planDigest'],
      });
    }
    if (plan.planId !== digestJson({ runId: plan.runId, planDigest: plan.planDigest })) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Plan identifier does not match the run and plan digest.',
        path: ['planId'],
      });
    }
  });
export type CheckoutExperimentPlan = z.infer<typeof checkoutExperimentPlanSchema>;

export interface CreateCheckoutExperimentPlanOptions {
  readonly runId: string;
  readonly variant: CheckoutVariant;
  readonly fixtureRevision: string;
  readonly seed?: number;
  readonly contract: CheckoutContract;
  readonly budget?: Partial<ExperimentBudget>;
}

export function minimumArtifactsForExperimentCase(
  experiment: Pick<PlannedCheckoutCase, 'caseClass' | 'scenario'>,
  variant: CheckoutVariant
): number {
  if (experiment.caseClass === 'controlled_interruption') return 16;
  if (experiment.caseClass === 'sequential_duplicate') {
    return variant === 'seeded_teaching' ? 23 : 16;
  }
  if (
    experiment.caseClass === 'concurrent_double_submit' ||
    experiment.scenario === 'independent_intents'
  ) {
    return 22;
  }
  if (experiment.scenario === 'normal_success') return 13;
  return 4;
}

const defaultRetryPolicy: ExperimentRetryPolicy = {
  maxRecoveryRequests: 2,
  sameIntentAllowed: true,
};

function validateBudget(
  budgetInput: Partial<ExperimentBudget> | undefined,
  requiredCaseCount: number
): ExperimentBudget {
  const budget = experimentBudgetSchema.parse({
    ...DEFAULT_EXPERIMENT_BUDGET,
    ...budgetInput,
  });
  if (budget.maxUniqueCases < requiredCaseCount) {
    throw new Error(
      `Experiment budget allows ${budget.maxUniqueCases} unique cases, but ${requiredCaseCount} are mandatory.`
    );
  }
  if (budget.maxConcurrency < 2) {
    throw new Error('Experiment budget must allow the required synchronized double-submit case.');
  }
  if (budget.maxRetainedArtifacts < requiredCaseCount * budget.maxRepetitions) {
    throw new Error('Artifact budget is smaller than the mandatory case attempt count.');
  }
  if (
    budget.maxTotalRunDurationMs <
    budget.maxExperimentDurationMs * requiredCaseCount * budget.maxRepetitions
  ) {
    throw new Error('Total run duration budget cannot fit the mandatory experiment cases.');
  }
  return budget;
}

function caseTemplate(input: {
  readonly seed: number;
  readonly retryPolicy: ExperimentRetryPolicy;
  readonly caseClass: ExperimentClass;
  readonly boundaryId: CheckoutBoundaryId | null;
  readonly scenario: ExperimentScenario;
  readonly schedulingVariant: z.infer<typeof schedulingVariantSchema>;
  readonly requestedConcurrency: number;
  readonly rationale: string;
}): Omit<PlannedCheckoutCase, 'experimentId'> {
  const identity = {
    caseClass: input.caseClass,
    boundaryId: input.boundaryId,
    retryPolicy: input.retryPolicy,
    scenario: input.scenario,
    schedulingVariant: input.schedulingVariant,
    seed: input.seed,
    requestedConcurrency: input.requestedConcurrency,
  };
  return {
    ...identity,
    caseDigest: digestJson(identity),
    rationale: input.rationale,
  };
}

export function createCheckoutExperimentPlan(
  options: CreateCheckoutExperimentPlanOptions
): CheckoutExperimentPlan {
  const seed = options.seed ?? 42;
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new Error('Experiment seed must be an unsigned 32-bit integer.');
  }
  if (!/^[a-f0-9]{64}$/.test(options.fixtureRevision)) {
    throw new Error('Fixture revision must be a SHA-256 digest.');
  }
  if (options.runId.trim().length === 0) {
    throw new Error('Run ID is required to scope experiment records.');
  }

  const candidates: Omit<PlannedCheckoutCase, 'experimentId'>[] = [];
  const add = (
    caseClass: ExperimentClass,
    scenario: ExperimentScenario,
    rationale: string,
    boundaryId: CheckoutBoundaryId | null = null,
    schedulingVariant: z.infer<typeof schedulingVariantSchema> = 'deterministic_sequential',
    requestedConcurrency = 1
  ) => {
    candidates.push(
      caseTemplate({
        seed,
        retryPolicy: defaultRetryPolicy,
        caseClass,
        boundaryId,
        scenario,
        schedulingVariant,
        requestedConcurrency,
        rationale,
      })
    );
  };

  add('control', 'normal_success', 'Establish the un-interrupted successful checkout baseline.');
  add(
    'control',
    'cancel_before_payment',
    'Verify cancellation before payment commitment leaves all business effects absent.'
  );
  add(
    'control',
    'rejected_insufficient_inventory',
    'Verify that a documented precondition rejection has no business side effects.'
  );
  add(
    'control',
    'independent_intents',
    'Verify isolation for independent customers requesting the same synthetic SKU.',
    null,
    'synchronized_before_payment',
    2
  );
  for (const boundary of options.contract.boundaries) {
    if (!boundary.reachable) {
      continue;
    }
    add(
      'controlled_interruption',
      'normal_success',
      `Terminate the owned fixture process at ${boundary.id}, then recover the same logical intent.`,
      boundary.id
    );
  }
  add(
    'sequential_duplicate',
    'single_intent_duplicate',
    'Submit the same logical checkout intent twice in separate sequential transport requests.'
  );
  add(
    'concurrent_double_submit',
    'single_intent_duplicate',
    'Synchronize two requests after both observe missing payment, then release them in a deterministic order.',
    null,
    'synchronized_before_payment',
    2
  );

  const budget = validateBudget(options.budget, candidates.length);
  const minimumArtifactEstimate = candidates.reduce((total, entry) => {
    const caseArtifacts = minimumArtifactsForExperimentCase(entry, options.variant);
    return total + caseArtifacts * budget.maxRepetitions;
  }, 5);
  if (budget.maxRetainedArtifacts < minimumArtifactEstimate) {
    throw new Error(
      `Artifact budget allows ${budget.maxRetainedArtifacts} items, but the bounded plan needs at least ${minimumArtifactEstimate}.`
    );
  }
  const planEntries = candidates.map((candidate) => ({
    ...candidate,
    experimentId: digestJson({ runId: options.runId, caseDigest: candidate.caseDigest }),
  }));
  const planIdentity = {
    runId: options.runId,
    fixtureId: options.contract.fixtureId,
    variant: options.variant,
    contractVersion: options.contract.version,
    fixtureRevision: options.fixtureRevision,
    seed,
    budget,
    retryPolicy: defaultRetryPolicy,
    cases: planEntries.map(({ experimentId: _experimentId, ...candidate }) => candidate),
  };
  const planDigest = digestJson(planIdentity);

  return checkoutExperimentPlanSchema.parse({
    planId: digestJson({ runId: options.runId, planDigest }),
    ...planIdentity,
    cases: planEntries,
    planDigest,
    deterministic: true,
  });
}

export function validateAtlasCaseProposal(
  plan: CheckoutExperimentPlan,
  proposedCaseIds: readonly string[]
): string[] {
  const caseIds = new Set(plan.cases.map((entry) => entry.experimentId));
  const selected: string[] = [];
  const seen = new Set<string>();
  for (const caseId of proposedCaseIds) {
    if (!caseIds.has(caseId)) {
      throw new Error('ATLAS proposed an experiment outside the registered fixture plan.');
    }
    if (!seen.has(caseId)) {
      seen.add(caseId);
      selected.push(caseId);
    }
  }
  return selected;
}

export function orderPlanForChaos(
  plan: CheckoutExperimentPlan,
  proposedCaseIds: readonly string[]
): PlannedCheckoutCase[] {
  const preferredIds = validateAtlasCaseProposal(plan, proposedCaseIds);
  const byId = new Map(plan.cases.map((entry) => [entry.experimentId, entry]));
  const preferred = preferredIds.flatMap((id) => {
    const found = byId.get(id);
    return found === undefined ? [] : [found];
  });
  const preferredSet = new Set(preferredIds);
  return [...preferred, ...plan.cases.filter((entry) => !preferredSet.has(entry.experimentId))];
}
