import { test, expect, type Page, type Route } from "@playwright/test";
import { readFile } from "node:fs/promises";

const provider = "https://models.example.test";
const dummyKey = "plugin-test-key-not-a-real-secret";
const messages = new WeakMap<Page, string[]>();
const expectedHttpErrors = new WeakMap<Page, Set<number>>();
const plugin = (page: Page) =>
  page.getByRole("dialog", { name: "AI 处理 插件", exact: true });
const field = (page: Page, name: string) =>
  plugin(page).locator(`[data-field="${name}"]`);
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "POST, OPTIONS",
};
const completion = (content: string) => ({
  choices: [{ finish_reason: "stop", message: { role: "assistant", content } }],
});

test.beforeEach(async ({ page }) => {
  messages.set(page, []);
  expectedHttpErrors.set(page, new Set());
  page.on("pageerror", (error) => messages.get(page)!.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // The host antivirus injects this script into local HTML. Tests block all
    // external resources; its resulting load error is unrelated to the app.
    const blockedHostInjection =
      new URL(message.location().url || "http://invalid").hostname ===
        "me.kis.v2.scr.kaspersky-labs.com" &&
      message.text().includes("ERR_BLOCKED_BY_CLIENT");
    if (blockedHostInjection) return;
    const expected =
      message.location().url.startsWith(provider) &&
      [...expectedHttpErrors.get(page)!].some((status) =>
        message.text().includes(`status of ${status}`),
      );
    if (!expected) messages.get(page)!.push(message.text());
  });
  // No test may accidentally contact a real external API.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === "http://127.0.0.1:5173"
      ? route.continue()
      : route.abort("blockedbyclient");
  });
  await page.goto("/");
  await expect(page.getByRole("article")).toHaveCount(9);
  await expect(
    page.getByRole("button", { name: "AI 处理", exact: true }),
  ).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect(messages.get(page), "插件不应出现未处理异常或意外控制台错误").toEqual(
    [],
  );
});

async function openPlugin(page: Page) {
  await page.getByRole("button", { name: "AI 处理", exact: true }).click();
  await expect(plugin(page)).toBeVisible();
  await expect(
    plugin(page).locator('[data-action="probe"], [data-action="models"]'),
  ).toHaveCount(0);
}

async function configure(
  page: Page,
  url = `${provider}/tenant/v1/`,
  key = dummyKey,
) {
  if (!(await field(page, "url").isVisible()))
    await plugin(page).locator("summary").click();
  await field(page, "url").fill(url);
  await field(page, "model").fill("my-provider/custom-model-2026");
  await field(page, "key").fill(key);
}

async function reply(route: Route, content: string) {
  if (route.request().method() === "OPTIONS")
    return route.fulfill({ status: 204, headers: cors });
  return route.fulfill({
    status: 200,
    headers: cors,
    contentType: "application/json",
    body: JSON.stringify(completion(content)),
  });
}

