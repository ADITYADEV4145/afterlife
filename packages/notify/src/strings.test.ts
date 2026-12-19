import { describe, expect, it } from 'vitest';
import { trimTrailingSlashes } from './strings.js';

describe('trimTrailingSlashes', () => {
  it('trims only trailing slash characters', () => {
    expect(trimTrailingSlashes('https://example.test/path///')).toBe('https://example.test/path');
    expect(trimTrailingSlashes('///')).toBe('');
    expect(trimTrailingSlashes('plain text')).toBe('plain text');
    expect(trimTrailingSlashes('')).toBe('');
  });
});
