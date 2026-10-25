import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";

const errors = new WeakMap<Page, string[]>();
const card = (page: Page, title: string) =>
  page.getByRole("article", { name: title, exact: true });
const modal = (page: Page) => page.getByRole("dialog");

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
  expect(errors.get(page), "页面不应出现控制台错误或未捕获异常").toEqual([]);
});

async function createPrompt(
  page: Page,
  title: string,
  content: string,
  category = "编程开发",
  tags = "测试，Unicode",
  notes = "",
) {
  await page.getByRole("button", { name: "新建提示词", exact: true }).click();
  await modal(page).getByRole("textbox", { name: /^标题/ }).fill(title);
  await modal(page)
    .getByRole("textbox", { name: /^提示词正文/ })
    .fill(content);
  await modal(page)
    .getByLabel("分类", { exact: true })
    .selectOption({ label: category });
  await modal(page).getByRole("textbox", { name: /^标签/ }).fill(tags);
  await modal(page).getByRole("textbox", { name: /^备注/ }).fill(notes);
  await modal(page).getByRole("button", { name: "保存提示词" }).click();
  await expect(modal(page)).toHaveCount(0);
  await expect(card(page, title)).toBeVisible();
}

async function editContent(page: Page, title: string, content: string) {
  await card(page, title)
    .getByRole("button", { name: "编辑", exact: true })
    .click();
  await modal(page)
    .getByRole("textbox", { name: /^提示词正文/ })
    .fill(content);
  await modal(page).getByRole("button", { name: "保存提示词" }).click();
  await expect(modal(page)).toHaveCount(0);
}

async function exportBackup(page: Page) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出提示词", exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^PromptBox-备份-.*\.json$/);
  const filePath = await download.path();
  expect(filePath).toBeTruthy();
  return JSON.parse(await readFile(filePath!, "utf8"));
}

async function importFile(page: Page, backup: unknown) {
  await page
    .getByLabel("导入 JSON 文件")
    .setInputFiles({
      name: "promptbox-test.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup)),
    });
  await expect(
    page.getByRole("dialog", { name: "导入提示词", exact: true }),
  ).toBeVisible();
}

async function confirmDelete(page: Page, target: Locator) {
  await target.getByRole("button", { name: "删除提示词", exact: true }).click();
  await modal(page)
    .getByRole("button", { name: "确认删除", exact: true })
    .click();
  await expect(modal(page)).toHaveCount(0);
}

