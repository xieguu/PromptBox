import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { Backup, Prompt } from "../src/types";

const errors = new WeakMap<Page, string[]>();
const modal = (page: Page) => page.getByRole("dialog");
const card = (page: Page, title: string) =>
  page.getByRole("article", { name: title, exact: true });
type Upload = { name: string; mimeType: string; buffer: Buffer };

test.beforeEach(async ({ page }) => {
  const messages: string[] = [];
  errors.set(page, messages);
  page.on("pageerror", (error) => messages.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") messages.push(message.text());
  });
  await page.goto("/");
  await expect(page.getByRole("article")).toHaveCount(9);
});

test.afterEach(async ({ page }) => {
  expect(errors.get(page), "效果展示不应产生控制台错误").toEqual([]);
});

async function imageFile(page: Page, name = "生成效果.png"): Promise<Upload> {
  const data = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 240;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#e8ddff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#8963bf";
    context.beginPath();
    context.arc(160, 120, 70, 0, Math.PI * 2);
    context.fill();
    return canvas.toDataURL("image/png").split(",")[1];
  });
  return { name, mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

async function videoFile(): Promise<Upload> {
  // A real VP8 WebM fixture avoids headless canvas capture producing an empty stream.
  return {
    name: "生成视频.webm", mimeType: "video/webm",
    buffer: await readFile(new URL("./fixtures/result-sample.webm", import.meta.url)),
  };
}

async function openEditor(page: Page, title: string, content: string) {
  await page.getByRole("button", { name: "新建提示词", exact: true }).click();
  await modal(page).getByRole("textbox", { name: /^标题/ }).fill(title);
  await modal(page).getByRole("textbox", { name: /^提示词正文/ }).fill(content);
}

async function saveEditor(page: Page) {
  await modal(page).getByRole("button", { name: "保存提示词", exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
}

async function createWithMedia(page: Page, title: string, files: Upload[], content = "(光影:1.25) {{主体}} --ar 4:3\n保留中文、参数与换行。") {
  await openEditor(page, title, content);
  await modal(page).getByLabel("添加效果图片或视频").setInputFiles(files);
  for (const file of files)
    await expect(modal(page).getByRole("button", { name: `移除 ${file.name}`, exact: true })).toBeVisible();
  await saveEditor(page);
  await expect(card(page, title)).toBeVisible();
}

async function expectDecodedImage(target: Locator) {
  await expect(target).toBeVisible();
  await expect.poll(() => target.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
}

async function exportBackup(page: Page): Promise<Backup> {
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出提示词", exact: true }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toMatch(/^PromptBox-备份-.*\.json$/);
  return JSON.parse(await readFile((await download.path())!, "utf8"));
}

async function deletePrompt(page: Page, title: string) {
  await card(page, title).getByRole("button", { name: "删除提示词", exact: true }).click();
  await modal(page).getByRole("button", { name: "确认删除", exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
  await expect(card(page, title)).toHaveCount(0);
}

test("图片与提示词原文刷新后保留，详情下载及 JSON 备份包含原始文件", async ({ page }) => {
  const image = await imageFile(page);
  const raw = "  原文不变\n(画质:1.25), {{主体}}；--ar 4:3\n末尾空格  ";
  await createWithMedia(page, "图片效果持久化", [image], raw);
  await expectDecodedImage(card(page, "图片效果持久化").getByRole("button", { name: "查看生成效果" }).locator("img"));
  await page.reload();
  await card(page, "图片效果持久化").getByRole("button", { name: "查看生成效果" }).click();
  expect(await modal(page).locator(".detail-content").textContent()).toBe(raw);
  await expectDecodedImage(modal(page).locator(".media-stage img"));
  const downloaded = page.waitForEvent("download");
  await modal(page).getByRole("link", { name: `下载 ${image.name}`, exact: true }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe(image.name);
  expect(await readFile((await download.path())!)).toEqual(image.buffer);
  await modal(page).getByRole("button", { name: "关闭窗口" }).click();
  const backup = await exportBackup(page);
  const prompt = backup.prompts.find((item) => item.title === "图片效果持久化")!;
  expect(backup.version).toBe(2);
  expect(prompt.media).toHaveLength(1);
  const attachment = backup.media!.find((item) => item.promptId === prompt.id)!;
  expect(attachment.id).toBe(prompt.media![0].id);
  expect(attachment.name).toBe(image.name);
  expect(Buffer.from(attachment.data, "base64")).toEqual(image.buffer);
});

test("同一提示词切换图片和真实视频，视频可播放且刷新后可恢复", async ({ page }) => {
  const image = await imageFile(page);
  const video = await videoFile();
  await createWithMedia(page, "图片视频对照", [image, video]);
  await page.reload();
  await card(page, "图片视频对照").getByRole("button", { name: "查看生成效果" }).click();
  await expectDecodedImage(modal(page).locator(".media-stage img"));
  await modal(page).getByRole("button", { name: `查看 ${video.name}`, exact: true }).click();
  const player = modal(page).locator(".media-stage video");
  await expect(player).toHaveAttribute("controls", "");
  await expect.poll(() => player.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThanOrEqual(2);
  await player.evaluate(async (element: HTMLVideoElement) => { element.muted = true; await element.play(); });
  await expect.poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);
  await modal(page).getByRole("button", { name: `查看 ${image.name}`, exact: true }).click();
  await expect(player).toHaveCount(0);
  await expectDecodedImage(modal(page).locator(".media-stage img"));
});

test("移除附件可取消，保存后生效且独立副本不受原记录删除影响", async ({ page }) => {
  const image = await imageFile(page);
  await createWithMedia(page, "附件副本", [image]);
  await card(page, "附件副本").getByRole("button", { name: "编辑", exact: true }).click();
  await modal(page).getByRole("button", { name: `移除 ${image.name}`, exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await modal(page).getByRole("button", { name: "取消", exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
  await page.reload();
  await expectDecodedImage(card(page, "附件副本").getByRole("button", { name: "查看生成效果" }).locator("img"));
  await card(page, "附件副本").getByRole("button", { name: "复制一份", exact: true }).click();
  await expectDecodedImage(card(page, "附件副本（副本）").getByRole("button", { name: "查看生成效果" }).locator("img"));
  const beforeDelete = await exportBackup(page);
  const original = beforeDelete.prompts.find((item) => item.title === "附件副本")!;
  const copy = beforeDelete.prompts.find((item) => item.title === "附件副本（副本）")!;
  expect(original.media![0].id).not.toBe(copy.media![0].id);
  await deletePrompt(page, "附件副本");
  await page.reload();
  await expectDecodedImage(card(page, "附件副本（副本）").getByRole("button", { name: "查看生成效果" }).locator("img"));
  const afterDelete = await exportBackup(page);
  expect(afterDelete.media!.map((item) => item.promptId)).toEqual([copy.id]);
  await card(page, "附件副本（副本）").getByRole("button", { name: "编辑", exact: true }).click();
  await modal(page).getByRole("button", { name: `移除 ${image.name}`, exact: true }).click();
  await saveEditor(page);
  await page.reload();
  await expect(card(page, "附件副本（副本）").getByRole("button", { name: "查看生成效果" })).toHaveCount(0);
  expect((await exportBackup(page)).media).toEqual([]);
});

test("带附件的备份可恢复并显式保留两份，附件不会共享可删除的记录", async ({ page }) => {
  const image = await imageFile(page);
  await createWithMedia(page, "附件备份恢复", [image]);
  const full = await exportBackup(page);
  const prompt = full.prompts.find((item) => item.title === "附件备份恢复")!;
  const backup = { ...full, prompts: [prompt], media: full.media!.filter((item) => item.promptId === prompt.id) };
  await deletePrompt(page, prompt.title);
  const importFile = async () => {
    await page.getByLabel("导入 JSON 文件").setInputFiles({
      name: "含图片的备份.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)),
    });
    await expect(modal(page).getByRole("heading", { name: "导入提示词" })).toBeVisible();
  };
  await importFile();
  await modal(page).getByRole("button", { name: "确认导入", exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
  await expectDecodedImage(card(page, prompt.title).getByRole("button", { name: "查看生成效果" }).locator("img"));
  await importFile();
  await modal(page).getByRole("radio", { name: /保留两份/ }).check();
  await modal(page).getByRole("button", { name: "确认导入", exact: true }).click();
  await expect(modal(page)).toHaveCount(0);
  await expect(card(page, `${prompt.title}（导入副本）`)).toBeVisible();
  const result = await exportBackup(page);
  const pair = result.prompts.filter((item: Prompt) => item.content === prompt.content);
  expect(pair).toHaveLength(2);
  expect(new Set(pair.map((item) => item.media![0].id)).size).toBe(2);
  expect(result.media).toHaveLength(2);
  for (const attachment of result.media!) expect(Buffer.from(attachment.data, "base64")).toEqual(image.buffer);
  await deletePrompt(page, prompt.title);
  await page.reload();
  await expectDecodedImage(card(page, `${prompt.title}（导入副本）`).getByRole("button", { name: "查看生成效果" }).locator("img"));
});

test("拒绝不支持格式与超量附件，手机编辑及详情没有横向溢出", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const image = await imageFile(page, "很长的中文效果文件名-用于验证手机屏幕自动截断与排版.png");
  await openEditor(page, "手机效果展示", "移动端也能对照生成效果。".repeat(20));
  const input = modal(page).getByLabel("添加效果图片或视频");
  await input.setInputFiles({ name: "错误文件.txt", mimeType: "text/plain", buffer: Buffer.from("不是图片或视频") });
  await expect(modal(page).getByRole("alert")).toBeVisible();
  await expect(modal(page).getByRole("button", { name: /^移除 / })).toHaveCount(0);
  await input.setInputFiles(Array.from({ length: 9 }, (_, index) => ({ ...image, name: `图片-${index}.png` })));
  await expect(modal(page).getByRole("alert")).toContainText("8");
  await expect(modal(page).getByRole("button", { name: /^移除 / })).toHaveCount(0);
  await input.setInputFiles(image);
  await expect(modal(page).getByRole("button", { name: `移除 ${image.name}`, exact: true })).toBeVisible();
  const noOverflow = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(await modal(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  };
  await noOverflow();
  await saveEditor(page);
  await card(page, "手机效果展示").getByRole("button", { name: "查看生成效果" }).click();
  await expectDecodedImage(modal(page).locator(".media-stage img"));
  await noOverflow();
});
