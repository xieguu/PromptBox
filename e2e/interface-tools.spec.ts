import { test, expect, type Page, type Route } from "@playwright/test";

const provider = "https://models.example.test";
const dummyKey = "plugin-test-key-not-a-real-secret";
const storageKey = "promptbox.plugin.ai-assistant.v1";
const model = "my-provider/custom-model-2026";
const messages = new WeakMap<Page, string[]>();
const expectedHttpErrors = new WeakMap<Page, Set<number>>();
const tools = (page: Page) =>
  page.getByRole("dialog", { name: "接口工具 插件", exact: true });
const ai = (page: Page) => page.locator("dialog.pbai:not(.pbtools)");
const field = (page: Page, name: string) =>
  tools(page).locator(`[data-field="${name}"]`);
const aiField = (page: Page, name: string) =>
  ai(page).locator(`[data-field="${name}"]`);
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};

test.beforeEach(async ({ page }) => {
  messages.set(page, []);
  expectedHttpErrors.set(page, new Set());
  page.on("pageerror", (error) => messages.get(page)!.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // Ignore only the blocked antivirus script injected by this test host.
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
  // Provider requests must be fulfilled by each test; nothing external is live.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === "http://127.0.0.1:5173"
      ? route.continue()
      : route.abort("blockedbyclient");
  });
  await page.goto("/");
  await expect(page.getByRole("article")).toHaveCount(9);
  await expect(
    page.getByRole("button", { name: "接口工具", exact: true }),
  ).toBeVisible();
});

test.afterEach(async ({ page }) => {
  expect(messages.get(page), "插件不应出现未处理异常或意外控制台错误").toEqual(
    [],
  );
});

async function openTools(page: Page) {
  await page.getByRole("button", { name: "接口工具", exact: true }).click();
  await expect(tools(page)).toBeVisible();
}

async function openAI(page: Page) {
  await page.getByRole("button", { name: "AI 处理", exact: true }).click();
  await expect(ai(page)).toBeVisible();
  if (!(await aiField(page, "url").isVisible()))
    await ai(page).locator("summary").click();
  await expect(
    ai(page).locator('[data-action="models"], [data-action="probe"]'),
  ).toHaveCount(0);
}

async function configureTools(page: Page, url = `${provider}/tenant/v1/`) {
  await field(page, "url").fill(url);
  await field(page, "model").fill(model);
  await field(page, "key").fill(dummyKey);
}

async function savedConfig(page: Page) {
  return page.evaluate((key) => localStorage.getItem(key), storageKey);
}

