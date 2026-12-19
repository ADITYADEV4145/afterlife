import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';

const { DatabaseSync } = createRequire(import.meta.url)(
  'node:sqlite'
) as typeof import('node:sqlite');
type DatabaseSyncInstance = InstanceType<typeof DatabaseSync>;

export const CHECKOUT_FIXTURE_ID = 'checkout';
export const CHECKOUT_PACKAGE_NAME = '@afterlife/fixture-checkout';

export interface CheckoutDatabasePaths {
  readonly appDatabasePath: string;
  readonly ledgerDatabasePath: string;
}

function openDatabase(path: string): DatabaseSyncInstance {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = FULL;');
    db.exec('PRAGMA foreign_keys = ON;');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function initializeCheckoutDatabases(paths: CheckoutDatabasePaths): void {
  mkdirSync(dirname(paths.appDatabasePath), { recursive: true });
  mkdirSync(dirname(paths.ledgerDatabasePath), { recursive: true });
  const app = openDatabase(paths.appDatabasePath);
  let ledger: DatabaseSyncInstance | undefined;
  try {
    ledger = openDatabase(paths.ledgerDatabasePath);
    app.exec(`
      CREATE TABLE IF NOT EXISTS products (
        sku TEXT PRIMARY KEY,
        unit_price_minor INTEGER NOT NULL CHECK(unit_price_minor >= 0)
      );
      CREATE TABLE IF NOT EXISTS inventory (
        sku TEXT PRIMARY KEY REFERENCES products(sku),
        initial_units INTEGER NOT NULL CHECK(initial_units >= 0),
        available_units INTEGER NOT NULL CHECK(available_units >= 0),
        committed_units INTEGER NOT NULL CHECK(committed_units >= 0),
        discarded_units INTEGER NOT NULL CHECK(discarded_units >= 0),
        restocked_units INTEGER NOT NULL CHECK(restocked_units >= 0)
      );
      CREATE TABLE IF NOT EXISTS request_history (
        request_id TEXT PRIMARY KEY,
        intent_id TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        sku TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK(quantity > 0),
        status TEXT NOT NULL CHECK(status IN ('started', 'completed', 'rejected', 'cancelled', 'failed')),
        response_json TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE TABLE IF NOT EXISTS orders (
        order_id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        intent_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        sku TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK(quantity > 0),
        amount_minor INTEGER NOT NULL CHECK(amount_minor >= 0),
        status TEXT NOT NULL CHECK(status IN ('committed', 'cancelled')),
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS inventory_commits (
        commit_id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        intent_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        sku TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK(quantity > 0),
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS confirmation_outbox (
        confirmation_id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        intent_id TEXT NOT NULL,
        order_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('queued', 'sent', 'cancelled')),
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS operation_events (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        intent_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        boundary_id TEXT,
        created_at TEXT NOT NULL
      );
      INSERT OR IGNORE INTO products (sku, unit_price_minor) VALUES ('synthetic-widget', 1299);
      INSERT OR IGNORE INTO inventory
        (sku, initial_units, available_units, committed_units, discarded_units, restocked_units)
        VALUES ('synthetic-widget', 20, 20, 0, 0, 0);
    `);
    ledger.exec(`
      CREATE TABLE IF NOT EXISTS payments (
        payment_operation_id TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        intent_id TEXT NOT NULL,
        request_id TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        amount_minor INTEGER NOT NULL CHECK(amount_minor >= 0),
        currency TEXT NOT NULL CHECK(currency = 'USD'),
        status TEXT NOT NULL CHECK(status IN ('succeeded', 'failed')),
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS compensations (
        compensation_id TEXT PRIMARY KEY,
        intent_id TEXT NOT NULL,
        payment_operation_id TEXT NOT NULL,
        amount_minor INTEGER NOT NULL CHECK(amount_minor >= 0),
        status TEXT NOT NULL CHECK(status = 'succeeded'),
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  } finally {
    app.close();
    ledger?.close();
  }
}

export interface RawCheckoutSnapshot {
  readonly requests: readonly Record<string, unknown>[];
  readonly payments: readonly Record<string, unknown>[];
  readonly orders: readonly Record<string, unknown>[];
  readonly inventory: readonly Record<string, unknown>[];
  readonly confirmations: readonly Record<string, unknown>[];
  readonly compensations: readonly Record<string, unknown>[];
  readonly operationSequence: readonly Record<string, unknown>[];
  readonly logicalIntentIds: readonly string[];
}

function rows(db: DatabaseSyncInstance, sql: string): Record<string, unknown>[] {
  return db.prepare(sql).all() as Record<string, unknown>[];
}

export function readCheckoutState(paths: CheckoutDatabasePaths): RawCheckoutSnapshot {
  const app = openDatabase(paths.appDatabasePath);
  const ledger = openDatabase(paths.ledgerDatabasePath);
  try {
    const rawRequests = rows(
      app,
      `SELECT request_id AS requestId, intent_id AS intentId, customer_id AS customerId,
              sku, quantity, status, response_json AS responseJson, created_at AS createdAt,
              completed_at AS completedAt
       FROM request_history ORDER BY request_id COLLATE BINARY`
    );
    const requests = rawRequests.map(({ responseJson, ...row }) => ({
      ...row,
      response:
        typeof responseJson === 'string'
          ? (JSON.parse(responseJson) as Record<string, unknown>)
          : null,
    }));
    const payments = rows(
      ledger,
      `SELECT payment_operation_id AS paymentOperationId, idempotency_key AS idempotencyKey,
              intent_id AS intentId, request_id AS requestId, customer_id AS customerId,
              amount_minor AS amountMinor, currency, status, created_at AS createdAt
       FROM payments ORDER BY payment_operation_id COLLATE BINARY`
    );
    const orders = rows(
      app,
      `SELECT order_id AS orderId, idempotency_key AS idempotencyKey, intent_id AS intentId,
              request_id AS requestId, customer_id AS customerId, sku, quantity,
              amount_minor AS amountMinor, status, created_at AS createdAt
       FROM orders ORDER BY order_id COLLATE BINARY`
    );
    const inventory = rows(
      app,
      `SELECT sku, initial_units AS initialUnits, available_units AS availableUnits,
              committed_units AS committedUnits, discarded_units AS discardedUnits,
              restocked_units AS restockedUnits
       FROM inventory ORDER BY sku COLLATE BINARY`
    );
    const confirmations = rows(
      app,
      `SELECT confirmation_id AS confirmationId, intent_id AS intentId, order_id AS orderId,
              request_id AS requestId, status, created_at AS createdAt
       FROM confirmation_outbox ORDER BY confirmation_id COLLATE BINARY`
    );
    const compensations = rows(
      ledger,
      `SELECT compensation_id AS compensationId, intent_id AS intentId,
              payment_operation_id AS paymentOperationId, amount_minor AS amountMinor,
              status, reason, created_at AS createdAt
       FROM compensations ORDER BY compensation_id COLLATE BINARY`
    );
    const operationSequence = rows(
      app,
      `SELECT sequence, intent_id AS intentId, request_id AS requestId, kind,
              boundary_id AS boundaryId, created_at AS createdAt
       FROM operation_events ORDER BY sequence ASC`
    );
    const logicalIntentIds = rows(
      app,
      'SELECT DISTINCT intent_id AS intentId FROM request_history ORDER BY intent_id COLLATE BINARY'
    ).map((row) => String(row.intentId));
    return {
      requests,
      payments,
      orders,
      inventory,
      confirmations,
      compensations,
      operationSequence,
      logicalIntentIds,
    };
  } finally {
    app.close();
    ledger.close();
  }
}
