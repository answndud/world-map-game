import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  workers: 2,
  timeout: 90_000,
  reporter: 'list',
  use: { baseURL: 'http://localhost:5190', channel: 'chrome' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
  webServer: { command: 'node tools/dev.mjs', url: 'http://localhost:5190/healthz', reuseExistingServer: !process.env.CI, env: { WM_DB: join(mkdtempSync(join(tmpdir(), 'wm-')), 'browser.sqlite') } },
});
