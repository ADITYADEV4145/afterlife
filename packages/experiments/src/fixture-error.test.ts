import { describe, expect, it } from 'vitest';
import { fixtureProcessErrorFromMessage } from './process-supervisor.js';

describe('fixture process error diagnostics', () => {
  it('preserves SQLite context while removing owned attempt paths', () => {
    const error = fixtureProcessErrorFromMessage(
      {
        type: 'error',
        experimentId: 'a'.repeat(64),
        attemptId: '12bc390b-2fc6-4197-8cc1-4b486170a1e7',
        message: '/tmp/owned-attempt/app.sqlite: database is locked',
        database: 'app',
        operation: 'record_request_start',
        sqliteErrorCode: 5,
        sqliteErrorString: 'database is locked',
      },
      '/tmp/owned-attempt'
    );

    expect(error).toMatchObject({
      message: '[attempt]/app.sqlite: database is locked',
      database: 'app',
      operation: 'record_request_start',
      sqliteErrorCode: 5,
      sqliteErrorString: 'database is locked',
    });
    expect(error.message).not.toContain('/tmp/owned-attempt');
  });
});
