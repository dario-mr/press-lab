import {defineConfig} from '@playwright/test'

const ci = !!process.env.CI

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.browser.ts',
  workers: 1,
  timeout: ci ? 180_000 : 30_000,
  expect: {
    timeout: ci ? 20_000 : 5_000,
  },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: {width: 1440, height: 840},
    launchOptions: {
      args: ['--enable-unsafe-swiftshader'],
    },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm dev --host 127.0.0.1 --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !ci,
  },
})