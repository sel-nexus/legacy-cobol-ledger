/** Configure browser journeys; the parent starts the real backend separately. */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e', timeout: 30000, fullyParallel: false,
  use: { baseURL: 'http://127.0.0.1:5173', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } }],
  webServer: {
    command: 'node node_modules/vite/bin/vite.js --host 0.0.0.0 --port 5173',
    url: 'http://127.0.0.1:5173', reuseExistingServer: true, timeout: 30000,
  },
});
