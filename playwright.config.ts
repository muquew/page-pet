import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

// E2E tests run the real demo page in headless Chromium. The browser
// binaries are expected in the Playwright cache (pnpm exec playwright
// install chromium); on this dev VM they live under
// ~/.cache/ms-playwright, and the locally installed build is pinned
// below when present so no second download is needed.
const LOCAL_CHROME = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const PORT = 8931;

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '*.spec.ts',
  timeout: 60_000,
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1000, height: 700 },
    launchOptions: existsSync(LOCAL_CHROME) ? { executablePath: LOCAL_CHROME } : {},
  },
  webServer: {
    command: 'node tests/e2e/static-server.mjs',
    port: PORT,
    reuseExistingServer: true,
    env: { PAGE_PET_E2E_PORT: String(PORT) },
  },
});
