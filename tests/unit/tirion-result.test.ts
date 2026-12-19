import { describe, expect, it } from 'vitest';
import { classifyTirionExit, doctorReportsMissingProvider } from '@afterlife/integrations';

describe('classifyTirionExit', () => {
  it('classifies completed result JSON as success without treating permissions text as denial', () => {
    expect(
      classifyTirionExit(0, {
        exit_classification: 'success',
        outcome: { status: 'completed' },
        permissions: ['workspace'],
        final_text: 'The fail-on-ask setting was discussed, not triggered.',
      })
    ).toBe('success');
  });

  it('classifies explicit permission denials', () => {
    expect(
      classifyTirionExit(1, {
        exit_classification: 'permission_denied',
        outcome: { status: 'failed' },
      })
    ).toBe('permission_denied');
  });

  it('distinguishes incomplete runs and provider failures', () => {
    expect(classifyTirionExit(143, { outcome: { status: 'incomplete' } })).toBe('incomplete');
    expect(classifyTirionExit(1, { error: { code: 'RESOURCE_EXHAUSTED' } })).toBe('provider_error');
  });

  it('classifies otherwise unexplained non-zero exits as failures', () => {
    expect(classifyTirionExit(2, undefined)).toBe('failure');
  });
});

describe('doctorReportsMissingProvider', () => {
  it('detects missing provider checks in doctor JSON', () => {
    expect(
      doctorReportsMissingProvider({
        checks: { providers: { google: { status: 'missing' } } },
      })
    ).toBe(true);
    expect(doctorReportsMissingProvider('No provider is configured.')).toBe(true);
  });

  it('does not report a configured provider as missing', () => {
    expect(
      doctorReportsMissingProvider({
        checks: { providers: { google: { status: 'ready' } } },
      })
    ).toBe(false);
  });

  it('handles a long doctor diagnostic without pathological matching', () => {
    expect(
      doctorReportsMissingProvider({
        checks: { status: `${'provider '.repeat(100_000)}configured` },
      })
    ).toBe(false);
  });
});
