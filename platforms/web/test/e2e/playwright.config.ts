import { defineConfig, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";

import { walletsLabPort, walletsLabURL } from "./support/accelerated-checkout-buttons/wallets-lab";

const port = Number(process.env.WEB_E2E_PORT ?? 4321);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  // Shopify Build gives the Linux web job a quota of 2 CPUs. On its N4 overflow nodes the job
  // still sees all 32 CPUs of the node, so Playwright's default (half the CPUs it sees) starts
  // 16 workers on 2 CPUs, and the experimental sample's Vite dev servers time out. One worker
  // is what the job gets on nodes that show it only its quota.
  workers: process.env.CI ? 1 : undefined,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testDir: "./tests/synthetic",
      use: { ...devices["Desktop Chrome"], baseURL },
    },
    {
      // The accelerated checkout buttons run against their lab, from source. Its adapter never
      // loads Portable Wallets.
      name: "accelerated-checkout-buttons",
      testDir: "./tests/accelerated-checkout-buttons",
      use: { ...devices["Desktop Chrome"], baseURL: walletsLabURL },
    },
  ],
  webServer: [
    {
      command: "node server.mjs",
      url: baseURL,
      // Always start our own server so a stale build or another process cannot
      // accidentally satisfy the readiness check.
      reuseExistingServer: false,
      env: { WEB_E2E_PORT: String(port) },
    },
    {
      command: `pnpm exec vite --config sample/vite.config.ts --port ${walletsLabPort} --strictPort`,
      cwd: fileURLToPath(
        new URL("../../components/shopify-accelerated-checkout-buttons", import.meta.url),
      ),
      url: walletsLabURL,
      reuseExistingServer: false,
      // Playwright owns browser startup.
      env: { BROWSER: "none" },
    },
  ],
});