test("插件使用自定义地址模型密钥，仅发送选定原文，结果可编辑复制并保存为新记录", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const calls: {
    url: string;
    body: {
      model: string;
      messages: { role: string; content: string }[];
      stream: boolean;
    };
    authorization?: string;
  }[] = [];
  const response = "  (portrait:1.25) {{subject}} --ar 16:9\n第三方处理结果  ";
  await page.route(`${provider}/**`, async (route) => {
    if (route.request().method() !== "OPTIONS")
      calls.push({
        url: route.request().url(),
        body: route.request().postDataJSON(),
        authorization: route.request().headers().authorization,
      });
    await reply(route, response);
  });
  const originalTitle = (await page
    .getByRole("article")
    .first()
    .getAttribute("aria-label"))!;
  await openPlugin(page);
  await configure(page);
  await plugin(page)
    .getByRole("button", { name: "保存配置", exact: true })
    .click();
  await expect(plugin(page).getByRole("status")).toContainText("配置已保存");
  expect(calls).toHaveLength(0);
  const source = "只处理本段 ONLY-THIS-SOURCE\n(soft light:1.2) {{variable}}";
  const instruction = "翻译并润色，保留权重和变量。";
  await field(page, "source").fill(source);
  await field(page, "instruction").fill(instruction);
  await plugin(page)
    .getByRole("button", { name: "开始处理", exact: true })
    .click();
  await expect(field(page, "result")).toHaveValue(response);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe(`${provider}/tenant/v1/chat/completions`);
  expect(calls[0].authorization).toBe(`Bearer ${dummyKey}`);
  expect(calls[0].body).toMatchObject({
    model: "my-provider/custom-model-2026",
    stream: false,
  });
  const sent = JSON.stringify(calls[0].body.messages);
  expect(sent).toContain("ONLY-THIS-SOURCE");
  expect(sent).toContain(instruction);
  expect(sent).not.toContain(originalTitle);
  await expect(field(page, "source")).toHaveValue(source);
  const edited = response + "\n人工微调。";
  await field(page, "result").fill(edited);
  await plugin(page)
    .getByRole("button", { name: "复制结果", exact: true })
    .click();
  expect(
    (await page.evaluate(() => navigator.clipboard.readText())).replace(
      /\r\n/g,
      "\n",
    ),
  ).toBe(edited);
  await plugin(page)
    .getByRole("button", { name: "保存到提示词库", exact: true })
    .click();
  const editor = page.getByRole("dialog", { name: "新建提示词", exact: true });
  await expect(
    editor.getByRole("textbox", { name: /^提示词正文/ }),
  ).toHaveValue(edited);
  await editor
    .getByRole("textbox", { name: /^标题/ })
    .fill("AI 插件保存的新记录");
  await editor.getByRole("button", { name: "保存提示词", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(10);
  await expect(
    page.getByRole("article", { name: originalTitle, exact: true }),
  ).toBeVisible();
  await page.reload();
  await page
    .getByRole("article", { name: "AI 插件保存的新记录", exact: true })
    .getByRole("button", { name: "查看", exact: true })
    .click();
  expect(
    await page.getByRole("dialog").locator(".detail-content").textContent(),
  ).toBe(edited);
});

test("默认仅记住接口和模型，页面内密钥保留而刷新后不保留", async ({ page }) => {
  await openPlugin(page);
  await configure(page, `${provider}/custom/chat/completions`);
  await expect(field(page, "remember")).not.toBeChecked();
  await plugin(page)
    .getByRole("button", { name: "保存配置", exact: true })
    .click();
  await expect(plugin(page).getByRole("status")).toContainText("配置已保存");
  await plugin(page)
    .getByRole("button", { name: "关闭 AI 插件", exact: true })
    .click();
  await openPlugin(page);
  await expect(field(page, "key")).toHaveValue(dummyKey);
  await page.reload();
  await openPlugin(page);
  await plugin(page).locator("summary").click();
  await expect(field(page, "url")).toHaveValue(
    `${provider}/custom/chat/completions`,
  );
  await expect(field(page, "model")).toHaveValue(
    "my-provider/custom-model-2026",
  );
  await expect(field(page, "key")).toHaveValue("");
});

test("密钥显式记住后可取消，配置不进入提示词 JSON 备份", async ({ page }) => {
  await openPlugin(page);
  await configure(page);
  await field(page, "remember").check();
  await plugin(page)
    .getByRole("button", { name: "保存配置", exact: true })
    .click();
  await expect(plugin(page).getByRole("status")).toContainText("配置已保存");
  await page.reload();
  await openPlugin(page);
  await plugin(page).locator("summary").click();
  await expect(field(page, "key")).toHaveValue(dummyKey);
  await expect(field(page, "remember")).toBeChecked();
  await plugin(page)
    .getByRole("button", { name: "关闭 AI 插件", exact: true })
    .click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出提示词", exact: true }).click();
  const download = await downloadPromise;
  const backupText = await readFile((await download.path())!, "utf8");
  expect(backupText).not.toContain(dummyKey);
  expect(backupText).not.toContain(provider);
  expect(JSON.parse(backupText).prompts).toHaveLength(9);
  await openPlugin(page);
  await field(page, "remember").uncheck();
  await plugin(page)
    .getByRole("button", { name: "保存配置", exact: true })
    .click();
  await expect(plugin(page).getByRole("status")).toContainText("配置已保存");
  await page.reload();
  await openPlugin(page);
  await plugin(page).locator("summary").click();
  await expect(field(page, "key")).toHaveValue("");
  await expect(field(page, "remember")).not.toBeChecked();
});

test("完整接口地址不被改写，HTTP 错误和无效响应保留现有结果且不重试", async ({
  page,
}) => {
  let mode: "success" | "401" | "429" | "invalid" = "success";
  let calls = 0;
  expectedHttpErrors.get(page)!.add(401);
  expectedHttpErrors.get(page)!.add(429);
  await page.route(`${provider}/**`, async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: cors });
    calls++;
    expect(route.request().url()).toBe(`${provider}/my/full/chat/completions`);
    if (mode === "success")
      return reply(route, "第一次成功结果，后续失败不能覆盖。");
    const status = mode === "invalid" ? 200 : Number(mode);
    return route.fulfill({
      status,
      headers: cors,
      contentType: "application/json",
      body:
        mode === "invalid"
          ? JSON.stringify({ choices: [] })
          : JSON.stringify({ error: { message: `remote error ${dummyKey}` } }),
    });
  });
  await openPlugin(page);
  await configure(page, `${provider}/my/full/chat/completions`);
  await field(page, "source").fill("需要处理的原文");
  await plugin(page)
    .getByRole("button", { name: "开始处理", exact: true })
    .click();
  await expect(field(page, "result")).toHaveValue(
    "第一次成功结果，后续失败不能覆盖。",
  );
  for (const next of ["401", "429", "invalid"] as const) {
    mode = next;
    page.once("dialog", (dialog) => dialog.accept());
    await plugin(page)
      .getByRole("button", { name: "开始处理", exact: true })
      .click();
    await expect(plugin(page).getByRole("alert")).toBeVisible();
    await expect(plugin(page).getByRole("alert")).not.toContainText(dummyKey);
    await expect(
      plugin(page).getByRole("button", { name: "开始处理", exact: true }),
    ).toBeEnabled();
    await expect(field(page, "result")).toHaveValue(
      "第一次成功结果，后续失败不能覆盖。",
    );
    await expect(field(page, "source")).toHaveValue("需要处理的原文");
  }
  expect(calls).toBe(4);
});

