import { defineConfig } from '@playwright/test';
import { platform } from 'node:process';

const baseURL = 'http://127.0.0.1:5189';
export default defineConfig({
    testDir: './e2e',
    expect: { timeout: 15000 },
    use: {
        baseURL,
        channel: platform === 'win32' ? 'msedge' : 'chromium',
        viewport: { width: 1000, height: 740 },
        screenshot: 'only-on-failure',
    },
    webServer: {
        command: 'npm run dev -- --host 127.0.0.1 --port 5189 --strictPort',
        url: baseURL + '/e2e/',
    },
});
