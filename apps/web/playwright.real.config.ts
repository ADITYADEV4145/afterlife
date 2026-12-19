import { defineConfig } from '@playwright/test';
import config from './playwright.config';

export default defineConfig({
  ...config,
  testDir: './e2e',
  testIgnore: [],
  testMatch: 'dashboard.real.spec.ts',
  use: { ...config.use, baseURL: 'http://127.0.0.1:13001' },
  webServer: [
    {
      command: 'node ../api/dist/main.js',
      url: 'http://127.0.0.1:18788/api/v1/health',
      env: { AFTERLIFE_API_PORT: '18788' },
    },
    {
      command: 'npm run dev -- --port 13001 --strictPort',
      url: 'http://127.0.0.1:13001',
      env: { VITE_API_URL: 'http://127.0.0.1:18788' },
    },
  ],
});