test("首次启动显示示例、三列布局和空结果状态", async ({ page }) => {
  await expect(
    page.getByRole("heading", { name: "PromptBox", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /全部提示词/ })).toContainText(
    "9",
  );
  const cards = page.getByRole("article");
  const boxes = await Promise.all(
    [0, 1, 2, 3].map((i) => cards.nth(i).boundingBox()),
  );
  expect(boxes.every(Boolean)).toBeTruthy();
  expect(boxes[0]!.y).toBe(boxes[1]!.y);
  expect(boxes[1]!.y).toBe(boxes[2]!.y);
  expect(boxes[3]!.y).toBeGreaterThan(boxes[0]!.y);
  await page.getByLabel("搜索提示词").fill("完全不存在的搜索结果-XYZ");
  await expect(
    page.getByRole("heading", { name: "没有找到匹配的提示词" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "清除筛选" }).click();
  await expect(cards).toHaveCount(9);
  await page.getByRole("tab", { name: /最近使用/ }).click();
  await expect(
    page.getByRole("heading", { name: "还没有使用记录" }),
  ).toBeVisible();
});

test("长篇原文、权重语法、中文与备注新建编辑后刷新完整保留", async ({
  page,
}) => {
  const raw =
    "  首行保留空格\n\n中文：你好，世界；英文 (portrait:1.25) [soft light] <lora:film:0.8> {{subject}} --ar 16:9\n" +
    "原文 <> & \" ' 😀，。！？[参数] {variable}\n".repeat(140) +
    "\n末尾保留  ";
  await createPrompt(
    page,
    "长篇 Unicode 持久化",
    raw,
    "图像生成",
    "特殊符号，长篇",
    "备注也保留\n两行内容",
  );
  await page.reload();
  await card(page, "长篇 Unicode 持久化")
    .getByRole("button", { name: "查看", exact: true })
    .click();
  expect(await modal(page).locator(".detail-content").textContent()).toBe(raw);
  await expect(modal(page).locator(".detail-notes")).toContainText(
    "备注也保留",
  );
  await modal(page).getByRole("button", { name: "编辑", exact: true }).click();
  await expect(
    modal(page).getByRole("textbox", { name: /^提示词正文/ }),
  ).toHaveValue(raw);
  const changed = raw + "\n编辑后的原文 (new:1.1)";
  await modal(page)
    .getByRole("textbox", { name: /^提示词正文/ })
    .fill(changed);
  await modal(page)
    .getByRole("textbox", { name: /^标题/ })
    .fill("长篇 Unicode 已编辑");
  await modal(page).getByRole("button", { name: "保存提示词" }).click();
  await expect(card(page, "长篇 Unicode 已编辑")).toBeVisible();
  await page.reload();
  await card(page, "长篇 Unicode 已编辑")
    .getByRole("button", { name: "查看", exact: true })
    .click();
  expect(await modal(page).locator(".detail-content").textContent()).toBe(
    changed,
  );
});

test("按标题正文分类标签实时搜索，分类切换与收藏归档可恢复", async ({
  page,
}) => {
  await createPrompt(
    page,
    "专属收藏测试",
    "唯一正文内容 ALPHA-ONLY",
    "写作与文案",
    "标签关键词",
  );
  for (const query of ["专属收藏测试", "ALPHA-ONLY", "标签关键词"]) {
    await page.getByLabel("搜索提示词").fill(query);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(card(page, "专属收藏测试")).toBeVisible();
  }
  await page.getByLabel("搜索提示词").fill("写作与文案");
  await expect(card(page, "专属收藏测试")).toBeVisible();
  await page.getByRole("button", { name: "清空搜索" }).click();
  await page.getByRole("button", { name: "图像生成", exact: true }).click();
  await expect(card(page, "专属收藏测试")).toHaveCount(0);
  await page.getByRole("button", { name: "写作与文案", exact: true }).click();
  await card(page, "专属收藏测试")
    .getByRole("button", { name: "收藏提示词", exact: true })
    .click();
  await expect(
    card(page, "专属收藏测试").getByRole("button", {
      name: "取消收藏",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("tab", { name: /^收藏/ }).click();
  await expect(card(page, "专属收藏测试")).toBeVisible();
  await card(page, "专属收藏测试")
    .getByRole("button", { name: "归档", exact: true })
    .click();
  await expect(card(page, "专属收藏测试")).toHaveCount(0);
  await page.getByRole("tab", { name: /已归档/ }).click();
  await expect(card(page, "专属收藏测试")).toBeVisible();
  await page.reload();
  await page.getByRole("tab", { name: /已归档/ }).click();
  await card(page, "专属收藏测试")
    .getByRole("button", { name: "取消归档", exact: true })
    .click();
  await page.getByRole("tab", { name: /^收藏/ }).click();
  await card(page, "专属收藏测试")
    .getByRole("button", { name: "取消收藏", exact: true })
    .click();
  await expect(card(page, "专属收藏测试")).toHaveCount(0);
});

test("复制写入真实剪贴板并持久化使用次数和最近使用", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const raw = "完整复制\n(portrait:1.25) {{subject}} <lora:film:0.8> --ar 16:9";
  await createPrompt(page, "剪贴板测试", raw);
  await card(page, "剪贴板测试")
    .getByRole("button", { name: "复制", exact: true })
    .click();
  await expect(card(page, "剪贴板测试")).toContainText("已使用 1 次");
  // Windows converts LF to its native CRLF clipboard representation.
  const clipboard = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboard.replace(/\r\n/g, "\n")).toBe(raw);
  await card(page, "剪贴板测试")
    .getByRole("button", { name: "查看", exact: true })
    .click();
  await modal(page).getByRole("button", { name: "复制完整提示词" }).click();
  await expect(modal(page)).toContainText("已使用 2 次");
  await modal(page).getByRole("button", { name: "关闭窗口" }).click();
  await page.reload();
  await page.getByRole("tab", { name: /最近使用/ }).click();
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(card(page, "剪贴板测试")).toContainText("已使用 2 次");
});

test("复制一份生成独立记录，删除取消与确认均有效", async ({ page }) => {
  await createPrompt(page, "副本来源", "原始正文，不可随副本变化");
  await card(page, "副本来源")
    .getByRole("button", { name: "复制一份", exact: true })
    .click();
  await expect(card(page, "副本来源（副本）")).toBeVisible();
  await editContent(page, "副本来源（副本）", "只修改副本");
  await expect(card(page, "副本来源")).toContainText(
    "原始正文，不可随副本变化",
  );
  await card(page, "副本来源（副本）")
    .getByRole("button", { name: "删除提示词", exact: true })
    .click();
  await modal(page).getByRole("button", { name: "取消", exact: true }).click();
  await expect(card(page, "副本来源（副本）")).toBeVisible();
  await confirmDelete(page, card(page, "副本来源（副本）"));
  await expect(card(page, "副本来源（副本）")).toHaveCount(0);
  await page.reload();
  await expect(card(page, "副本来源（副本）")).toHaveCount(0);
  await expect(card(page, "副本来源")).toBeVisible();
});

test("分类新增重命名与删除迁移保存正文和归档状态", async ({ page }) => {
  await page.getByRole("button", { name: "管理分类", exact: true }).click();
  await modal(page)
    .getByLabel("新分类名称", { exact: true })
    .fill("自定义研究");
  await modal(page).getByRole("button", { name: "新增", exact: true }).click();
  await expect(
    modal(page).getByText("自定义研究", { exact: true }),
  ).toBeVisible();
  await modal(page).getByRole("button", { name: "完成", exact: true }).click();
  await createPrompt(page, "迁移中的提示词", "这段正文应当保留", "自定义研究");
  await card(page, "迁移中的提示词")
    .getByRole("button", { name: "归档", exact: true })
    .click();
  await page.getByRole("button", { name: "管理分类", exact: true }).click();
  await modal(page)
    .getByRole("button", { name: "重命名自定义研究", exact: true })
    .click();
  await modal(page).getByLabel("分类新名称", { exact: true }).fill("我的研究");
  await modal(page)
    .getByRole("button", { name: "保存分类名称", exact: true })
    .click();
  await expect(
    modal(page).getByText("我的研究", { exact: true }),
  ).toBeVisible();
  await modal(page)
    .getByRole("button", { name: "删除分类我的研究", exact: true })
    .click();
  await modal(page)
    .getByLabel("移入分类", { exact: true })
    .selectOption({ label: "其他" });
  await modal(page)
    .getByRole("button", { name: "迁移并删除分类", exact: true })
    .click();
  await expect(modal(page).getByText("我的研究", { exact: true })).toHaveCount(
    0,
  );
  await modal(page).getByRole("button", { name: "完成", exact: true }).click();
  await page.reload();
  await page.getByRole("tab", { name: /已归档/ }).click();
  await expect(card(page, "迁移中的提示词")).toContainText("其他");
  await expect(card(page, "迁移中的提示词")).toContainText("这段正文应当保留");
});

test("错误 JSON 或备份结构显示错误且不改变现有记录", async ({ page }) => {
  await page
    .getByLabel("导入 JSON 文件")
    .setInputFiles({
      name: "broken.json",
      mimeType: "application/json",
      buffer: Buffer.from("{bad-json"),
    });
  await expect(page.getByRole("alert")).toContainText("导入失败");
  await expect(page.getByRole("article")).toHaveCount(9);
  await page
    .getByLabel("导入 JSON 文件")
    .setInputFiles({
      name: "wrong.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ format: "other", prompts: [] })),
    });
  await expect(page.getByRole("alert")).toContainText("导入失败");
  await expect(page.getByRole("article")).toHaveCount(9);
  await page.reload();
  await expect(page.getByRole("article")).toHaveCount(9);
});

test("导出完整 JSON 后显式选择跳过、保留两份及确认覆盖", async ({ page }) => {
  const original = "备份原始文本\n(seed:1.23) {{variable}}";
  await createPrompt(
    page,
    "备份往返测试",
    original,
    "其他",
    "备份标签",
    "备份备注",
  );
  await card(page, "备份往返测试")
    .getByRole("button", { name: "收藏提示词" })
    .click();
  const backup = await exportBackup(page);
  expect(backup.format).toBe("promptbox");
  expect(backup.version).toBe(2);
  expect(backup.prompts).toHaveLength(10);
  expect(backup.categories).toHaveLength(5);
  const record = backup.prompts.find(
    (prompt: { title: string }) => prompt.title === "备份往返测试",
  );
  expect(record).toMatchObject({
    content: original,
    tags: ["备份标签"],
    notes: "备份备注",
    favorite: true,
    archived: false,
    useCount: 0,
  });
  const oneRecordBackup = { ...backup, prompts: [record] };
  await importFile(page, oneRecordBackup);
  await expect(modal(page)).toContainText("检测到 1 条重复记录");
  await expect(
    modal(page).getByRole("radio", { name: /跳过重复/ }),
  ).toBeChecked();
  await modal(page).getByRole("button", { name: "确认导入" }).click();
  await expect(page.getByRole("article")).toHaveCount(10);
  await expect(page.getByRole("status")).toContainText("跳过 1 条");
  await importFile(page, oneRecordBackup);
  await modal(page)
    .getByRole("radio", { name: /保留两份/ })
    .check();
  await modal(page).getByRole("button", { name: "确认导入" }).click();
  await expect(page.getByRole("article")).toHaveCount(11);
  const copyBackup = await exportBackup(page);
  const matches = copyBackup.prompts.filter(
    (prompt: { content: string }) => prompt.content === original,
  );
  expect(matches).toHaveLength(2);
  expect(matches[0].id).not.toBe(matches[1].id);
  await editContent(page, "备份往返测试", "本地后来修改的版本");
  await importFile(page, oneRecordBackup);
  await modal(page)
    .getByRole("radio", { name: /覆盖重复/ })
    .check();
  await expect(
    modal(page).getByRole("button", { name: "确认导入" }),
  ).toBeDisabled();
  await modal(page)
    .getByRole("checkbox", { name: /我确认使用备份版本覆盖/ })
    .check();
  await modal(page).getByRole("button", { name: "确认导入" }).click();
  await expect(card(page, "备份往返测试")).toContainText("备份原始文本");
  await page.reload();
  await expect(card(page, "备份往返测试")).toContainText("备份原始文本");
  await expect(page.getByRole("article")).toHaveCount(11);
});

test("整理器保留模型语法，允许手动改结果并保存", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: /提示词整理器/ }).click();
  const source =
    "## 电影人像\n\n写实   光影， ，柔和轮廓。\n\n(portrait:1.25) <lora:film:0.8> {{subject}} --ar 16:9";
  await modal(page)
    .getByPlaceholder("粘贴从其他地方复制的提示词…")
    .fill(source);
  await modal(page)
    .getByRole("button", { name: "整理文本", exact: true })
    .click();
  const output = modal(page).getByPlaceholder(
    "整理后的内容会出现在这里，也可以直接修改",
  );
  const organized = await output.inputValue();
  expect(organized).not.toContain("##");
  expect(organized).toContain("(portrait:1.25)");
  expect(organized).toContain("<lora:film:0.8>");
  expect(organized).toContain("{{subject}}");
  expect(organized).toContain("--ar 16:9");
  expect(organized).toContain("柔和轮廓。");
  const edited = organized + " 手工补充。";
  await output.fill(edited);
  await modal(page)
    .getByRole("button", { name: "复制结果", exact: true })
    .click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    edited,
  );
  await modal(page).getByRole("button", { name: "保存到提示词库" }).click();
  await expect(
    modal(page).getByRole("textbox", { name: /^提示词正文/ }),
  ).toHaveValue(edited);
  await modal(page)
    .getByRole("textbox", { name: /^标题/ })
    .fill("整理器保存结果");
  await modal(page).getByRole("button", { name: "保存提示词" }).click();
  await page.reload();
  await card(page, "整理器保存结果")
    .getByRole("button", { name: "查看", exact: true })
    .click();
  expect(await modal(page).locator(".detail-content").textContent()).toBe(
    edited,
  );
});

