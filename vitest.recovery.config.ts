import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/**/*.recovery.test.ts', 'apps/**/*.recovery.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
