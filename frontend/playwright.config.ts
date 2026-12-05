/** Start both real tiers for registration journeys when the parent runs E2E. */
import { defineConfig, devices } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// A fresh real database per invocation, inherited by workers on config reload.
// Unique registered owners isolate desktop/mobile mutations within that database.
const databaseName = process.env.LEDGER_E2E_DB_NAME ?? `ledger_e2e_${randomUUID().replaceAll('-', '')}`;
if (!/^ledger_e2e_[0-9a-f]{32}$/.test(databaseName)) throw new Error('E2E requires a disposable database name');
process.env.LEDGER_E2E_DB_NAME = databaseName;

export default defineConfig({
  testDir: './e2e', fullyParallel: false, workers: 1,
  metadata: { databaseName },
  use: { baseURL: 'http://127.0.0.1:5173', channel: 'chromium', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chromium' } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, channel: 'chromium' } },
  ],
  webServer: [
    {
      command: 'mvn -f ../backend/pom.xml spring-boot:run',
      url: 'http://127.0.0.1:8080/api/health', timeout: 120000, reuseExistingServer: false,
      env: { DB_NAME: databaseName, SEED_ON_STARTUP: 'true', PORT: '8080', CORS_ALLOWED_ORIGINS: 'http://127.0.0.1:5173' },
    },
    {
      command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1',
      url: 'http://127.0.0.1:5173', timeout: 30000, reuseExistingServer: false,
      env: { FRONTEND_PORT: '5173', API_PROXY_TARGET: 'http://127.0.0.1:8080', VITE_API_BASE_URL: '/api/v1' },
    },
  ],
});
