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
  webServer: {
    command: `npm run dev -- --port ${port}`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
    // Keep test data out of the real data/ folder.
    // The mock model stands in for NVIDIA, so tests never call the network or need a key.
    env: { PAPER_DATA_DIR: path.join(__dirname, ".e2e-data"), AI_PROVIDER: "mock" },
  },
});