async function protocolReply(route: Route, content = "OK") {
  if (route.request().method() === "OPTIONS")
    return route.fulfill({ status: 204, headers: cors });
  const path = new URL(route.request().url()).pathname;
  const body = path.endsWith("/responses")
    ? {
        status: "completed",
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: content }],
          },
        ],
      }
    : path.endsWith("/messages")
      ? { stop_reason: "end_turn", content: [{ type: "text", text: content }] }
      : {
          choices: [
            { finish_reason: "stop", message: { role: "assistant", content } },
          ],
        };
  return route.fulfill({
    status: 200,
    headers: cors,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

test("无需模型即可获取列表，选择不保存或探测，失败不泄露密钥，窄屏无溢出", async ({
  page,
}) => {
  const calls: { method: string; path: string; authorization?: string }[] = [];
  let fail = false;
  expectedHttpErrors.get(page)!.add(401);
  await page.route(`${provider}/**`, async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: cors });
    calls.push({
      method: route.request().method(),
      path: new URL(route.request().url()).pathname,
      authorization: route.request().headers().authorization,
    });
    return route.fulfill({
      status: fail ? 401 : 200,
      headers: cors,
      contentType: "application/json",
      body: JSON.stringify(
        fail
          ? { error: { message: `remote error ${dummyKey}` } }
          : { data: [{ id: model }, { id: "other-model" }] },
      ),
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openTools(page);
  await expect(
    tools(page).getByLabel("可用模型", { exact: true }),
  ).toBeHidden();
  await field(page, "url").fill(`${provider}/tenant/v1/chat/completions`);
  await field(page, "key").fill(dummyKey);
  await expect(field(page, "model")).toHaveValue("");
  await tools(page).locator('[data-action="models"]').click();
  const models = tools(page).getByLabel("可用模型", { exact: true });
  await expect(models).toBeVisible();
  await expect(models.locator("option").filter({ hasText: model })).toHaveCount(
    1,
  );
  await models.selectOption(model);
  await expect(field(page, "model")).toHaveValue(model);
  expect(calls).toEqual([
    {
      method: "GET",
      path: "/tenant/v1/models",
      authorization: `Bearer ${dummyKey}`,
    },
  ]);
  expect(await savedConfig(page)).toBeNull();
  await expect(aiField(page, "model")).toHaveValue("");
  await expect(tools(page).locator(".pbai-probe-row")).toHaveCount(0);
  const box = await tools(page).boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(
    await tools(page).evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  fail = true;
  await tools(page).locator('[data-action="models"]').click();
  await expect(tools(page).getByRole("alert")).toBeVisible();
  await expect(tools(page).getByRole("alert")).not.toContainText(dummyKey);
  await expect(field(page, "model")).toHaveValue(model);
  await expect(field(page, "protocol")).toHaveValue("chat-completions");
  expect(calls).toHaveLength(2);
  expect(await savedConfig(page)).toBeNull();
  await page.reload();
  await openTools(page);
  await expect(field(page, "url")).toHaveValue("");
  await expect(field(page, "key")).toHaveValue("");
});

test("三协议并行探测仅发送短文本，手动保留后同步 AI 且仅调用 Responses", async ({
  page,
}) => {
  const calls: {
    path: string;
    body: Record<string, unknown>;
    headers: Record<string, string>;
  }[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  expectedHttpErrors.get(page)!.add(401);
  await page.route(`${provider}/**`, async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers: cors });
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON();
    calls.push({ path, body, headers: route.request().headers() });
    await gate;
    if (path.endsWith("/chat/completions"))
      return route.fulfill({
        status: 401,
        headers: cors,
        contentType: "application/json",
        body: JSON.stringify({ error: { message: `rejected ${dummyKey}` } }),
      });
    if (path.endsWith("/messages"))
      return route.fulfill({
        status: 200,
        headers: cors,
        contentType: "application/json",
        body: '{"content":[]}',
      });
    return protocolReply(
      route,
      String(body.input).includes("DO-NOT-SEND-IN-PROBE")
        ? "实际处理结果"
        : "OK",
    );
  });
  await openAI(page);
  await aiField(page, "source").fill("DO-NOT-SEND-IN-PROBE 私人原文");
  await ai(page).locator(".pbai-close").click();
  await openTools(page);
  await configureTools(page, `${provider}/tenant/v1/chat/completions`);
  await tools(page).locator('[data-action="probe"]').click();
  await expect.poll(() => calls.length).toBe(3);
  release();
  await expect(tools(page).getByRole("status")).toContainText(
    "1 / 3 种协议通过",
  );
  expect(calls.map((call) => call.path).sort()).toEqual([
    "/tenant/v1/chat/completions",
    "/tenant/v1/messages",
    "/tenant/v1/responses",
  ]);
  for (const call of calls) {
    expect(JSON.stringify(call.body)).not.toContain("DO-NOT-SEND-IN-PROBE");
    expect(JSON.stringify(call.body)).toContain("连接测试");
    expect(call.body.model).toBe(model);
  }
  expect(
    calls.find((call) => call.path.endsWith("/messages"))!.headers["x-api-key"],
  ).toBe(dummyKey);
  expect(
    calls.find((call) => call.path.endsWith("/responses"))!.headers
      .authorization,
  ).toBe(`Bearer ${dummyKey}`);
  await expect(tools(page).locator(".pbai-probe-results")).not.toContainText(
    dummyKey,
  );
  await expect(field(page, "protocol")).toHaveValue("chat-completions");
  expect(await savedConfig(page)).toBeNull();
  await expect(
    tools(page).getByRole("button", {
      name: "保留 Chat Completions",
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    tools(page).getByRole("button", {
      name: "保留 Anthropic Messages",
      exact: true,
    }),
  ).toBeDisabled();
  await tools(page)
    .getByRole("button", { name: "保留 Responses", exact: true })
    .click();
  await expect(tools(page).getByRole("status")).toContainText(
    "已保存 Responses",
  );
  await expect(aiField(page, "protocol")).toHaveValue("responses");
  await expect(aiField(page, "url")).toHaveValue(
    `${provider}/tenant/v1/responses`,
  );
  await expect(aiField(page, "key")).toHaveValue(dummyKey);
  expect(await savedConfig(page)).not.toContain(dummyKey);
  await field(page, "protocol").selectOption("chat-completions");
  await tools(page).locator('[data-action="config"]').click();
  await expect(tools(page).getByRole("status")).toContainText("配置已保存");
  await expect(
    tools(page)
      .locator(".pbai-keep")
      .filter({ hasText: /^已保留$/ }),
  ).toHaveCount(0);
  await tools(page)
    .getByRole("button", { name: "保留 Responses", exact: true })
    .click();
  await expect(aiField(page, "protocol")).toHaveValue("responses");
  await tools(page).locator(".pbai-close").click();
  await openAI(page);
  await ai(page).locator('[data-action="run"]').click();
  await expect(aiField(page, "result")).toHaveValue("实际处理结果");
  await expect(aiField(page, "source")).toHaveValue(
    "DO-NOT-SEND-IN-PROBE 私人原文",
  );
  expect(calls).toHaveLength(4);
  expect(calls[3].path).toBe("/tenant/v1/responses");
  await page.reload();
  await openAI(page);
  await expect(aiField(page, "protocol")).toHaveValue("responses");
  await expect(aiField(page, "key")).toHaveValue("");
});

test("多协议成功不自动保存，手动保留 Anthropic 后使用对应鉴权和请求格式", async ({
  page,
}) => {
  const calls: {
    path: string;
    body: Record<string, unknown>;
    headers: Record<string, string>;
  }[] = [];
  await page.route(`${provider}/**`, async (route) => {
    if (route.request().method() !== "OPTIONS")
      calls.push({
        path: new URL(route.request().url()).pathname,
        body: route.request().postDataJSON(),
        headers: route.request().headers(),
      });
    return protocolReply(route);
  });
  await openTools(page);
  await configureTools(page);
  await tools(page).locator('[data-action="probe"]').click();
  await expect(tools(page).getByRole("status")).toContainText(
    "3 / 3 种协议通过",
  );
  await expect(field(page, "protocol")).toHaveValue("chat-completions");
  expect(await savedConfig(page)).toBeNull();
  await page.reload();
  await openTools(page);
  await expect(field(page, "url")).toHaveValue("");
  await configureTools(page);
  await tools(page).locator('[data-action="probe"]').click();
  await expect(tools(page).getByRole("status")).toContainText(
    "3 / 3 种协议通过",
  );
  await tools(page)
    .getByRole("button", { name: "保留 Anthropic Messages", exact: true })
    .click();
  await expect(tools(page).getByRole("status")).toContainText(
    "已保存 Anthropic Messages",
  );
  await tools(page).locator(".pbai-close").click();
  await openAI(page);
  await aiField(page, "source").fill("生成电影人像提示词");
  await ai(page).locator('[data-action="run"]').click();
  await expect(aiField(page, "result")).toHaveValue("OK");
  expect(calls).toHaveLength(7);
  expect(calls[6].path).toBe("/tenant/v1/messages");
  expect(calls[6].headers["x-api-key"]).toBe(dummyKey);
  expect(calls[6].headers).not.toHaveProperty("authorization");
  expect(calls[6].body).toMatchObject({ max_tokens: 4096, stream: false });
  await ai(page).locator(".pbai-close").click();
  await openTools(page);
  await field(page, "model").fill("another-model");
  await expect(
    tools(page).getByRole("region", { name: "协议检测结果" }),
  ).not.toBeVisible();
});

test("批量测试停止或关闭时全部取消，不修改协议、AI 草稿或保存密钥", async ({
  page,
}) => {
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
    await protocolReply(route, "不应显示的迟到回复").catch(() => undefined);
    finish();
  });
  await openAI(page);
  await aiField(page, "source").fill("保留原文");
  await aiField(page, "result").fill("保留手动结果");
  await ai(page).locator(".pbai-close").click();
  await openTools(page);
  await configureTools(page);
  for (const [index, action] of ["stop", "close"].entries()) {
    await tools(page).locator('[data-action="probe"]').click();
    await expect.poll(() => pending.length).toBe((index + 1) * 3);
    if (action === "stop") {
      await tools(page).locator('[data-action="stop"]').click();
      await expect(tools(page).getByRole("status")).toContainText("测试已停止");
    } else {
      await tools(page).locator(".pbai-close").click();
      await expect(tools(page)).not.toBeVisible();
    }
    const batch = pending.slice(index * 3);
    batch.forEach((request) => request.release());
    await Promise.all(batch.map((request) => request.done));
    if (action === "close") await openTools(page);
    await expect(field(page, "protocol")).toHaveValue("chat-completions");
    await expect(tools(page).locator(".pbai-keep:enabled")).toHaveCount(0);
    await expect(tools(page).locator(".pbai-probe-results")).not.toContainText(
      dummyKey,
    );
    expect(await savedConfig(page)).toBeNull();
  }
  await tools(page).locator(".pbai-close").click();
  await openAI(page);
  await expect(aiField(page, "source")).toHaveValue("保留原文");
  await expect(aiField(page, "result")).toHaveValue("保留手动结果");
});

test("兼容无 protocol 的旧配置，工具与 AI 双向同步，密钥按显式选项持久化", async ({
  page,
}) => {
  const legacyConfig = {
    url: `${provider}/tenant/v1/`,
    model,
    remember: true,
    key: dummyKey,
  };
  await page.evaluate(
    ({ key, value }) => localStorage.setItem(key, JSON.stringify(value)),
    {
      key: storageKey,
      value: legacyConfig,
    },
  );
  await page.reload();
  await openAI(page);
  await expect(aiField(page, "protocol")).toHaveValue("chat-completions");
  await expect(aiField(page, "key")).toHaveValue(dummyKey);
  await expect(aiField(page, "name")).toHaveValue("默认配置");
  await expect(aiField(page, "max-output-tokens")).toHaveValue("");
  expect(JSON.parse((await savedConfig(page))!)).toEqual(legacyConfig);
  await ai(page).locator(".pbai-close").click();
  await openTools(page);
  await expect(field(page, "model")).toHaveValue(model);
  await expect(field(page, "protocol")).toHaveValue("chat-completions");
  await expect(field(page, "remember")).toBeChecked();
  await field(page, "model").fill("tools-updated-model");
  await field(page, "protocol").selectOption("responses");
  await field(page, "remember").uncheck();
  await tools(page).locator('[data-action="config"]').click();
  await expect(tools(page).getByRole("status")).toContainText("配置已保存");
  await expect(aiField(page, "model")).toHaveValue("tools-updated-model");
  await expect(aiField(page, "protocol")).toHaveValue("responses");
  await expect(aiField(page, "key")).toHaveValue(dummyKey);
  expect(await savedConfig(page)).not.toContain(dummyKey);
  const migrated = JSON.parse((await savedConfig(page))!);
  expect(migrated).toMatchObject({
    version: 2,
    activeId: expect.any(String),
    profiles: [
      {
        id: expect.any(String),
        name: "默认配置",
        url: legacyConfig.url,
        model: "tools-updated-model",
        protocol: "responses",
        remember: false,
        maxOutputTokens: null,
      },
    ],
  });
  expect(migrated.profiles).toHaveLength(1);
  expect(migrated.activeId).toBe(migrated.profiles[0].id);
  await page.reload();
  await openTools(page);
  await expect(field(page, "key")).toHaveValue("");
  await expect(field(page, "model")).toHaveValue("tools-updated-model");
  await field(page, "key").fill(dummyKey);
  await field(page, "remember").check();
  await tools(page).locator('[data-action="config"]').click();
  await expect(tools(page).getByRole("status")).toContainText("配置已保存");
  await page.reload();
  await openAI(page);
  await expect(aiField(page, "key")).toHaveValue(dummyKey);
  await expect(aiField(page, "remember")).toBeChecked();
  await aiField(page, "model").fill("ai-updated-model");
  await ai(page).locator('[data-action="config"]').click();
  await expect(ai(page).getByRole("status")).toContainText("配置已保存");
  await ai(page).locator(".pbai-close").click();
  await openTools(page);
  await expect(field(page, "model")).toHaveValue("ai-updated-model");
  await expect(field(page, "key")).toHaveValue(dummyKey);
});

for (const removed of [
  {
    id: "ai-assistant",
    global: "PromptBoxAIPlugin",
    button: "AI 处理",
    survivor: "tools",
  },
  {
    id: "interface-tools",
    global: "PromptBoxInterfaceToolsPlugin",
    button: "接口工具",
    survivor: "ai",
  },
] as const) {
  test(`卸载或移除 ${removed.id} 脚本后，另一插件仍可独立请求`, async ({
    page,
  }) => {
    let requests = 0;
    await page.route(`${provider}/**`, async (route) => {
      if (route.request().method() !== "OPTIONS") requests++;
      return protocolReply(route);
    });
    await page.evaluate((name) => {
      const plugins = window as unknown as Record<
        string,
        { uninstall: () => void }
      >;
      plugins[name].uninstall();
    }, removed.global);
    for (const phase of ["uninstalled", "script-removed"]) {
      if (phase === "script-removed") {
        await page.route("http://127.0.0.1:5173/", async (route) => {
          const response = await route.fetch();
          const html = await response.text();
          const script = new RegExp(
            `<script\\b[^>]*src=["'][.]?/plugins/${removed.id}/plugin\\.js["'][^>]*>\\s*</script>`,
          );
          expect(html).toMatch(script);
          await route.fulfill({ response, body: html.replace(script, "") });
        });
        await page.reload();
      }
      await expect(
        page.getByRole("button", { name: removed.button, exact: true }),
      ).toHaveCount(0);
      await expect(page.getByRole("article")).toHaveCount(9);
      if (removed.survivor === "tools") {
        await openTools(page);
        await configureTools(page);
        await tools(page).locator('[data-action="probe"]').click();
        await expect(tools(page).getByRole("status")).toContainText(
          "3 / 3 种协议通过",
        );
        await tools(page)
          .getByRole("button", { name: "保留 Responses", exact: true })
          .click();
        await expect(field(page, "protocol")).toHaveValue("responses");
        await tools(page).locator(".pbai-close").click();
      } else {
        await openAI(page);
        await aiField(page, "url").fill(`${provider}/tenant/v1/`);
        await aiField(page, "model").fill(model);
        await aiField(page, "key").fill(dummyKey);
        await aiField(page, "source").fill("独立插件处理");
        await ai(page).locator('[data-action="run"]').click();
        await expect(aiField(page, "result")).toHaveValue("OK");
        await ai(page).locator(".pbai-close").click();
      }
    }
    expect(requests).toBe(removed.survivor === "tools" ? 6 : 2);
  });
}
