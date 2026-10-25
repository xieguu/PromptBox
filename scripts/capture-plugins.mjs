import { chromium } from "@playwright/test";

// Visual verification only: no network interception and no provider requests.
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (new URL(message.location().url || "http://invalid").hostname === "me.kis.v2.scr.kaspersky-labs.com") return;
    errors.push(message.text());
  });
  await page.goto("http://127.0.0.1:5173/");
  await page.getByRole("button", { name: "AI 处理", exact: true }).waitFor();
  await page.getByRole("button", { name: "接口工具", exact: true }).waitFor();
  await page.screenshot({ path: "docs/screenshots/plugins-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "接口工具", exact: true }).click();
  await page.screenshot({ path: "docs/screenshots/interface-tools.png" });
  await page.getByRole("button", { name: "关闭接口工具", exact: true }).click();
  await page.getByRole("button", { name: "AI 处理", exact: true }).click();
  await page.screenshot({ path: "docs/screenshots/ai-processing.png" });
  await page.getByRole("button", { name: "关闭 AI 插件", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "接口工具", exact: true }).click();
  await page.screenshot({ path: "docs/screenshots/interface-tools-mobile.png" });
  const overflow = await page.locator(".pbtools").evaluate((element) => element.scrollWidth > element.clientWidth);
  console.log(JSON.stringify({ errors, mobileOverflow: overflow }));
  if (errors.length || overflow) process.exitCode = 1;
} finally {
  await browser.close();
}
