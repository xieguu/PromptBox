import { test, expect, type Page, type Route } from "@playwright/test";

const provider = "https://models.example.test";
const storageKey = "promptbox.plugin.ai-assistant.v1";
const messages = new WeakMap<Page, string[]>();
type Plugin = "ai" | "tools";
const panel = (page: Page, plugin: Plugin) =>
  plugin === "ai"
    ? page.locator("dialog.pbai:not(.pbtools)")
    : page.getByRole("dialog", { name: "接口工具 插件", exact: true });
const field = (page: Page, plugin: Plugin, name: string) =>
  panel(page, plugin).locator(`[data-field="${name}"]`);
const action = (page: Page, plugin: Plugin, name: string) =>
  panel(page, plugin).locator(`[data-action="${name}"]`);
const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};
type ProviderCall = {
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
};
type Profile = {
  id: string;
  name: string;
  url: string;
  model: string;
  protocol: string;
  key?: string;
  remember: boolean;
  maxOutputTokens: number | null;
};
type Profiles = { version: number; activeId: string | null; profiles: Profile[] };

test.beforeEach(async ({ page }) => {
  messages.set(page, []);
  page.on("pageerror", (error) => messages.get(page)!.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const blockedHostInjection =
      new URL(message.location().url || "http://invalid").hostname ===
        "me.kis.v2.scr.kaspersky-labs.com" &&
      message.text().includes("ERR_BLOCKED_BY_CLIENT");
    if (!blockedHostInjection) messages.get(page)!.push(message.text());
  });
  // Only explicitly mocked providers may receive requests.
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    return url.origin === "http://127.0.0.1:5173"
      ? route.continue()
      : route.abort("blockedbyclient");
  });
  await page.goto("/");
  await expect(page.getByRole("article")).toHaveCount(9);
});

test.afterEach(async ({ page }) => {
  expect(messages.get(page), "配置操作不应产生未处理异常或控制台错误").toEqual([]);
});

async function open(page: Page, plugin: Plugin) {
  await page
    .getByRole("button", {
      name: plugin === "ai" ? "AI 处理" : "接口工具",
      exact: true,
    })
    .click();
  await expect(panel(page, plugin)).toBeVisible();
  if (plugin === "ai" && !(await field(page, plugin, "url").isVisible()))
    await panel(page, plugin).locator("summary").click();
}

async function close(page: Page, plugin: Plugin) {
  await panel(page, plugin).locator(".pbai-close").click();
}

async function configure(
  page: Page,
  plugin: Plugin,
  config: Omit<Profile, "id">,
) {
  await field(page, plugin, "name").fill(config.name);
  await field(page, plugin, "url").fill(config.url);
  await field(page, plugin, "model").fill(config.model);
  await field(page, plugin, "protocol").selectOption(config.protocol);
  await field(page, plugin, "key").fill(config.key ?? "");
  await field(page, plugin, "remember").setChecked(config.remember);
  await field(page, plugin, "max-output-tokens").fill(
    config.maxOutputTokens === null ? "" : String(config.maxOutputTokens),
  );
}

async function save(page: Page, plugin: Plugin) {
  await action(page, plugin, "config").click();
  await expect(panel(page, plugin).getByRole("status")).toContainText("配置已保存");
  await expect(field(page, plugin, "profile")).not.toHaveValue("");
  return field(page, plugin, "profile").inputValue();
}

async function stored(page: Page): Promise<Profiles> {
  return page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), storageKey);
}

