import { z } from 'zod';

export const CHECKOUT_FIXTURE_ID = 'checkout';
export const CHECKOUT_FIXTURE_PACKAGE = '@afterlife/fixture-checkout';
export const CHECKOUT_CONTRACT_VERSION = '1.0.0';

export const checkoutVariantSchema = z.enum(['reference', 'seeded_teaching']);
export type CheckoutVariant = z.infer<typeof checkoutVariantSchema>;

export const checkoutBoundaryIdSchema = z.enum([
  'before_payment_commit',
  'after_payment_commit',
  'before_order_persist',
  'after_order_persist',
  'before_inventory_commit',
  'after_inventory_commit',
  'before_confirmation_enqueue',
  'after_confirmation_enqueue',
  'before_final_response',
]);
export type CheckoutBoundaryId = z.infer<typeof checkoutBoundaryIdSchema>;

export const checkoutBoundarySchema = z
  .object({
    id: checkoutBoundaryIdSchema,
    operation: z.enum(['payment', 'order', 'inventory', 'confirmation', 'response']),
    phase: z.enum(['before', 'after']),
    description: z.string().min(1).max(300),
    reachable: z.literal(true),
  })
  .strict();

const invariantSchema = z
  .object({
    id: z.enum(['I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7']),
    name: z.string().min(1).max(100),
    explanation: z.string().min(1).max(500),
  })
  .strict();

const operationSchema = z
  .object({
    id: z.enum([
      'catalog.read',
      'cart.create',
      'checkout.submit',
      'checkout.recover',
      'checkout.cancel',
    ]),
    preconditions: z.array(z.string().min(1).max(300)).min(1).max(5),
    observationPoints: z.array(z.string().min(1).max(100)).min(1).max(10),
    terminalOutcomes: z
      .array(z.enum(['completed', 'rejected', 'cancelled', 'compensated', 'incomplete']))
      .min(1)
      .max(5),
  })
  .strict();

export const checkoutContractSchema = z
  .object({
    contractId: z.literal('afterlife.checkout.behavior'),
    version: z.literal(CHECKOUT_CONTRACT_VERSION),
    fixtureId: z.literal(CHECKOUT_FIXTURE_ID),
    title: z.string().min(1).max(160),
    description: z.string().min(1).max(2000),
    operations: z.array(operationSchema).min(1).max(10),
    boundaries: z.array(checkoutBoundarySchema).min(1).max(16),
    invariants: z.array(invariantSchema).length(7),
    recoveryProcedure: z.array(z.string().min(1).max(500)).min(1).max(12),
    expectedTerminalOutcomes: z
      .object({
        completed: z.string().min(1).max(500),
        rejected: z.string().min(1).max(500),
        cancelled: z.string().min(1).max(500),
        compensated: z.string().min(1).max(500),
        incomplete: z.string().min(1).max(500),
      })
      .strict(),
    retryPolicy: z
      .object({
        sameIntentAllowed: z.literal(true),
        maximumRecoveryRequests: z.number().int().min(1).max(3),
        idempotencyScope: z.literal('logical_intent'),
      })
      .strict(),
    maximumRecoveryDurationMs: z.number().int().min(100).max(60_000),
    requiredEvidence: z.array(z.string().min(1).max(100)).min(1).max(20),
  })
  .strict()
  .superRefine((contract, context) => {
    const boundaryIds = contract.boundaries.map((boundary) => boundary.id);
    if (new Set(boundaryIds).size !== boundaryIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Declared boundary identifiers must be unique.',
        path: ['boundaries'],
      });
    }
    const invariantIds = contract.invariants.map((invariant) => invariant.id);
    if (new Set(invariantIds).size !== invariantIds.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Invariant identifiers must be unique.',
        path: ['invariants'],
      });
    }
  });

export type CheckoutContract = z.infer<typeof checkoutContractSchema>;

export const checkoutFixtureManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    fixtureId: z.literal(CHECKOUT_FIXTURE_ID),
    packageName: z.literal(CHECKOUT_FIXTURE_PACKAGE),
    variants: z.tuple([z.literal('reference'), z.literal('seeded_teaching')]),
    databaseFiles: z
      .object({
        application: z.literal('app.sqlite'),
        paymentLedger: z.literal('ledger.sqlite'),
      })
      .strict(),
    paymentSimulator: z.literal('sqlite_local_only'),
    networkAccess: z.literal(false),
    boundaries: z.array(checkoutBoundaryIdSchema).length(9),
    variantNotes: z
      .object({
        reference: z.string().min(1).max(300),
        seeded_teaching: z.string().min(1).max(300),
      })
      .strict(),
  })
  .strict()
  .superRefine((manifest, context) => {
    if (new Set(manifest.boundaries).size !== manifest.boundaries.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Fixture manifest boundary identifiers must be unique.',
        path: ['boundaries'],
      });
    }
  });

export type CheckoutFixtureManifest = z.infer<typeof checkoutFixtureManifestSchema>;

