import { defineConfig, devices } from '@playwright/test';

const gl = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173/',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  // the GL flags are Chromium-only (WebKit refuses unknown options), so they are set per project
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 720 }, launchOptions: { args: gl } }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'], launchOptions: { args: gl } }, testMatch: /(mobile|cross)\.spec\.ts/ },
    // WebKit (Safari engine) and Firefox: installed and run in CI (PW_ALL_BROWSERS=1)
    ...(process.env.PW_ALL_BROWSERS ? [
      { name: 'desktop-webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 720 }, launchOptions: {} }, testMatch: /cross\.spec\.ts/ },
      { name: 'iphone-webkit', use: { ...devices['iPhone 13'], launchOptions: {} }, testMatch: /(mobile|cross)\.spec\.ts/ },
      { name: 'ipad-webkit', use: { ...devices['iPad Pro 11'], launchOptions: {} }, testMatch: /(mobile|cross)\.spec\.ts/ },
      { name: 'desktop-firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 720 } }, testMatch: /cross\.spec\.ts/ },
    ] : []),
  ],
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173/',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
