import { defineConfig } from "@playwright/test";

// Set PW_CHROMIUM_PATH only when a browser is preinstalled somewhere else (e.g. a container).
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
const port = 3100;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "off",
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: `npm run dev -- --port ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
