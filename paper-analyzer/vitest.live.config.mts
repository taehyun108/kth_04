import path from "node:path";
import { defineConfig } from "vitest/config";

// Live checks that call the real NVIDIA API. Not part of `npm test`; run with `npm run compare:models`.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname) } },
  test: { include: ["tests/live/**/*.live.ts"], testTimeout: 30 * 60_000, hookTimeout: 60_000, fileParallelism: false },
});
