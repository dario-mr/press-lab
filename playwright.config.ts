import {defineConfig} from '@playwright/test'

const ci = !!process.env.CI
const gpu = !ci && process.platform === 'darwin'

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.browser.ts',
  fullyParallel: gpu,
  workers: gpu ? 4 : 1,
  timeout: ci ? 180_000 : 30_000,
  expect: {
    timeout: ci ? 20_000 : 5_000,
  },
  use: {
    baseURL: 'http://127.0.0.1:4173',
    viewport: {width: 1440, height: 840},
    launchOptions: {
      args: gpu ? ['--use-angle=metal', '--enable-gpu'] : ['--enable-unsafe-swiftshader'],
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