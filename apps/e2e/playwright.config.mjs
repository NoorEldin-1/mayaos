import { defineConfig } from "@playwright/test";

// Each file works in a workspace of its own, so files run side by side and the tests of one file in order.
export default defineConfig({
  testDir: "heavy",
  testMatch: "*.spec.mjs",
  outputDir: "screens/heavy",
  workers: 4,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { actionTimeout: 10_000, navigationTimeout: 20_000, screenshot: "only-on-failure" },
});
