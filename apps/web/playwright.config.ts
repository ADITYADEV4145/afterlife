import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testIgnore: 'dashboard.real.spec.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:13000',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        channel: process.env.CHROME_EXECUTABLE
          ? undefined
          : process.env.BROWSER_CHANNEL || 'chrome',
        launchOptions: { executablePath: process.env.CHROME_EXECUTABLE || undefined },
      },
    },
  ],
  webServer: [
    {
      command: 'node --experimental-strip-types e2e/contract-server.ts',
      url: 'http://127.0.0.1:18787/ready',
    },
    {
      command: 'npm run dev -- --port 13000 --strictPort',
      url: 'http://127.0.0.1:13000',
      env: { VITE_API_URL: 'http://127.0.0.1:18787' },
    },
  ],
});
