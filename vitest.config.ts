import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'tests/unit/**/*.test.ts',
      'packages/**/*.test.ts',
      'apps/**/*.test.ts',
      'fixtures/**/*.test.ts',
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      ...(process.env.AFTERLIFE_REPAIR_CANDIDATE_VERIFICATION === '1'
        ? ['apps/web/**', 'apps/api/**']
        : []),
    ],
  },
});
