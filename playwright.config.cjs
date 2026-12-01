const { defineConfig, devices } = require('@playwright/test');

const baseURL = 'http://127.0.0.1:3210';

module.exports = defineConfig({
  testDir: './browser',
  use: {
    baseURL,
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    launchOptions: { executablePath: process.env.CHROMIUM_EXECUTABLE || undefined },
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npm start',
    env: { HOST: '127.0.0.1', PORT: '3210', NVE_API_KEY: '', FROST_CLIENT_ID: '' },
    url: baseURL + '/api/health',
  },
});