test("停止或关闭会取消请求，迟到响应不会覆盖草稿", async ({ page }) => {
  const pending: { release: () => void; done: Promise<void> }[] = [];
  await page.route(`${provider}/**`, async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: cors });
    let release!: () => void;
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    pending.push({ release, done });
    await gate;
    // The browser has already aborted this request; fulfillment may be rejected.
    await reply(route, "不应显示的迟到回复").catch(() => undefined);
    finish();
  });
  await openPlugin(page);
  await configure(page);
  await field(page, "source").fill("取消后仍应保留的草稿");
  await plugin(page)
    .getByRole("button", { name: "开始处理", exact: true })
    .click();
  await expect.poll(() => pending.length).toBe(1);
  await plugin(page).getByRole("button", { name: "停止", exact: true }).click();
  await expect(plugin(page).getByRole("status")).toContainText("已停止");
  pending[0].release();
  await pending[0].done;
  await expect(field(page, "result")).toHaveValue("");
  await expect(field(page, "source")).toHaveValue("取消后仍应保留的草稿");
  await plugin(page)
    .getByRole("button", { name: "开始处理", exact: true })
    .click();
  await expect.poll(() => pending.length).toBe(2);
  await plugin(page)
    .getByRole("button", { name: "关闭 AI 插件", exact: true })
    .click();
  await expect(plugin(page)).not.toBeVisible();
  pending[1].release();
  await pending[1].done;
  await openPlugin(page);
  await expect(field(page, "result")).toHaveValue("");
  await expect(field(page, "source")).toHaveValue("取消后仍应保留的草稿");
  await expect(
    plugin(page).getByRole("button", { name: "开始处理", exact: true }),
  ).toBeEnabled();
});

test("卸载插件后原有提示词管理仍可使用", async ({ page }) => {
  await openPlugin(page);
  await page.evaluate(() => {
    (
      window as unknown as { PromptBoxAIPlugin: { uninstall: () => void } }
    ).PromptBoxAIPlugin.uninstall();
  });
  await expect(
    page.getByRole("button", { name: "AI 处理", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("dialog.pbai:not(.pbtools)")).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(9);
  await page.getByLabel("搜索提示词", { exact: true }).fill("电影感人像摄影");
  await expect(page.getByRole("article")).toHaveCount(1);
  await page.getByRole("button", { name: "新建提示词", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "新建提示词", exact: true });
  await editor.getByRole("textbox", { name: /^标题/ }).fill("卸载后正常新建");
  await editor
    .getByRole("textbox", { name: /^提示词正文/ })
    .fill("主程序未依赖插件实现");
  await editor.getByRole("button", { name: "保存提示词", exact: true }).click();
  await page.getByLabel("搜索提示词", { exact: true }).fill("卸载后正常新建");
  await expect(
    page.getByRole("article", { name: "卸载后正常新建", exact: true }),
  ).toBeVisible();
});

test("插件在窄屏中无横向溢出，关闭后可继续使用主界面", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openPlugin(page);
  const box = await plugin(page).boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(
    await plugin(page).evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await plugin(page)
    .getByRole("button", { name: "关闭 AI 插件", exact: true })
    .click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(
    page.getByRole("button", { name: "新建提示词", exact: true }),
  ).toBeVisible();
});