test("恢复缺失示例不丢失自定义提示词或已修改示例", async ({ page }) => {
  const firstTitle = (await page
    .getByRole("article")
    .first()
    .getAttribute("aria-label"))!;
  const secondTitle = (await page
    .getByRole("article")
    .nth(1)
    .getAttribute("aria-label"))!;
  await editContent(page, firstTitle, "用户修改的示例正文");
  await confirmDelete(page, card(page, secondTitle));
  await createPrompt(page, "保留我的内容", "恢复示例不得删除这条");
  await page.getByRole("button", { name: "备份与恢复", exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await modal(page)
    .getByRole("button", { name: "恢复示例", exact: true })
    .click();
  await expect(page.getByRole("status")).toContainText("已补充 1 条示例");
  await modal(page).getByRole("button", { name: "完成", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(10);
  await expect(card(page, "保留我的内容")).toBeVisible();
  await expect(card(page, firstTitle)).toContainText("用户修改的示例正文");
  await expect(card(page, secondTitle)).toBeVisible();
});

test("编辑放弃确认、Escape 关闭与窄屏无横向溢出", async ({ page }) => {
  await page.getByRole("button", { name: "新建提示词", exact: true }).click();
  await modal(page).getByRole("textbox", { name: /^标题/ }).fill("未保存内容");
  page.once("dialog", (dialog) => dialog.dismiss());
  await modal(page).getByRole("button", { name: "取消", exact: true }).click();
  await expect(modal(page)).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.keyboard.press("Escape");
  await expect(modal(page)).toHaveCount(0);
  await expect(card(page, "未保存内容")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const first = await page.getByRole("article").nth(0).boundingBox();
  const second = await page.getByRole("article").nth(1).boundingBox();
  expect(second!.y).toBeGreaterThan(first!.y);
  await page.getByRole("button", { name: "新建提示词", exact: true }).click();
  const dialogBox = await modal(page).boundingBox();
  expect(dialogBox!.x).toBeGreaterThanOrEqual(0);
  expect(dialogBox!.x + dialogBox!.width).toBeLessThanOrEqual(390);
});

test("剪贴板权限失败保留正文和整理器草稿，不增加使用次数", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: () =>
        Promise.reject(
          new DOMException("Permission denied", "NotAllowedError"),
        ),
    });
  });
  await page.reload();
  const target = page.getByRole("article").first();
  const title = (await target.getAttribute("aria-label"))!;
  await target.getByRole("button", { name: "复制", exact: true }).click();
  const manual = page.getByRole("dialog", {
    name: "手动复制提示词",
    exact: true,
  });
  await expect(manual.getByLabel("手动复制正文")).not.toHaveValue("");
  await manual.getByRole("button", { name: "完成", exact: true }).click();
  await expect(card(page, title)).toContainText("已使用 0 次");
  await page.getByRole("button", { name: /提示词整理器/ }).click();
  const organizer = page.getByRole("dialog", {
    name: "提示词整理器",
    exact: true,
  });
  await organizer
    .getByPlaceholder("粘贴从其他地方复制的提示词…")
    .fill("## 原始草稿\n\n保留我的文字");
  await organizer
    .getByRole("button", { name: "整理文本", exact: true })
    .click();
  const result = await organizer
    .getByPlaceholder("整理后的内容会出现在这里，也可以直接修改")
    .inputValue();
  await organizer
    .getByRole("button", { name: "复制结果", exact: true })
    .click();
  await expect(manual.getByLabel("手动复制正文")).toHaveValue(result);
  await manual.getByRole("button", { name: "完成", exact: true }).click();
  await expect(
    organizer.getByPlaceholder("粘贴从其他地方复制的提示词…"),
  ).toHaveValue("## 原始草稿\n\n保留我的文字");
  await expect(
    organizer.getByPlaceholder("整理后的内容会出现在这里，也可以直接修改"),
  ).toHaveValue(result);
});

