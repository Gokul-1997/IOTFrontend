import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/** Stable fixture verification without development HMR sockets or an external API. */
export default defineConfig({
  ...base,
  use: { ...base.use, baseURL: 'http://127.0.0.1:4400' },
  webServer: {
    command: 'NG_BUILD_MAX_WORKERS=1 npm start -- --host 127.0.0.1 --port 4400 --hmr=false --live-reload=false',
    url: 'http://127.0.0.1:4400', reuseExistingServer: true, timeout: 120_000
  }
});
