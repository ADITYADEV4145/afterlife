import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['fixtures/checkout/src/repair-idempotency.regression.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