test("多窗口自动更新并保留已保存的数据", async ({ page, context }) => {
  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByRole("article")).toHaveCount(9);
  await createPrompt(page, "跨窗口更新", "第二个窗口应该看到这段文字");
  await expect(card(second, "跨窗口更新")).toBeVisible();
  await card(second, "跨窗口更新")
    .getByRole("button", { name: "收藏提示词" })
    .click();
  await expect(
    card(page, "跨窗口更新").getByRole("button", { name: "取消收藏" }),
  ).toBeVisible();
  await second.close();
  await page.reload();
  await expect(
    card(page, "跨窗口更新").getByRole("button", { name: "取消收藏" }),
  ).toBeVisible();
});

test("多页记录搜索覆盖全库，超长标题不撑破布局", async ({ page }) => {
  const backup = await exportBackup(page);
  const longTitle = "超长标题边界测试".repeat(50);
  const incoming = Array.from({ length: 10 }, (_, i) => ({
    ...backup.prompts[0],
    id: `pagination-${i}`,
    title: i === 9 ? longTitle : `分页提示词 ${i}`,
    content: `跨页检索 PAGINATION-${i}`,
    exampleKey: undefined,
  }));
  await importFile(page, { ...backup, prompts: incoming });
  await modal(page).getByRole("button", { name: "确认导入" }).click();
  await expect(page.getByRole("article")).toHaveCount(12);
  await page.getByRole("button", { name: "下一页", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(7);
  await page.getByLabel("搜索提示词").fill("PAGINATION-9");
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(card(page, longTitle)).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
