import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
await mkdir("docs/screenshots", { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 1060 },
  deviceScaleFactor: 1,
});
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
await page.goto("http://127.0.0.1:5173");
await page.locator(".prompt-card").first().waitFor();
await page.screenshot({ path: "docs/screenshots/desktop.png", fullPage: true });
await page.getByRole("button", { name: "新建提示词", exact: true }).click();
await page.screenshot({ path: "docs/screenshots/editor.png" });
await page.getByRole("button", { name: "取消", exact: true }).click();
await page.setViewportSize({ width: 390, height: 844 });
await page.screenshot({ path: "docs/screenshots/mobile.png", fullPage: true });
const overflow = await page.evaluate(
  () => document.documentElement.scrollWidth > innerWidth,
);
console.log(JSON.stringify({ errors, mobileOverflow: overflow }, null, 2));
await browser.close();
if (errors.length || overflow) process.exitCode = 1;
