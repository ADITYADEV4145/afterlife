import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trustedChildPath } from '@afterlife/domain';
import { afterEach, describe, expect, it } from 'vitest';
import { initializeCheckoutDatabases, readCheckoutState } from './index.js';

const activeDirectory = dirname(fileURLToPath(import.meta.url));
const processEntry = resolve(activeDirectory, '../dist/process.js');

interface RequestInput {
  readonly experimentId: string;
  readonly attemptId: string;
  readonly ownerToken: string;
  readonly attemptDirectory: string;
  readonly appDatabasePath: string;
  readonly ledgerDatabasePath: string;
  readonly intentId: string;
  readonly requestId: string;
}

function executeFixtureRequest(input: RequestInput): Promise<Record<string, unknown>> {
  return new Promise((resolveResponse, rejectResponse) => {
    const child = spawn(process.execPath, [processEntry], {
      cwd: resolve(activeDirectory, '..'),
      env: {
        PATH: trustedChildPath(),
        AFTERLIFE_FIXTURE_OWNER_TOKEN: input.ownerToken,
      },
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const lines = createInterface({ input: child.stdout });
    let response: Record<string, unknown> | undefined;
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      rejectResponse(new Error('Fixture regression process exceeded its timeout.'));
    }, 30_000);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr = `${stderr}${chunk}`.slice(-2000);
    });
    lines.on('line', (line) => {
      let message: Record<string, unknown>;
      try {
        const parsed = JSON.parse(line) as unknown;
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        message = parsed as Record<string, unknown>;
      } catch {
        rejectResponse(new Error('Fixture process emitted malformed protocol output.'));
        child.kill('SIGKILL');
        return;
      }
      if (message.type === 'boundary') {
        child.stdin.write(`${JSON.stringify({ type: 'continue' })}\n`);
      } else if (message.type === 'result') {
        const result = message.response;
        if (result !== null && typeof result === 'object' && !Array.isArray(result)) {
          response = result as Record<string, unknown>;
        }
      } else if (message.type === 'error') {
        rejectResponse(new Error('Fixture process returned an application error.'));
        child.kill('SIGKILL');
      }
    });
    child.once('error', () => rejectResponse(new Error('Fixture process could not be started.')));
    child.once('close', (code) => {
      clearTimeout(timeout);
      lines.close();
      if (code !== 0) {
        rejectResponse(new Error(`Fixture process exited unsuccessfully: ${stderr.slice(0, 200)}`));
      } else if (response === undefined) {
        rejectResponse(new Error('Fixture process did not return a checkout response.'));
      } else {
        resolveResponse(response);
      }
    });
    child.stdin.write(
      `${JSON.stringify({
        operation: 'checkout',
        fixtureId: 'checkout',
        variant: 'seeded_teaching',
        experimentId: input.experimentId,
        attemptId: input.attemptId,
        ownerToken: input.ownerToken,
        attemptDirectory: input.attemptDirectory,
        appDatabasePath: input.appDatabasePath,
        ledgerDatabasePath: input.ledgerDatabasePath,
        intentId: input.intentId,
        requestId: input.requestId,
        customerId: 'customer-repair-fixture',
        sku: 'synthetic-widget',
        quantity: 1,
        scenario: 'single_intent_duplicate',
      })}\n`
    );
  });
}

describe('recorded fixture checkout idempotency regression', () => {
  const directories: string[] = [];
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('uses one payment, order, inventory commit, and confirmation for a repeated logical intent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'afterlife-repair-regression-'));
    directories.push(root);
    const attemptDirectory = join(root, 'attempt');
    const appDatabasePath = join(attemptDirectory, 'app.sqlite');
    const ledgerDatabasePath = join(attemptDirectory, 'ledger.sqlite');
    initializeCheckoutDatabases({ appDatabasePath, ledgerDatabasePath });
    const experimentId = 'e'.repeat(64);
    const intentId = 'intent-same-customer-checkout';
    const first = await executeFixtureRequest({
      experimentId,
      attemptId: randomUUID(),
      ownerToken: randomUUID(),
      attemptDirectory,
      appDatabasePath,
      ledgerDatabasePath,
      intentId,
      requestId: 'request-first',
    });
    const second = await executeFixtureRequest({
      experimentId,
      attemptId: randomUUID(),
      ownerToken: randomUUID(),
      attemptDirectory,
      appDatabasePath,
      ledgerDatabasePath,
      intentId,
      requestId: 'request-retry',
    });
    const snapshot = readCheckoutState({ appDatabasePath, ledgerDatabasePath });

    expect(first.status).toBe('completed');
    expect(second.status).toBe('completed');
    expect(
      snapshot.payments.length,
      'invariant I1: one successful payment per logical intent'
    ).toBe(1);
    expect(snapshot.orders).toHaveLength(1);
    expect(snapshot.inventory[0]?.committedUnits).toBe(1);
    expect(snapshot.confirmations).toHaveLength(1);
    expect(second.orderId).toBe(first.orderId);
    expect(second.paymentOperationId).toBe(first.paymentOperationId);
  });
});