export const CHECKOUT_CONTRACT: CheckoutContract = checkoutContractSchema.parse({
  contractId: 'afterlife.checkout.behavior',
  version: CHECKOUT_CONTRACT_VERSION,
  fixtureId: CHECKOUT_FIXTURE_ID,
  title: 'Synthetic checkout consistency contract',
  description:
    'A local checkout uses synthetic customers, integer minor currency units, a disposable application database and an isolated simulated payment ledger. No external service is contacted.',
  operations: [
    {
      id: 'catalog.read',
      preconditions: ['The synthetic SKU is registered in the fixture catalog.'],
      observationPoints: ['catalog_loaded'],
      terminalOutcomes: ['completed'],
    },
    {
      id: 'cart.create',
      preconditions: ['Quantity is a positive integer.', 'The requested SKU exists.'],
      observationPoints: ['cart_created'],
      terminalOutcomes: ['completed', 'rejected'],
    },
    {
      id: 'checkout.submit',
      preconditions: [
        'The customer and logical intent identifiers are fixture-generated.',
        'Quantity is positive and available inventory is sufficient.',
      ],
      observationPoints: [
        'payment_committed',
        'order_persisted',
        'inventory_committed',
        'confirmation_enqueued',
        'response_ready',
      ],
      terminalOutcomes: ['completed', 'rejected', 'cancelled', 'compensated', 'incomplete'],
    },
    {
      id: 'checkout.recover',
      preconditions: [
        'The same registered fixture, logical intent and isolated attempt databases are reused.',
      ],
      observationPoints: ['recovery_started', 'recovery_settled'],
      terminalOutcomes: ['completed', 'rejected', 'compensated', 'incomplete'],
    },
    {
      id: 'checkout.cancel',
      preconditions: ['Cancellation occurs before payment commitment.'],
      observationPoints: ['checkout_cancelled'],
      terminalOutcomes: ['cancelled'],
    },
  ],
  boundaries: [
    {
      id: 'before_payment_commit',
      operation: 'payment',
      phase: 'before',
      description: 'Immediately before the simulated payment ledger commit.',
      reachable: true,
    },
    {
      id: 'after_payment_commit',
      operation: 'payment',
      phase: 'after',
      description: 'Immediately after the simulated payment ledger commit.',
      reachable: true,
    },
    {
      id: 'before_order_persist',
      operation: 'order',
      phase: 'before',
      description: 'Immediately before order persistence.',
      reachable: true,
    },
    {
      id: 'after_order_persist',
      operation: 'order',
      phase: 'after',
      description: 'Immediately after order persistence.',
      reachable: true,
    },
    {
      id: 'before_inventory_commit',
      operation: 'inventory',
      phase: 'before',
      description: 'Immediately before the inventory commitment.',
      reachable: true,
    },
    {
      id: 'after_inventory_commit',
      operation: 'inventory',
      phase: 'after',
      description: 'Immediately after inventory commitment.',
      reachable: true,
    },
    {
      id: 'before_confirmation_enqueue',
      operation: 'confirmation',
      phase: 'before',
      description: 'Immediately before confirmation outbox enqueue.',
      reachable: true,
    },
    {
      id: 'after_confirmation_enqueue',
      operation: 'confirmation',
      phase: 'after',
      description: 'Immediately after confirmation outbox enqueue.',
      reachable: true,
    },
    {
      id: 'before_final_response',
      operation: 'response',
      phase: 'before',
      description: 'After all declared side effects and immediately before returning the response.',
      reachable: true,
    },
  ],
  invariants: [
    {
      id: 'I1',
      name: 'Payment uniqueness',
      explanation: 'One logical checkout intent creates at most one successful payment effect.',
    },
    {
      id: 'I2',
      name: 'Order uniqueness',
      explanation: 'One completed logical checkout intent has exactly one final order.',
    },
    {
      id: 'I3',
      name: 'Payment and order consistency',
      explanation: 'A successful payment has its required order or an explicit compensation.',
    },
    {
      id: 'I4',
      name: 'Inventory conservation',
      explanation: 'Initial inventory equals available, committed and explicitly discarded units.',
    },
    {
      id: 'I5',
      name: 'Confirmation uniqueness',
      explanation: 'A completed order has exactly one logical confirmation effect.',
    },
    {
      id: 'I6',
      name: 'Outcome stability',
      explanation: 'Repeated requests for one intent return the same terminal business outcome.',
    },
    {
      id: 'I7',
      name: 'Isolation',
      explanation:
        'Independent customer intents do not share payment, order or confirmation effects.',
    },
  ],
  recoveryProcedure: [
    'Retain the per-attempt application database and simulated payment ledger.',
    'Verify and terminate only a child process registered to the current experiment attempt.',
    'Restart the registered fixture with the same logical intent and a new transport request identifier.',
    'Continue unfinished idempotent phases until the terminal outcome or recovery deadline.',
    'Capture final state and compare it with the declared contract.',
  ],
  expectedTerminalOutcomes: {
    completed:
      'One payment, one order, one inventory commitment and one confirmation are associated with the logical intent.',
    rejected:
      'A precondition rejection such as insufficient inventory produces no payment, order, inventory commitment or confirmation.',
    cancelled:
      'Cancellation before payment commitment produces no payment, order, inventory commitment or confirmation.',
    compensated:
      'An incomplete payment may lack an order only when a matching explicit successful compensation is recorded.',
    incomplete:
      'An operation still inside its declared recovery deadline is inconclusive, not a confirmed business violation.',
  },
  retryPolicy: {
    sameIntentAllowed: true,
    maximumRecoveryRequests: 2,
    idempotencyScope: 'logical_intent',
  },
  maximumRecoveryDurationMs: 5000,
  requiredEvidence: [
    'Initial and final state snapshots.',
    'Request history with logical intent and transport request identifiers.',
    'Simulated payment ledger entries.',
    'Order and inventory records.',
    'Confirmation outbox records.',
    'Observed boundary identifiers and process interruption evidence.',
  ],
});
