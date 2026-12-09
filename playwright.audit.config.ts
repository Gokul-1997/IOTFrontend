import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';

// This audit is always local. Chromium maps the deployed API to loopback as
// a second barrier behind the tests' HTTP fixtures, including for sockets.
const baseURL = process.env.UI_AUDIT_URL || 'http://127.0.0.1:4510';
if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(baseURL).hostname)) {
  throw new Error('The UI audit requires a local application and isolated API fixtures.');
}
const output = path.resolve(process.env.UI_AUDIT_OUTPUT || '../audit-reports/ui-2026-12-06/baseline');

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  retries: 0,
  workers: 3,
  outputDir: path.join(output, 'test-results'),
  reporter: [
    ['line'],
    ['json', { outputFile: path.join(output, 'results.json') }],
    ['html', { outputFolder: path.join(output, 'playwright-report'), open: 'never' }]
  ],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    serviceWorkers: 'block',
    launchOptions: { args: ['--host-resolver-rules=MAP stmapi.stmcnc.com 127.0.0.1, MAP stmmexa.stmcnc.com 127.0.0.1'] }
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }]
});
