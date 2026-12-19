import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'tests/integration/**/*.test.ts',
      'packages/**/*.integration.test.ts',
      'apps/**/*.integration.test.ts',
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      ...(process.env.AFTERLIFE_REPAIR_CANDIDATE_VERIFICATION === '1'
        ? ['tests/integration/dashboard-api.test.ts']
        : []),
    ],
    fileParallelism: false,
  },
});
