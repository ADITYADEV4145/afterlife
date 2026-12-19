import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { withDatabaseOperation } from '../src/process.js';

const { DatabaseSync } = createRequire(import.meta.url)(
  'node:sqlite'
) as typeof import('node:sqlite');

describe('checkout fixture SQLite diagnostics', () => {
  it('captures the database operation and native SQLite error fields', () => {
    const db = new DatabaseSync(':memory:');

    try {
      let capturedError: unknown;
      try {
        withDatabaseOperation('ledger', 'read_payment', () =>
          db.exec('SELECT * FROM missing_payment_table')
        );
      } catch (error) {
        capturedError = error;
      }

      expect(capturedError).toMatchObject({
        database: 'ledger',
        operation: 'read_payment',
        sqliteErrorCode: expect.any(Number),
        sqliteErrorString: expect.any(String),
      });
    } finally {
      db.close();
    }
  });
});
