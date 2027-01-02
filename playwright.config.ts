import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  // The Windows clipboard is shared by browser contexts; serialize clipboard tests.
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:5173",
    // Keep Edge as the normal Windows target; CI may supply a Chromium executable.
    ...(process.env.PROMPTBOX_BROWSER_EXECUTABLE
      ? { launchOptions: { executablePath: process.env.PROMPTBOX_BROWSER_EXECUTABLE } }
      : { channel: "msedge" }),
    headless: true,
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // Production preview avoids HMR and exercises the exact shipped build.
    command: process.env.PROMPTBOX_E2E_SERVE === "preview" ? "npm run preview" : "npm run dev",
    url: "http://127.0.0.1:5173",
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
