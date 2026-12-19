import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'tests/recovery/**/*.test.ts',
      'packages/**/*.recovery.test.ts',
      'apps/**/*.recovery.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/dist/**'],
    fileParallelism: false,
  },
});
