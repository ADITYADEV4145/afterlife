import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { resolve, relative, isAbsolute, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { CheckoutDatabasePaths } from './index.js';

const { DatabaseSync } = createRequire(import.meta.url)(
  'node:sqlite'
) as typeof import('node:sqlite');
type DatabaseSyncInstance = InstanceType<typeof DatabaseSync>;
type CheckoutDatabaseName = 'app' | 'ledger';

class FixtureDatabaseOperationError extends Error {
  public readonly database: CheckoutDatabaseName;
  public readonly operation: string;
  public readonly sqliteErrorCode?: number;
  public readonly sqliteErrorString?: string;

  public constructor(error: unknown, database: CheckoutDatabaseName, operation: string) {
    super(error instanceof Error ? error.message : 'Fixture database operation failed.');
    this.name = 'FixtureDatabaseOperationError';
    this.database = database;
    this.operation = operation;
    if (error !== null && typeof error === 'object') {
      if ('errcode' in error && typeof error.errcode === 'number') {
        this.sqliteErrorCode = error.errcode;
      }
      if ('errstr' in error && typeof error.errstr === 'string') {
        this.sqliteErrorString = error.errstr;
      }
    }
  }
}

export function withDatabaseOperation<T>(
  database: CheckoutDatabaseName,
  operation: string,
  action: () => T
): T {
  try {
    return action();
  } catch (error) {
    if (error instanceof FixtureDatabaseOperationError) throw error;
    throw new FixtureDatabaseOperationError(error, database, operation);
  }
}

const requestSchema = z
  .object({
    operation: z.literal('checkout'),
    fixtureId: z.literal('checkout'),
    variant: z.enum(['reference', 'seeded_teaching']),
    experimentId: z.string().regex(/^[a-f0-9]{64}$/),
    attemptId: z.string().uuid(),
    ownerToken: z.string().uuid(),
    attemptDirectory: z.string().min(1),
    appDatabasePath: z.string().min(1),
    ledgerDatabasePath: z.string().min(1),
    intentId: z.string().min(1).max(100),
    requestId: z.string().min(1).max(100),
    customerId: z.string().min(1).max(100),
    sku: z.literal('synthetic-widget'),
    quantity: z.number().int().positive().max(100),
    scenario: z.enum([
      'normal_success',
      'rejected_insufficient_inventory',
      'independent_intents',
      'single_intent_duplicate',
      'cancel_before_payment',
    ]),
  })
  .strict();

type FixtureRequest = z.infer<typeof requestSchema>;
type FixtureResponse = {
  readonly status: 'completed' | 'rejected' | 'cancelled' | 'failed';
  readonly orderId: string | null;
  readonly paymentOperationId: string | null;
  readonly reason: string | null;
};

type SupervisorMessage = { readonly type: 'continue' } | { readonly type: 'stop' };

const boundaryIds = new Set([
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

function database(databaseName: CheckoutDatabaseName, path: string): DatabaseSyncInstance {
  const db = withDatabaseOperation(databaseName, 'open_database', () => new DatabaseSync(path));
  try {
    withDatabaseOperation(databaseName, 'set_busy_timeout', () =>
      db.exec('PRAGMA busy_timeout = 5000;')
    );
    withDatabaseOperation(databaseName, 'set_synchronous', () =>
      db.exec('PRAGMA synchronous = FULL;')
    );
    withDatabaseOperation(databaseName, 'set_foreign_keys', () =>
      db.exec('PRAGMA foreign_keys = ON;')
    );
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function writeMessage(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function validateOwnedPaths(request: FixtureRequest): CheckoutDatabasePaths {
  const attemptDirectory = resolve(request.attemptDirectory);
  const appDatabasePath = resolve(request.appDatabasePath);
  const ledgerDatabasePath = resolve(request.ledgerDatabasePath);
  for (const path of [attemptDirectory, appDatabasePath, ledgerDatabasePath]) {
    if (!isAbsolute(path)) {
      throw new Error('Fixture paths must be absolute.');
    }
    const pathFromAttempt = relative(attemptDirectory, path);
    if (pathFromAttempt.startsWith(`..${sep}`) || pathFromAttempt === '..') {
      throw new Error('Fixture database paths must remain inside the owned attempt directory.');
    }
  }
  if (appDatabasePath !== resolve(attemptDirectory, 'app.sqlite')) {
    throw new Error('Application database path is not registered for this fixture attempt.');
  }
  if (ledgerDatabasePath !== resolve(attemptDirectory, 'ledger.sqlite')) {
    throw new Error('Payment ledger path is not registered for this fixture attempt.');
  }
  return { appDatabasePath, ledgerDatabasePath };
}

async function nextSupervisorMessage(iterator: AsyncIterator<string>): Promise<SupervisorMessage> {
  const line = await iterator.next();
  if (line.done) {
    throw new Error('Supervisor closed the fixture boundary channel.');
  }
  const parsed = JSON.parse(line.value) as unknown;
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    !('type' in parsed) ||
    (parsed.type !== 'continue' && parsed.type !== 'stop')
  ) {
    throw new Error('Fixture received an unknown supervisor decision.');
  }
  return parsed as SupervisorMessage;
}

async function boundary(
  request: FixtureRequest,
  iterator: AsyncIterator<string>,
  boundaryId: string
): Promise<void> {
  if (!boundaryIds.has(boundaryId)) {
    throw new Error('Fixture attempted an undeclared boundary.');
  }
  const app = database('app', request.appDatabasePath);
  try {
    withDatabaseOperation('app', 'record_boundary_event', () =>
      app
        .prepare(
          `INSERT INTO operation_events (intent_id, request_id, kind, boundary_id, created_at)
         VALUES (?, ?, 'boundary', ?, ?)`
        )
        .run(request.intentId, request.requestId, boundaryId, new Date().toISOString())
    );
  } finally {
    app.close();
  }
  writeMessage({
    type: 'boundary',
    fixtureId: request.fixtureId,
    variant: request.variant,
    experimentId: request.experimentId,
    attemptId: request.attemptId,
    ownerToken: request.ownerToken,
    boundaryId,
    pid: process.pid,
    observedAt: new Date().toISOString(),
  });
  const decision = await nextSupervisorMessage(iterator);
  if (decision.type === 'stop') {
    throw new Error('Supervisor ended the fixture request.');
  }
}

function stableIdentifier(prefix: string, value: string): string {
  const digest = createHash('sha256').update(value).digest('hex').slice(0, 24);
  return `${prefix}_${digest}`;
}

function recordRequestStart(db: DatabaseSyncInstance, request: FixtureRequest): void {
  withDatabaseOperation('app', 'record_request_start', () =>
    db
      .prepare(
        `INSERT OR IGNORE INTO request_history
      (request_id, intent_id, customer_id, sku, quantity, status, response_json, created_at, completed_at)
     VALUES (?, ?, ?, ?, ?, 'started', NULL, ?, NULL)`
      )
      .run(
        request.requestId,
        request.intentId,
        request.customerId,
        request.sku,
        request.quantity,
        new Date().toISOString()
      )
  );
}

function updateRequest(
  db: DatabaseSyncInstance,
  request: FixtureRequest,
  response: FixtureResponse
): void {
  withDatabaseOperation('app', 'update_request', () => {
    db.prepare(
      `UPDATE request_history SET status = ?, response_json = ?, completed_at = ? WHERE request_id = ?`
    ).run(response.status, JSON.stringify(response), new Date().toISOString(), request.requestId);
    db.prepare(
      `INSERT INTO operation_events (intent_id, request_id, kind, boundary_id, created_at)
       VALUES (?, ?, ?, NULL, ?)`
    ).run(
      request.intentId,
      request.requestId,
      `response_${response.status}`,
      new Date().toISOString()
    );
  });
}

function recordOperationEvent(
  app: DatabaseSyncInstance,
  request: FixtureRequest,
  kind: 'payment_committed' | 'order_persisted' | 'inventory_committed' | 'confirmation_enqueued'
): void {
  withDatabaseOperation('app', `record_${kind}_event`, () =>
    app
      .prepare(
        `INSERT INTO operation_events (intent_id, request_id, kind, boundary_id, created_at)
         VALUES (?, ?, ?, NULL, ?)`
      )
      .run(request.intentId, request.requestId, kind, new Date().toISOString())
  );
}

function readPayment(
  ledger: DatabaseSyncInstance,
  idempotencyKey: string
): Record<string, unknown> | undefined {
  return withDatabaseOperation(
    'ledger',
    'read_payment',
    () =>
      ledger
        .prepare(
          `SELECT payment_operation_id AS paymentOperationId, intent_id AS intentId,
              request_id AS requestId, amount_minor AS amountMinor
       FROM payments WHERE idempotency_key = ?`
        )
        .get(idempotencyKey) as Record<string, unknown> | undefined
  );
}

function ensurePayment(
  ledger: DatabaseSyncInstance,
  request: FixtureRequest,
  idempotencyKey: string,
  amountMinor: number
): Record<string, unknown> {
  return withDatabaseOperation('ledger', 'ensure_payment', () => {
    ledger.exec('BEGIN IMMEDIATE');
    try {
      const existing = readPayment(ledger, idempotencyKey);
      if (existing !== undefined) {
        ledger.exec('COMMIT');
        return existing;
      }
      const paymentOperationId = stableIdentifier(
        'pay',
        `${request.intentId}|${request.requestId}`
      );
      ledger
        .prepare(
          `INSERT OR IGNORE INTO payments
          (payment_operation_id, idempotency_key, intent_id, request_id, customer_id,
           amount_minor, currency, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'USD', 'succeeded', ?)`
        )
        .run(
          paymentOperationId,
          idempotencyKey,
          request.intentId,
          request.requestId,
          request.customerId,
          amountMinor,
          new Date().toISOString()
        );
      const payment = readPayment(ledger, idempotencyKey);
      if (payment === undefined) {
        throw new Error('Synthetic payment did not create a ledger record.');
      }
      ledger.exec('COMMIT');
      return payment;
    } catch (error) {
      try {
        ledger.exec('ROLLBACK');
      } catch {
        // The original transaction error carries the useful diagnostic.
      }
      throw error;
    }
  });
}

function readOrder(
  app: DatabaseSyncInstance,
  idempotencyKey: string
): Record<string, unknown> | undefined {
  return withDatabaseOperation(
    'app',
    'read_order',
    () =>
      app
        .prepare(
          `SELECT order_id AS orderId, intent_id AS intentId, request_id AS requestId
       FROM orders WHERE idempotency_key = ?`
        )
        .get(idempotencyKey) as Record<string, unknown> | undefined
  );
}

function ensureOrder(
  app: DatabaseSyncInstance,
  request: FixtureRequest,
  idempotencyKey: string,
  amountMinor: number
): Record<string, unknown> {
  return withDatabaseOperation('app', 'ensure_order', () => {
    app.exec('BEGIN IMMEDIATE');
    try {
      const existing = readOrder(app, idempotencyKey);
      if (existing !== undefined) {
        app.exec('COMMIT');
        return existing;
      }
      const orderId = stableIdentifier('ord', `${request.intentId}|${request.requestId}`);
      app
        .prepare(
          `INSERT OR IGNORE INTO orders
      (order_id, idempotency_key, intent_id, request_id, customer_id, sku, quantity,
       amount_minor, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'committed', ?)`
        )
        .run(
          orderId,
          idempotencyKey,
          request.intentId,
          request.requestId,
          request.customerId,
          request.sku,
          request.quantity,
          amountMinor,
          new Date().toISOString()
        );
      const order = readOrder(app, idempotencyKey);
      if (order === undefined) {
        throw new Error('Synthetic order was not persisted.');
      }
      app.exec('COMMIT');
      return order;
    } catch (error) {
      try {
        app.exec('ROLLBACK');
      } catch {
        // The original transaction error carries the useful diagnostic.
      }
      throw error;
    }
  });
}

function ensureInventoryCommit(
  app: DatabaseSyncInstance,
  request: FixtureRequest,
  idempotencyKey: string
): void {
  withDatabaseOperation('app', 'ensure_inventory_commit', () => {
    app.exec('BEGIN IMMEDIATE');
    try {
      const existing = app
        .prepare('SELECT commit_id FROM inventory_commits WHERE idempotency_key = ?')
        .get(idempotencyKey);
      if (existing === undefined) {
        const available = app
          .prepare('SELECT available_units AS available FROM inventory WHERE sku = ?')
          .get(request.sku) as { available: number } | undefined;
        if (available === undefined || Number(available.available) < request.quantity) {
          throw new Error('Inventory changed before the checkout could commit.');
        }
        app
          .prepare(
            `UPDATE inventory
           SET available_units = available_units - ?, committed_units = committed_units + ?
           WHERE sku = ?`
          )
          .run(request.quantity, request.quantity, request.sku);
        app
          .prepare(
            `INSERT INTO inventory_commits
          (commit_id, idempotency_key, intent_id, request_id, sku, quantity, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            stableIdentifier('inv', `${request.intentId}|${request.requestId}`),
            idempotencyKey,
            request.intentId,
            request.requestId,
            request.sku,
            request.quantity,
            new Date().toISOString()
          );
      }
      app.exec('COMMIT');
    } catch (error) {
      try {
        app.exec('ROLLBACK');
      } catch {
        // The original transaction error carries the useful diagnostic.
      }
      throw error;
    }
  });
}

function ensureConfirmation(
  app: DatabaseSyncInstance,
  request: FixtureRequest,
  idempotencyKey: string,
  orderId: string
): void {
  withDatabaseOperation('app', 'ensure_confirmation', () => {
    app.exec('BEGIN IMMEDIATE');
    try {
      const existing = app
        .prepare('SELECT confirmation_id FROM confirmation_outbox WHERE idempotency_key = ?')
        .get(idempotencyKey);
      if (existing === undefined) {
        app
          .prepare(
            `INSERT OR IGNORE INTO confirmation_outbox
      (confirmation_id, idempotency_key, intent_id, order_id, request_id, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'queued', ?)`
          )
          .run(
            stableIdentifier('cnf', `${request.intentId}|${request.requestId}`),
            idempotencyKey,
            request.intentId,
            orderId,
            request.requestId,
            new Date().toISOString()
          );
      }
      app.exec('COMMIT');
    } catch (error) {
      try {
        app.exec('ROLLBACK');
      } catch {
        // The original transaction error carries the useful diagnostic.
      }
      throw error;
    }
  });
}

async function runCheckout(
  request: FixtureRequest,
  iterator: AsyncIterator<string>
): Promise<FixtureResponse> {
  const paths = validateOwnedPaths(request);
  const app = database('app', paths.appDatabasePath);
  let ledger: DatabaseSyncInstance;
  try {
    ledger = database('ledger', paths.ledgerDatabasePath);
  } catch (error) {
    app.close();
    throw error;
  }
  try {
    recordRequestStart(app, request);
    const { product, available } = withDatabaseOperation(
      'app',
      'read_checkout_prerequisites',
      () => ({
        product: app
          .prepare('SELECT unit_price_minor AS price FROM products WHERE sku = ?')
          .get(request.sku) as { price: number } | undefined,
        available: app
          .prepare('SELECT available_units AS units FROM inventory WHERE sku = ?')
          .get(request.sku) as { units: number } | undefined,
      })
    );
    if (product === undefined || available === undefined) {
      throw new Error('Checkout fixture manifest does not contain the requested SKU.');
    }
    if (request.scenario === 'cancel_before_payment') {
      const response: FixtureResponse = {
        status: 'cancelled',
        orderId: null,
        paymentOperationId: null,
        reason: 'cancelled_before_payment',
      };
      updateRequest(app, request, response);
      return response;
    }
    if (
      request.scenario === 'rejected_insufficient_inventory' ||
      Number(available.units) < request.quantity
    ) {
      const response: FixtureResponse = {
        status: 'rejected',
        orderId: null,
        paymentOperationId: null,
        reason: 'insufficient_inventory',
      };
      updateRequest(app, request, response);
      return response;
    }

    const reference = request.variant === 'reference';
    const paymentKey = reference ? request.intentId : request.requestId;
    const orderKey = reference ? request.intentId : request.requestId;
    const inventoryKey = reference ? request.intentId : request.requestId;
    const confirmationKey = reference ? request.intentId : request.requestId;
    let payment = readPayment(ledger, paymentKey);
    if (payment === undefined) {
      await boundary(request, iterator, 'before_payment_commit');
      payment = ensurePayment(
        ledger,
        request,
        paymentKey,
        Number(product.price) * request.quantity
      );
      await boundary(request, iterator, 'after_payment_commit');
      recordOperationEvent(app, request, 'payment_committed');
    }

    let order = readOrder(app, orderKey);
    if (order === undefined) {
      await boundary(request, iterator, 'before_order_persist');
      order = ensureOrder(app, request, orderKey, Number(product.price) * request.quantity);
      await boundary(request, iterator, 'after_order_persist');
      recordOperationEvent(app, request, 'order_persisted');
    }

    const inventoryCommit = withDatabaseOperation('app', 'read_inventory_commit', () =>
      app
        .prepare('SELECT commit_id FROM inventory_commits WHERE idempotency_key = ?')
        .get(inventoryKey)
    );
    if (inventoryCommit === undefined) {
      await boundary(request, iterator, 'before_inventory_commit');
      ensureInventoryCommit(app, request, inventoryKey);
      await boundary(request, iterator, 'after_inventory_commit');
      recordOperationEvent(app, request, 'inventory_committed');
    }

    const confirmation = withDatabaseOperation('app', 'read_confirmation', () =>
      app
        .prepare('SELECT confirmation_id FROM confirmation_outbox WHERE idempotency_key = ?')
        .get(confirmationKey)
    );
    if (confirmation === undefined) {
      await boundary(request, iterator, 'before_confirmation_enqueue');
      ensureConfirmation(app, request, confirmationKey, String(order.orderId));
      await boundary(request, iterator, 'after_confirmation_enqueue');
      recordOperationEvent(app, request, 'confirmation_enqueued');
    }

    await boundary(request, iterator, 'before_final_response');
    const response: FixtureResponse = {
      status: 'completed',
      orderId: String(order.orderId),
      paymentOperationId: String(payment.paymentOperationId),
      reason: null,
    };
    updateRequest(app, request, response);
    return response;
  } finally {
    app.close();
    ledger.close();
  }
}

async function main(): Promise<void> {
  const lines = createInterface({ input: process.stdin });
  const iterator = lines[Symbol.asyncIterator]();
  const firstLine = await iterator.next();
  if (firstLine.done) {
    throw new Error('Fixture supervisor did not provide a registered request.');
  }
  const request = requestSchema.parse(JSON.parse(firstLine.value));
  const ownerToken = process.env.AFTERLIFE_FIXTURE_OWNER_TOKEN;
  if (ownerToken === undefined || ownerToken !== request.ownerToken) {
    throw new Error('Fixture process ownership handshake failed.');
  }
  writeMessage({
    type: 'hello',
    fixtureId: request.fixtureId,
    variant: request.variant,
    experimentId: request.experimentId,
    attemptId: request.attemptId,
    ownerToken,
    pid: process.pid,
  });
  try {
    const response = await runCheckout(request, iterator);
    writeMessage({
      type: 'result',
      experimentId: request.experimentId,
      attemptId: request.attemptId,
      requestId: request.requestId,
      response,
      completedAt: new Date().toISOString(),
    });
  } catch (error) {
    const databaseError = error instanceof FixtureDatabaseOperationError ? error : undefined;
    const message = error instanceof Error ? error.message : 'Fixture process failed.';
    const sanitize = (value: string) =>
      value.replaceAll(request.attemptDirectory, '[attempt]').slice(0, 300);
    writeMessage({
      type: 'error',
      experimentId: request.experimentId,
      attemptId: request.attemptId,
      message: sanitize(message),
      ...(databaseError === undefined
        ? {}
        : {
            database: databaseError.database,
            operation: databaseError.operation,
            ...(databaseError.sqliteErrorCode === undefined
              ? {}
              : { sqliteErrorCode: databaseError.sqliteErrorCode }),
            ...(databaseError.sqliteErrorString === undefined
              ? {}
              : { sqliteErrorString: sanitize(databaseError.sqliteErrorString) }),
          }),
    });
    process.exitCode = 1;
  } finally {
    lines.close();
  }
}

if (
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
) {
  await main();
}