async function protocolReply(route: Route, content: string) {
  if (route.request().method() === "OPTIONS")
    return route.fulfill({ status: 204, headers: cors });
  const path = new URL(route.request().url()).pathname;
  const body = path.endsWith("/responses")
    ? {
        status: "completed",
        output: [
          { type: "message", content: [{ type: "output_text", text: content }] },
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

async function mockProvider(page: Page) {
  const calls: ProviderCall[] = [];
  await page.route(`${provider}/**`, async (route) => {
    if (route.request().method() !== "OPTIONS")
      calls.push({
        path: new URL(route.request().url()).pathname,
        headers: route.request().headers(),
        body: route.request().postDataJSON(),
      });
    return protocolReply(route, `mock-result-${calls.length}`);
  });
  return calls;
}

const alpha: Omit<Profile, "id"> = {
  name: "工作配置 A",
  url: `${provider}/alpha/v1/`,
  model: "alpha-model",
  protocol: "chat-completions",
  key: "alpha-mock-key",
  remember: true,
  maxOutputTokens: 1201,
};
const beta: Omit<Profile, "id"> = {
  name: "工作配置 B",
  url: `${provider}/beta/v1/`,
  model: "beta-model",
  protocol: "responses",
  key: "beta-mock-key",
  remember: true,
  maxOutputTokens: 2402,
};

async function expectConfig(page: Page, plugin: Plugin, config: Omit<Profile, "id">) {
  for (const name of ["name", "url", "model", "protocol", "key"] as const)
    await expect(field(page, plugin, name)).toHaveValue(config[name] ?? "");
  await expect(field(page, plugin, "max-output-tokens")).toHaveValue(
    config.maxOutputTokens === null ? "" : String(config.maxOutputTokens),
  );
  await expect(field(page, plugin, "remember")).toBeChecked({ checked: config.remember });
}

test("两套命名配置独立保存并重载，双插件切换后实际请求使用所选地址、模型、密钥和输出上限", async ({ page }) => {
  const calls = await mockProvider(page);
  await open(page, "tools");
  await expect(field(page, "tools", "name")).toHaveValue("默认配置");
  await configure(page, "tools", alpha);
  const alphaId = await save(page, "tools");
  await close(page, "tools");
  await open(page, "ai");
  await expectConfig(page, "ai", alpha);
  await action(page, "ai", "profile-new").click();
  for (const name of ["profile", "name", "url", "model", "key", "max-output-tokens"])
    await expect(field(page, "ai", name)).toHaveValue("");
  await configure(page, "ai", beta);
  const betaId = await save(page, "ai");
  expect(betaId).not.toBe(alphaId);
  expect(await stored(page)).toEqual({
    version: 2,
    activeId: betaId,
    profiles: [
      { id: alphaId, ...alpha },
      { id: betaId, ...beta },
    ],
  });
  expect(calls).toHaveLength(0);

  await page.reload();
  await open(page, "ai");
  await expect(field(page, "ai", "profile")).toHaveValue(betaId);
  await expectConfig(page, "ai", beta);
  await field(page, "ai", "source").fill("跨配置保留的原文");
  await action(page, "ai", "run").click();
  await expect(field(page, "ai", "result")).toHaveValue("mock-result-1");
  expect(calls[0]).toMatchObject({
    path: "/beta/v1/responses",
    headers: { authorization: "Bearer beta-mock-key" },
    body: { model: beta.model, max_output_tokens: 2402 },
  });
  expect(calls[0].body).not.toHaveProperty("max_completion_tokens");
  expect(calls[0].body).not.toHaveProperty("max_tokens");
  await close(page, "ai");

  await open(page, "tools");
  await field(page, "tools", "profile").selectOption(alphaId);
  await expectConfig(page, "tools", alpha);
  await expect(field(page, "ai", "profile")).toHaveValue(alphaId);
  await expectConfig(page, "ai", alpha);
  expect((await stored(page)).activeId).toBe(alphaId);
  await close(page, "tools");
  await open(page, "ai");
  await expect(field(page, "ai", "source")).toHaveValue("跨配置保留的原文");
  await expect(field(page, "ai", "result")).toHaveValue("mock-result-1");
  page.once("dialog", (dialog) => dialog.accept());
  await action(page, "ai", "run").click();
  await expect(field(page, "ai", "result")).toHaveValue("mock-result-2");
  expect(calls).toHaveLength(2);
  expect(calls[1]).toMatchObject({
    path: "/alpha/v1/chat/completions",
    headers: { authorization: "Bearer alpha-mock-key" },
    body: { model: alpha.model, max_completion_tokens: 1201 },
  });
  expect(calls[1].body).not.toHaveProperty("max_output_tokens");
  expect(calls[1].body).not.toHaveProperty("max_tokens");
  await page.reload();
  await open(page, "tools");
  await expect(field(page, "tools", "profile")).toHaveValue(alphaId);
  await expectConfig(page, "tools", alpha);
});

test("另存为创建独立配置，重命名保留 ID，取消删除不变，删除当前配置不自动选择其他配置", async ({ page }) => {
  await open(page, "ai");
  await configure(page, "ai", alpha);
  const alphaId = await save(page, "ai");
  await field(page, "ai", "source").fill("另存为前的原文");
  await field(page, "ai", "result").fill("另存为前的手动结果");
  await action(page, "ai", "profile-copy").click();
  await expect(field(page, "ai", "profile")).toHaveValue("");
  await expectConfig(page, "ai", { ...alpha, name: `${alpha.name} 副本` });
  await expect(field(page, "ai", "source")).toHaveValue("另存为前的原文");
  await expect(field(page, "ai", "result")).toHaveValue("另存为前的手动结果");
  expect((await stored(page)).profiles).toHaveLength(1);
  const copyId = await save(page, "ai");
  expect(copyId).not.toBe(alphaId);
  await field(page, "ai", "name").fill("已重命名的副本");
  expect(await save(page, "ai")).toBe(copyId);
  const beforeDelete = await stored(page);
  expect(beforeDelete.profiles).toHaveLength(2);
  expect(beforeDelete.profiles.find((entry) => entry.id === alphaId)).toEqual({
    id: alphaId,
    ...alpha,
  });
  expect(beforeDelete.profiles.find((entry) => entry.id === copyId)?.name).toBe("已重命名的副本");

  page.once("dialog", (dialog) => dialog.dismiss());
  await action(page, "ai", "profile-delete").click();
  await expect(field(page, "ai", "profile")).toHaveValue(copyId);
  expect(await stored(page)).toEqual(beforeDelete);
  page.once("dialog", (dialog) => dialog.accept());
  await action(page, "ai", "profile-delete").click();
  await expect(field(page, "ai", "profile")).toHaveValue("");
  await expect(field(page, "ai", "url")).toHaveValue("");
  await expect(field(page, "ai", "source")).toHaveValue("另存为前的原文");
  await expect(field(page, "ai", "result")).toHaveValue("另存为前的手动结果");
  expect(await stored(page)).toEqual({
    version: 2,
    activeId: null,
    profiles: [{ id: alphaId, ...alpha }],
  });
  await page.reload();
  await open(page, "tools");
  await expect(field(page, "tools", "profile")).toHaveValue("");
  await expect(field(page, "tools", "model")).toHaveValue("");
  await expect(field(page, "tools", "profile").locator(`option[value="${alphaId}"]`)).toHaveText(alpha.name);
  await expect(action(page, "tools", "profile-delete")).toBeDisabled();
});

test("切换配置时可以取消或确认丢弃未保存修改，取消不会修改持久化的当前配置", async ({ page }) => {
  await open(page, "tools");
  await configure(page, "tools", alpha);
  const alphaId = await save(page, "tools");
  await action(page, "tools", "profile-new").click();
  await configure(page, "tools", beta);
  const betaId = await save(page, "tools");
  const beforeSwitch = await stored(page);
  await field(page, "tools", "model").fill("未保存的模型");
  page.once("dialog", (dialog) => dialog.dismiss());
  await field(page, "tools", "profile").selectOption(alphaId);
  await expect(field(page, "tools", "profile")).toHaveValue(betaId);
  await expect(field(page, "tools", "model")).toHaveValue("未保存的模型");
  expect(await stored(page)).toEqual(beforeSwitch);
  page.once("dialog", (dialog) => dialog.accept());
  await field(page, "tools", "profile").selectOption(alphaId);
  await expectConfig(page, "tools", alpha);
  await expect(field(page, "ai", "profile")).toHaveValue(alphaId);
  const afterSwitch = await stored(page);
  expect(afterSwitch.activeId).toBe(alphaId);
  expect(afterSwitch.profiles).toEqual(beforeSwitch.profiles);
});

test("留空输出上限遵守协议默认值，显式上限用于三协议检测和实际请求，修改上限清除旧检测", async ({ page }) => {
  const calls = await mockProvider(page);
  await open(page, "tools");
  await configure(page, "tools", { ...alpha, maxOutputTokens: null });
  await expect(field(page, "tools", "max-output-tokens")).toHaveAttribute("type", "number");
  await expect(field(page, "tools", "max-output-tokens")).toHaveAttribute("min", "1");
  await expect(field(page, "tools", "max-output-tokens")).toHaveAttribute("step", "1");
  await action(page, "tools", "probe").click();
  await expect(panel(page, "tools").getByRole("status")).toContainText("3 / 3 种协议通过");
  expect(calls).toHaveLength(3);
  for (const call of calls) {
    if (call.path.endsWith("/messages")) expect(call.body.max_tokens).toBe(4096);
    else {
      expect(call.body).not.toHaveProperty("max_completion_tokens");
      expect(call.body).not.toHaveProperty("max_output_tokens");
      expect(call.body).not.toHaveProperty("max_tokens");
    }
  }
  await field(page, "tools", "max-output-tokens").fill("8192");
  await expect(panel(page, "tools").getByRole("region", { name: "协议检测结果" })).not.toBeVisible();
  await action(page, "tools", "probe").click();
  await expect(panel(page, "tools").getByRole("status")).toContainText("3 / 3 种协议通过");
  expect(calls).toHaveLength(6);
  for (const call of calls.slice(3)) {
    const tokenField = call.path.endsWith("/messages")
      ? "max_tokens"
      : call.path.endsWith("/responses")
        ? "max_output_tokens"
        : "max_completion_tokens";
    expect(call.body[tokenField]).toBe(8192);
    for (const other of ["max_tokens", "max_output_tokens", "max_completion_tokens"])
      if (other !== tokenField) expect(call.body).not.toHaveProperty(other);
  }
  await panel(page, "tools").getByRole("button", { name: "保留 Anthropic Messages", exact: true }).click();
  await expect(panel(page, "tools").getByRole("status")).toContainText("已保存 Anthropic Messages");
  await close(page, "tools");
  await open(page, "ai");
  await expect(field(page, "ai", "max-output-tokens")).toHaveValue("8192");
  await field(page, "ai", "source").fill("使用保存的 Anthropic 输出上限");
  await action(page, "ai", "run").click();
  await expect(field(page, "ai", "result")).toHaveValue("mock-result-7");
  expect(calls).toHaveLength(7);
  expect(calls[6]).toMatchObject({
    path: "/alpha/v1/messages",
    headers: { "x-api-key": alpha.key },
    body: { model: alpha.model, max_tokens: 8192 },
  });
  expect(calls[6].headers).not.toHaveProperty("authorization");
  expect((await stored(page)).profiles[0].maxOutputTokens).toBe(8192);
});
