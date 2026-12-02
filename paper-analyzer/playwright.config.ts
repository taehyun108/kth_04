import path from "node:path";
import { defineConfig } from "@playwright/test";

// Set PW_CHROMIUM_PATH only when a browser is preinstalled somewhere else (e.g. a container).
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
const port = 3100;

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  timeout: 90_000,
  retries: 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${port}`,
    trace: "off",
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [
    // Builds the scanned (image-only) PDFs from the downloaded papers when they are missing.
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    { name: "e2e", testMatch: /.*\.spec\.ts/, dependencies: ["setup"] },
  ],
  webServer: [
    // A stand-in for OpenAlex, so tests never use the real service or its daily budget.
    { command: "node tests/e2e/fake-openalex.mjs 3101", url: "http://localhost:3101/__health", reuseExistingServer: false, timeout: 30_000 },
    {
      command: `npm run dev -- --port ${port}`,
      url: `http://localhost:${port}`,
      reuseExistingServer: false,
      timeout: 120_000,
      // Keep test data out of the real data/ folder. The mock model and the fake OpenAlex stand in for the real services.
      env: { PAPER_DATA_DIR: path.join(__dirname, ".e2e-data"), AI_PROVIDER: "mock", OPENALEX_BASE_URL: "http://localhost:3101" },
    },
  ],
});
