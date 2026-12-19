import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { initializeCheckoutDatabases, readCheckoutState } from '../src/index.js';

describe('checkout fixture databases', () => {
  let temporaryRoot: string | undefined;

  afterEach(() => {
    if (temporaryRoot !== undefined) {
      rmSync(temporaryRoot, { recursive: true, force: true });
      temporaryRoot = undefined;
    }
  });

  it('initializes separate application and ledger databases idempotently', () => {
    temporaryRoot = mkdtempSync(join(tmpdir(), 'afterlife-checkout-fixture-'));
    const paths = {
      appDatabasePath: join(temporaryRoot, 'app.sqlite'),
      ledgerDatabasePath: join(temporaryRoot, 'ledger.sqlite'),
    };

    initializeCheckoutDatabases(paths);
    const initial = readCheckoutState(paths);
    initializeCheckoutDatabases(paths);

    expect(readCheckoutState(paths)).toEqual(initial);
    expect(initial.inventory).toEqual([
      {
        sku: 'synthetic-widget',
        initialUnits: 20,
        availableUnits: 20,
        committedUnits: 0,
        discardedUnits: 0,
        restockedUnits: 0,
      },
    ]);
    expect(initial.payments).toEqual([]);
  });
});
