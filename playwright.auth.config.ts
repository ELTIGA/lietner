import { defineConfig } from '@playwright/test';

// A real local Auth service and mail catcher. Never allow this suite to send mail to production.
const { API_URL, MAILPIT_URL, PUBLISHABLE_KEY } = process.env;
const local = /^http:\/\/127\.0\.0\.1:\d+$/;
if (!API_URL || !local.test(API_URL) || !MAILPIT_URL || !local.test(MAILPIT_URL) || !PUBLISHABLE_KEY) {
  throw new Error('Start local Supabase and run npm run test:auth.');
}

export default defineConfig({
  testDir: 'e2e',
  testMatch: 'auth.integration.ts',
  timeout: 45_000,
  use: { baseURL: 'http://localhost:5175', reducedMotion: 'reduce' },
  webServer: {
    command: 'npm run dev -- --port 5175 --strictPort',
    url: 'http://localhost:5175',
    env: {
      VITE_SUPABASE_URL: API_URL,
      VITE_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
      VITE_GOOGLE_OAUTH: 'true',
      VITE_SENTRY_DSN: '',
    },
  },
});
