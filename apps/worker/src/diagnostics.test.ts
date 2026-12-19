import { describe, expect, it } from 'vitest';
import { z, ZodError } from 'zod';
import { classifyWorkerFailure, formatWorkerFailureDiagnostic } from './diagnostics.js';

const secretText = 'Bearer sk-live-test-secret-value';

describe('worker failure diagnostics', () => {
  it('classifies provider errors without exposing message text', () => {
    const error = Object.assign(new Error(`Provider response contained ${secretText}`), {
      name: 'ProviderError',
      code: 'RESOURCE_EXHAUSTED',
    });
    const classification = classifyWorkerFailure(error);
    const diagnostic = formatWorkerFailureDiagnostic(classification);

    expect(classification).toEqual({
      errorName: 'ProviderError',
      errorCode: 'RESOURCE_EXHAUSTED',
      category: 'provider',
    });
    expect(diagnostic).not.toContain(secretText);
    expect(diagnostic).not.toContain(error.message);
  });

  it('classifies SQLite codes from errcode without exposing errstr text', () => {
    const error = Object.assign(new Error(`database is locked for ${secretText}`), {
      code: 'ERR_SQLITE_ERROR',
      errcode: 5,
      errstr: `database is locked for ${secretText}`,
    });
    const classification = classifyWorkerFailure(error);
    const diagnostic = formatWorkerFailureDiagnostic(classification);

    expect(classification).toEqual({
      errorName: 'Error',
      errorCode: 'SQLITE_BUSY',
      category: 'storage',
    });
    expect(diagnostic).not.toContain(secretText);
    expect(diagnostic).not.toContain(error.message);
  });

  it('classifies lease fencing errors without exposing the run identifier', () => {
    const error = new Error(`Worker lease is expired or fenced for run ${secretText}`);
    const classification = classifyWorkerFailure(error);
    const diagnostic = formatWorkerFailureDiagnostic(classification);

    expect(classification).toEqual({
      errorName: 'Error',
      errorCode: null,
      category: 'lease',
    });
    expect(diagnostic).not.toContain(secretText);
    expect(diagnostic).not.toContain(error.message);
  });

  it('classifies Zod validation errors and only retains allow-listed names and codes', () => {
    const validationError = new ZodError([
      { code: z.ZodIssueCode.custom, path: [], message: secretText },
    ]);
    const classification = classifyWorkerFailure(validationError);
    const diagnostic = formatWorkerFailureDiagnostic(classification);

    expect(classification).toEqual({
      errorName: 'ZodError',
      errorCode: null,
      category: 'validation',
    });
    expect(diagnostic).not.toContain(secretText);

    const untrustedError = Object.assign(new Error(secretText), {
      name: `ProviderError ${secretText}`,
      code: secretText,
    });
    expect(classifyWorkerFailure(untrustedError)).toEqual({
      errorName: 'Error',
      errorCode: null,
      category: 'unknown',
    });
  });
});
