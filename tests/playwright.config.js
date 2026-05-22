const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './specs',
  timeout: 90_000,       // captures with multi-step scroll can take ~30s
  expect: { timeout: 5_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  webServer: {
    command: 'npx http-server fixtures -p 9876 --silent',
    url: 'http://localhost:9876',
    reuseExistingServer: true,
    timeout: 10_000,
  },
});
