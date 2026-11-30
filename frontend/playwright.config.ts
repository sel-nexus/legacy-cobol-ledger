/** Start both real tiers for registration journeys when the parent runs E2E. */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e', fullyParallel: false, workers: 1,
  use: { baseURL: 'http://127.0.0.1:5173', channel: 'chromium', trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chromium' } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, channel: 'chromium' } },
  ],
  webServer: [
    {
      command: 'mvn -f ../backend/pom.xml spring-boot:run',
      url: 'http://127.0.0.1:8080/api/health', timeout: 120000, reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1',
      url: 'http://127.0.0.1:5173', timeout: 30000, reuseExistingServer: !process.env.CI,
    },
  ],
});
