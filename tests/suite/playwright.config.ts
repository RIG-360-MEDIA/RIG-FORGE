import { defineConfig, devices } from '@playwright/test'

/**
 * RIG Forge test suite. Runs against a server started on a SANDBOX schema
 * (tests/suite/scripts/sandbox-server.mjs), never against production data.
 * See tests/suite/README.md.
 */
const baseURL = process.env.FORGE_BASE_URL || 'http://localhost:3010'
const browserChannel = process.env.FORGE_BROWSER_CHANNEL || undefined // e.g. "msedge"

export default defineConfig({
  testDir: '.',
  outputDir: './.results/artifacts',
  globalSetup: './support/global-setup.ts',
  // Generous: from India every request makes several round trips to the Tokyo database.
  timeout: 180_000,
  expect: { timeout: 10_000 },
  retries: 0,
  // API specs share fixture users and run in a fixed order per file; files run in parallel.
  workers: Number(process.env.FORGE_WORKERS || 2),
  fullyParallel: false,
  reporter: [
    ['list'],
    ['json', { outputFile: './.results/results.json' }],
    ['html', { outputFolder: './.results/report', open: 'never' }],
  ],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    extraHTTPHeaders: { 'x-forge-test': 'suite' },
  },
  projects: [
    { name: 'api', testMatch: /api\/.*\.spec\.ts$/ },
    {
      name: 'ui',
      testMatch: /ui\/(?!mobile).*\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], channel: browserChannel },
    },
    {
      name: 'mobile',
      testMatch: /ui\/mobile.*\.spec\.ts$/,
      // Chromium with a phone viewport and touch, so it runs without WebKit installed.
      use: { ...devices['Pixel 7'], channel: browserChannel },
    },
  ],
})
