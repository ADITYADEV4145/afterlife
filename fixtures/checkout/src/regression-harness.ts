import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AfterlifeStore } from '@afterlife/storage';
import { initializeCheckoutDatabases, readCheckoutState } from './index.js';

export interface ReplaySameIntentRetryOptions {
  readonly variant: 'reference' | 'seeded_teaching';
}

export interface ReplaySameIntentRetryCounts {
  readonly payments: number;
  readonly orders: number;
  readonly inventoryCommits: number;
  readonly confirmations: number;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function replaySameIntentRetry(
  options: ReplaySameIntentRetryOptions
): Promise<ReplaySameIntentRetryCounts> {
  const fixtureRoot = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
  const [supervisor, manifest, contract] = await Promise.all([
    import(
      new URL('../../../packages/experiments/dist/process-supervisor.js', import.meta.url).href
    ),
    import(new URL('../../../packages/experiments/dist/fixture-manifest.js', import.meta.url).href),
    import(new URL('../../../packages/experiments/dist/contract.js', import.meta.url).href),
  ]);
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'afterlife-checkout-regression-'));
  const attemptDirectory = join(temporaryRoot, 'attempt');
  mkdirSync(attemptDirectory, { recursive: true });
  const appDatabasePath = join(attemptDirectory, 'app.sqlite');
  const ledgerDatabasePath = join(attemptDirectory, 'ledger.sqlite');
  const runId = randomUUID();
  const projectId = randomUUID();
  const ownerId = randomUUID();
  const experimentId = sha256(`${runId}:${options.variant}`);
  const now = new Date().toISOString();
  let store: AfterlifeStore | undefined;

  try {
    store = new AfterlifeStore(join(temporaryRoot, 'supervisor.sqlite'));
    initializeCheckoutDatabases({ appDatabasePath, ledgerDatabasePath });
    store.saveProject({
      id: projectId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: runId,
      name: 'Checkout regression harness',
      sourceRevision: '0'.repeat(40),
      configurationHash: sha256('checkout-regression-harness'),
      evidenceReferences: [],
    });
    store.saveRun({
      id: runId,
      schemaVersion: 1,
      createdAt: now,
      correlationId: runId,
      projectId,
      status: 'created',
      executionMode: 'fixture_test',
      sequenceNumber: 0,
      sourceRevision: '0'.repeat(40),
      configurationHash: sha256('checkout-regression-harness'),
      attemptNumber: 1,
      evidenceReferences: [],
      metadata: { workflowType: 'checkout-experiment' },
    });
    store.saveExperimentCampaign({
      id: runId,
      runId,
      fixtureId: 'checkout',
      variant: options.variant,
      contractVersion: contract.CHECKOUT_CONTRACT_VERSION,
      fixtureRevision: manifest.checkoutFixtureRevision(fixtureRoot),
      planDigest: sha256(`${runId}:plan`),
      planJson: { variant: options.variant },
      status: 'planned',
      createdAt: now,
      updatedAt: now,
    });
    store.saveExperimentCase({
      experimentId,
      campaignId: runId,
      runId,
      caseDigest: sha256(`${experimentId}:sequential_duplicate`),
      caseClass: 'sequential_duplicate',
      boundaryId: null,
      status: 'planned',
      planJson: {
        scenario: 'single_intent_duplicate',
        seed: 7,
        variant: options.variant,
      },
      activeAttemptId: null,
      createdAt: now,
      updatedAt: now,
    });
    const attempt = store.beginExperimentCaseAttempt({ experimentId, ownerId });
    if (attempt === null) throw new Error('Could not start the checkout regression attempt.');

    const intentId = randomUUID();
    const customerId = randomUUID();
    for (const index of [0, 1]) {
      const result = await supervisor.runFixtureRequest({
        store,
        runId,
        attempt,
        ownerId,
        fixtureRoot,
        maxDurationMs: 30_000,
        onBoundary: async () => 'continue',
        request: {
          variant: options.variant,
          experimentId,
          attemptId: attempt.attemptId,
          attemptDirectory,
          appDatabasePath,
          ledgerDatabasePath,
          intentId,
          requestId: `request-${index}`,
          customerId,
          sku: 'synthetic-widget',
          quantity: 1,
          scenario: 'single_intent_duplicate',
        },
      });
      if (result.response?.status !== 'completed') {
        throw new Error('The checkout regression request did not complete successfully.');
      }
    }

    const state = readCheckoutState({ appDatabasePath, ledgerDatabasePath });
    return {
      payments: state.payments.filter((payment) => payment.status === 'succeeded').length,
      orders: state.orders.filter((order) => order.status === 'committed').length,
      inventoryCommits: state.inventory.reduce(
        (total, inventory) => total + Number(inventory.committedUnits),
        0
      ),
      confirmations: state.confirmations.length,
    };
  } finally {
    store?.close();
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
}
