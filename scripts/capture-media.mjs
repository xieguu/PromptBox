import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";

// A fresh, disposable browser context keeps screenshot fixtures out of the user's library.
// All sample artwork is drawn locally on canvas. No provider calls or network mocks.
await mkdir("docs/screenshots", { recursive: true });
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1060 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  const overflows = {};
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    if (new URL(message.location().url || "http://invalid").hostname === "me.kis.v2.scr.kaspersky-labs.com") return;
    errors.push(message.text());
  });
  await page.goto("http://127.0.0.1:5173/");
  await expect(page.locator(".prompt-card")).toHaveCount(9);
  const images = await page.evaluate(async () => {
    const makeScene = (variant) => {
      const canvas = document.createElement("canvas");
      canvas.width = 900;
      canvas.height = 640;
      const ctx = canvas.getContext("2d");
      const polygon = (points, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
        ctx.closePath();
        ctx.fill();
      };
      const ellipse = (x, y, rx, ry, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      };
      ctx.fillStyle = variant ? "#f3e6f5" : "#d9eaf5";
      ctx.fillRect(0, 0, 900, 640);
      ellipse(704, 122, 64, 64, variant ? "#ffefd9" : "#fff5d9");
      for (let i = 0; i < 4; i++) {
        const x = 130 + i * 230;
        const y = 94 + (i % 2) * 75;
        ellipse(x, y, 60, 18, "#fffaf3");
        ellipse(x + 22, y - 12, 34, 25, "#fffaf3");
      }
      ctx.fillStyle = "#92bec9";
      ctx.fillRect(0, 285, 900, 355);
      polygon([[0, 330], [220, 202], [350, 298], [480, 245], [690, 350]], "#b3c1ce");
      polygon([[0, 393], [170, 317], [400, 365], [485, 640], [0, 640]], "#a6bca9");
      polygon([[900, 340], [665, 300], [552, 405], [430, 640], [900, 640]], "#c4cbb0");
      polygon([[330, 640], [490, 426], [680, 332], [716, 338], [544, 453], [458, 640]], "#f3e4cd");
      const house = (x, y, w, h, body, roof) => {
        ctx.fillStyle = body;
        ctx.fillRect(x, y, w, h);
        polygon([[x - 12, y], [x + w / 2, y - w / 2], [x + w + 12, y]], roof);
        ctx.fillStyle = "#75818f";
        ctx.fillRect(x + w * 0.17, y + h * 0.24, w * 0.2, h * 0.23);
        ctx.fillRect(x + w * 0.6, y + h * 0.24, w * 0.2, h * 0.23);
        ctx.fillStyle = "#aa9c91";
        ctx.fillRect(x + w * 0.4, y + h * 0.55, w * 0.23, h * 0.45);
      };
      house(80, 380, 150, 160, "#f2e9d6", "#aa8c91");
      house(240, 345, 106, 116, "#e9deeb", "#978ca4");
      house(655, 380, 142, 150, "#f8e9d9", "#a38b9f");
      house(730, 306, 77, 85, "#e5ddd6", "#8d98aa");
      for (let i = 0; i < 11; i++) {
        const x = 30 + i * 83;
        const y = 565 + (i % 3) * 28;
        ctx.fillStyle = "#849f8a";
        ctx.fillRect(x - 2, y - 18, 4, 43);
        ellipse(x - 6, y - 12, 16, 9, "#a7bea3");
        ellipse(x + 8, y + 2, 17, 10, "#a7bea3");
        ellipse(x, y - 22, 12, 12, variant ? "#c1a8d4" : "#e8bdc6");
        ellipse(x, y - 22, 4, 4, "#f8e9b5");
      }
      ctx.fillStyle = "#ffffffd9";
      ctx.fillRect(24, 24, 167, 35);
      ctx.fillStyle = "#625574";
      ctx.font = '16px "Microsoft YaHei", sans-serif';
      ctx.fillText("本地预览样例 · 海边", 35, 47);
      return canvas.toDataURL("image/png").split(",")[1];
    };
    const cat = document.createElement("canvas");
    cat.width = 900;
    cat.height = 640;
    const ctx = cat.getContext("2d");
    ctx.fillStyle = "#f1eaf6";
    ctx.fillRect(0, 0, 900, 640);
    ctx.fillStyle = "#e2d6ed";
    ctx.beginPath();
    ctx.ellipse(450, 340, 240, 230, 0, 0, Math.PI * 2);
    ctx.fill();
    const mascot = new Image();
    mascot.src = "/mascot.svg";
    await mascot.decode();
    ctx.drawImage(mascot, 230, 105, 440, 440);
    ctx.fillStyle = "#a495b5";
    for (let i = 0; i < 7; i++) {
      const x = 110 + i * 110;
      const y = i % 2 ? 550 : 125;
      ctx.beginPath();
      ctx.moveTo(x, y - 9); ctx.lineTo(x + 3, y - 3); ctx.lineTo(x + 9, y);
      ctx.lineTo(x + 3, y + 3); ctx.lineTo(x, y + 9); ctx.lineTo(x - 3, y + 3);
      ctx.lineTo(x - 9, y); ctx.lineTo(x - 3, y - 3); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = "#6c5c7b";
    ctx.font = '16px "Microsoft YaHei", sans-serif';
    ctx.fillText("本地预览样例 · 小猫手账", 30, 42);
    return [makeScene(false), makeScene(true), cat.toDataURL("image/png").split(",")[1]];
  });
  const files = images.map((data, i) => ({ name: ["海边小镇.png", "暮色花园.png", "小猫手账.png"][i], mimeType: "image/png", buffer: Buffer.from(data, "base64") }));
  const card = (title) => page.getByRole("article", { name: title, exact: true });
  const attach = async (title, attachments) => {
    await card(title).getByRole("button", { name: "编辑", exact: true }).click();
    await page.getByLabel("添加效果图片或视频", { exact: true }).setInputFiles(attachments);
    await expect(page.locator(".media-editor-item")).toHaveCount(attachments.length);
    await page.getByRole("button", { name: "保存提示词", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(card(title).locator(".media-preview img")).toBeVisible();
  };
  await attach("电影感人像摄影", [files[2]]);
  await attach("治愈系日系场景", [files[0], files[1]]);
  if (await page.getByRole("button", { name: "关闭提示", exact: true }).count())
    await page.getByRole("button", { name: "关闭提示", exact: true }).click();
  const readyImages = async (selector) => {
    await page.waitForFunction((query) => [...document.querySelectorAll(query)].every((image) => image.complete && image.naturalWidth > 0), selector);
  };
  const checkOverflow = async (key) => {
    overflows[key] = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || [...document.querySelectorAll("dialog[open]")].some((dialog) => dialog.scrollWidth > dialog.clientWidth));
  };
  await page.evaluate(() => window.scrollTo(0, 0));
  await readyImages(".media-preview img");
  await page.screenshot({ path: "docs/screenshots/media-desktop.png" });
  await checkOverflow("desktop");
  await card("治愈系日系场景").getByRole("button", { name: "查看生成效果", exact: true }).click();
  await expect(page.locator(".media-stage img")).toBeVisible();
  await readyImages(".media-stage img");
  await page.screenshot({ path: "docs/screenshots/media-detail.png" });
  await checkOverflow("detail");
  await page.getByRole("button", { name: "原尺寸查看", exact: true }).click();
  await checkOverflow("zoomed");
  await page.getByRole("button", { name: "适应窗口", exact: true }).click();
  await page.getByRole("button", { name: "关闭窗口", exact: true }).click();
  await card("治愈系日系场景").getByRole("button", { name: "编辑", exact: true }).click();
  await expect(page.locator(".media-editor-item")).toHaveCount(2);
  await readyImages(".media-editor img");
  await page.locator("dialog[open] .modal-footer").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "docs/screenshots/media-editor.png" });
  await checkOverflow("editor");
  await page.getByRole("button", { name: "取消", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await card("治愈系日系场景").evaluate((element) => {
    element.scrollIntoView({ block: "start" });
    window.scrollBy(0, -55);
  });
  await readyImages(".media-preview img");
  await page.screenshot({ path: "docs/screenshots/media-mobile.png" });
  await checkOverflow("mobile");
  console.log(JSON.stringify({ errors, overflow: overflows, screenshots: 4 }, null, 2));
  if (errors.length || Object.values(overflows).some(Boolean)) process.exitCode = 1;
  await context.close();
} finally {
  await browser.close();
}
