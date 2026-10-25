import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PROTOCOLS,
  listModels,
  normalizeEndpoint,
  requestPrompt,
  validateMaxOutputTokens,
  validateProtocol,
} from "../public/plugins/shared/client.js";

const input = {
  url: "https://custom.example/v1/",
  model: "my-custom-model:latest",
  apiKey: "private-test-key",
  source: "  原文\n(portrait:1.2) {{subject}} --ar 16:9  ",
  instruction: "保留参数，改善表述",
};
const completion = (content: unknown, finish_reason = "stop") =>
  new Response(
    JSON.stringify({ choices: [{ message: { content }, finish_reason }] }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
const jsonResponse = (data: unknown) =>
  new Response(JSON.stringify(data), {
    headers: { "Content-Type": "application/json" },
  });
const responsesOutput = (content: unknown[], status = "completed") => ({
  status,
  output: [{ type: "message", status: "completed", content }],
});
const anthropicOutput = (content: unknown[], stop_reason = "end_turn") => ({
  type: "message",
  role: "assistant",
  content,
  stop_reason,
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("最大输出 tokens", () => {
  it("默认值和 null 使用协议默认，正安全整数保持原值", () => {
    expect(validateMaxOutputTokens()).toBeNull();
    expect(validateMaxOutputTokens(null)).toBeNull();
    for (const value of [1, 4096, Number.MAX_SAFE_INTEGER]) {
      expect(validateMaxOutputTokens(value)).toBe(value);
    }
  });

  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "4096", "", true, {}])(
    "拒绝非法值 %#，不会转换或发送请求",
    async (value) => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      expect(() => validateMaxOutputTokens(value)).toThrow("最大输出 tokens 必须为正安全整数");
      for (const { id } of PROTOCOLS) {
        await expect(requestPrompt({ ...input, protocol: id, maxOutputTokens: value as number }))
          .rejects.toThrow("最大输出 tokens 必须为正安全整数");
      }
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  describe.each([
    { protocol: "chat-completions", field: "max_completion_tokens", result: { choices: [{ message: { content: "结果" } }] } },
    { protocol: "responses", field: "max_output_tokens", result: responsesOutput([{ type: "output_text", text: "结果" }]) },
    { protocol: "anthropic-messages", field: "max_tokens", result: anthropicOutput([{ type: "text", text: "结果" }]) },
  ])("$protocol 参数", ({ protocol, field, result }) => {
    const lengthFields = ["max_completion_tokens", "max_output_tokens", "max_tokens"];

    it("显式上限仅发送当前协议字段", async () => {
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse(result));
      vi.stubGlobal("fetch", fetchMock);
      await expect(requestPrompt({ ...input, protocol, maxOutputTokens: 8192 })).resolves.toBe("结果");
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body[field]).toBe(8192);
      expect(lengthFields.filter((key) => Object.hasOwn(body, key))).toEqual([field]);
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it.each([undefined, null])("默认上限 %s 保持协议默认行为", async (maxOutputTokens) => {
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse(result));
      vi.stubGlobal("fetch", fetchMock);
      await requestPrompt({ ...input, protocol, maxOutputTokens });
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(lengthFields.filter((key) => Object.hasOwn(body, key)))
        .toEqual(protocol === "anthropic-messages" ? ["max_tokens"] : []);
      if (protocol === "anthropic-messages") expect(body.max_tokens).toBe(4096);
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it("服务拒绝长度参数时直接报错，不自动切换参数或重试", async () => {
      const fetchMock = vi.fn().mockResolvedValue(new Response("unsupported token field", { status: 400 }));
      vi.stubGlobal("fetch", fetchMock);
      await expect(requestPrompt({ ...input, protocol, maxOutputTokens: 8192 })).rejects.toThrow("HTTP 400");
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)[field]).toBe(8192);
    });
  });

  it.each([
    { protocol: "chat-completions", result: { choices: [{ message: { content: "partial" }, finish_reason: "length" }] } },
    { protocol: "responses", result: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } } },
    { protocol: "anthropic-messages", result: anthropicOutput([{ type: "text", text: "partial" }], "max_tokens") },
  ])("$protocol 截断时提示调整可配置的输出上限", async ({ protocol, result }) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(result));
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestPrompt({ ...input, protocol, maxOutputTokens: 8192 }))
      .rejects.toThrow("请缩短输入或调整最大输出 tokens 后重试");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe("第三方 AI 插件地址", () => {
  it("公开三种明确协议且拒绝未知协议", () => {
    expect(PROTOCOLS).toEqual([
      { id: "chat-completions", label: "Chat Completions", path: "/chat/completions" },
      { id: "responses", label: "Responses", path: "/responses" },
      { id: "anthropic-messages", label: "Anthropic Messages", path: "/messages" },
    ]);
    expect(Object.isFrozen(PROTOCOLS)).toBe(true);
    expect(PROTOCOLS.every(Object.isFrozen)).toBe(true);
    expect(validateProtocol()).toBe("chat-completions");
    expect(validateProtocol("responses")).toBe("responses");
    expect(() => validateProtocol("automatic")).toThrow("未知的 API 协议");
    expect(() => normalizeEndpoint(input.url, "automatic")).toThrow("未知的 API 协议");
  });

  it.each(PROTOCOLS)("基础地址和所有已知完整端点均可切换为 $label", ({ id, path }) => {
    for (const suffix of ["", ...PROTOCOLS.map((protocol) => protocol.path)]) {
      expect(normalizeEndpoint(`https://custom.example/api/service${suffix}/`, id)).toBe(
        `https://custom.example/api/service${path}`,
      );
    }
    expect(normalizeEndpoint("https://custom.example", id)).toBe(`https://custom.example${path}`);
    expect(normalizeEndpoint("http://127.0.0.1:11434/v1", id)).toBe(`http://127.0.0.1:11434/v1${path}`);
    expect(normalizeEndpoint("https://custom.example/my-responses", id)).toBe(
      `https://custom.example/my-responses${path}`,
    );
  });

  it("兼容基础地址、完整地址和带前缀的自定义路径", () => {
    expect(normalizeEndpoint(" https://custom.example/v1/ ")).toBe(
      "https://custom.example/v1/chat/completions",
    );
    expect(
      normalizeEndpoint("https://custom.example/api/service/chat/completions/"),
    ).toBe("https://custom.example/api/service/chat/completions");
    expect(normalizeEndpoint("http://127.0.0.1:11434/v1")).toBe(
      "http://127.0.0.1:11434/v1/chat/completions",
    );
    expect(normalizeEndpoint("https://custom.example")).toBe(
      "https://custom.example/chat/completions",
    );
  });

  it.each([
    "",
    "custom.example/v1",
    "file:///etc/passwd",
    "https://user:pass@custom.example/v1",
    "https://custom.example/v1?key=secret",
    "https://custom.example/v1#hash",
    "https://custom.example/v1?",
    "https://custom.example/v1#",
  ])("拒绝无效地址 %s", (value) => {
    expect(() => normalizeEndpoint(value)).toThrow();
  });
});

describe("第三方 AI 插件请求", () => {
  it("使用指定地址和模型、仅发送原文与处理要求、完整保留结果", async () => {
    const result = "  优化结果\n(soft light:1.25) {{subject}}  ";
    const fetchMock = vi.fn().mockResolvedValue(completion(result));
    vi.stubGlobal("fetch", fetchMock);
    expect(await requestPrompt(input)).toBe(result);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://custom.example/v1/chat/completions");
    expect(options).toMatchObject({
      method: "POST",
      credentials: "omit",
      redirect: "error",
      headers: {
        Authorization: "Bearer private-test-key",
        "Content-Type": "application/json",
      },
    });
    const body = JSON.parse(options.body);
    expect(Object.keys(body).sort()).toEqual(["messages", "model", "stream"]);
    expect(body.model).toBe(input.model);
    expect(body.stream).toBe(false);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[1].content).toContain(input.source);
    expect(body.messages[1].content).toContain(input.instruction);
    expect(options.body).not.toContain(input.apiKey);
  });

  it("未提供密钥时不发送 Authorization", async () => {
    const fetchMock = vi.fn().mockResolvedValue(completion("结果"));
    vi.stubGlobal("fetch", fetchMock);
    await requestPrompt({ ...input, apiKey: "" });
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty(
      "Authorization",
    );
  });

  it("缺少必要字段时不发送网络请求", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const field of ["model", "source", "instruction"]) {
      await expect(requestPrompt({ ...input, [field]: " " })).rejects.toThrow();
    }
    await expect(
      requestPrompt({ ...input, apiKey: "key\nsecret" }),
    ).rejects.toThrow("API Key");
    await expect(
      requestPrompt({ ...input, protocol: "automatic" }),
    ).rejects.toThrow("未知的 API 协议");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404, 429, 500])(
    "HTTP %s 显示错误且不重试、不泄漏服务返回内容",
    async (status) => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          new Response(`raw-error-${input.apiKey}`, { status }),
        );
      vi.stubGlobal("fetch", fetchMock);
      let message = "";
      try {
        await requestPrompt(input);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain(`HTTP ${status}`);
      expect(message).not.toContain(input.apiKey);
      expect(message).not.toContain("raw-error");
      if (status === 401) {
        expect(message).toContain("认证或客户端授权失败");
      }
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );

  it.each([null, "", "   ", ["not-text"]])(
    "拒绝非文本或空结果 %j",
    async (content) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(completion(content)));
      await expect(requestPrompt(input)).rejects.toThrow("有效文本");
    },
  );

  it("拒绝非 JSON、错误 JSON 结构及截断结果", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("<html>not api</html>"))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ output: "not chat completion" })),
      )
      .mockResolvedValueOnce(completion("incomplete", "length"))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: null, refusal: "not available" } }],
          }),
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestPrompt(input)).rejects.toThrow("有效的 JSON");
    await expect(requestPrompt(input)).rejects.toThrow("有效文本");
    await expect(requestPrompt(input)).rejects.toThrow("被截断");
    await expect(requestPrompt(input)).rejects.toThrow("未提供处理结果");
  });

  it("网络错误明确提示 CORS 且不重试", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new TypeError(`Failed: ${input.apiKey}`));
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestPrompt(input)).rejects.toThrow("跨域（CORS）");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each(PROTOCOLS)("$label 手动取消终止请求，预先取消不会发送请求", async ({ id }) => {
    const fetchMock = vi.fn(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    const pending = requestPrompt({ ...input, protocol: id, signal: controller.signal });
    const assertion = expect(pending).rejects.toThrow("已取消 AI 处理");
    controller.abort();
    await assertion;
    await expect(
      requestPrompt({ ...input, protocol: id, signal: controller.signal }),
    ).rejects.toThrow("已取消 AI 处理");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each(PROTOCOLS)("$label 超时会中止真实请求信号并释放计时器", async ({ id }) => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const pending = requestPrompt({ ...input, protocol: id, timeoutMs: 50 });
    const assertion = expect(pending).rejects.toThrow("AI 处理超时");
    await vi.advanceTimersByTimeAsync(50);
    await assertion;
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("Responses 协议", () => {
  const protocol = "responses";

  it("发送独立 instructions/input，不存储响应，按顺序保留全部文本块", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      status: "completed",
      output_text: "不能使用 SDK 便捷字段",
      output: [
        { type: "reasoning", summary: [{ type: "summary_text", text: "不要返回推理" }] },
        { type: "message", status: "completed", content: [
          { type: "output_text", text: "  第一段\n" },
          { type: "output_text", text: "(soft light:1.25) " },
        ] },
        { type: "message", status: "completed", content: [
          { type: "output_text", text: "{{subject}}  " },
        ] },
      ],
    }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await requestPrompt({ ...input, protocol })).toBe("  第一段\n(soft light:1.25) {{subject}}  ");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://custom.example/v1/responses");
    expect(options).toMatchObject({
      method: "POST", credentials: "omit", redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: "Bearer private-test-key" },
    });
    expect(options.headers).not.toHaveProperty("x-api-key");
    expect(JSON.parse(options.body)).toEqual({
      model: input.model, instructions: expect.stringContaining("提示词编辑助手"),
      input: `处理要求：\n${input.instruction}\n\n提示词原文：\n${input.source}`,
      stream: false, store: false,
    });
    expect(options.body).not.toContain(input.apiKey);
  });

  it.each([
    responsesOutput([{ type: "output_text", text: "partial" }], "incomplete"),
    { ...responsesOutput([{ type: "output_text", text: "partial" }]), incomplete_details: { reason: "max_output_tokens" } },
    { status: "completed", output: [{ type: "message", status: "incomplete", content: [{ type: "output_text", text: "partial" }] }] },
  ])("拒绝有文本的截断响应 %#", async (data) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(data));
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestPrompt({ ...input, protocol })).rejects.toThrow("被截断");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each(["failed", "cancelled", "in_progress", "queued"])("拒绝未完成状态 %s", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(
      responsesOutput([{ type: "output_text", text: "partial" }], status),
    )));
    await expect(requestPrompt({ ...input, protocol })).rejects.toThrow("未完成处理");
  });

  it("拒绝和内容过滤不会被已生成的文本掩盖", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(responsesOutput([
        { type: "output_text", text: "partial" }, { type: "refusal", refusal: "raw-secret" },
      ])))
      .mockResolvedValueOnce(jsonResponse({ status: "incomplete", incomplete_details: { reason: "content_filter" } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestPrompt({ ...input, protocol })).rejects.toThrow("未提供处理结果");
    await expect(requestPrompt({ ...input, protocol })).rejects.toThrow("未提供处理结果");
  });

  it.each([
    { output_text: "只有 SDK 便捷字段" },
    responsesOutput([]),
    responsesOutput([{ type: "output_text", text: " \n " }]),
    responsesOutput([{ type: "text", text: "错误的协议" }]),
    responsesOutput([{ type: "output_text", text: "valid" }, { type: "output_text", text: 123 }]),
    { choices: [{ message: { content: "不能回退到 Chat Completions" } }] },
  ])("拒绝空文本、错误结构和其他协议响应 %#", async (data) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(data));
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestPrompt({ ...input, protocol })).rejects.toThrow("有效文本");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe("Anthropic Messages 协议", () => {
  const protocol = "anthropic-messages";

  it("发送 Messages 请求及专属认证头，保留全部文本块并跳过 thinking", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(anthropicOutput([
      { type: "thinking", thinking: "不要返回推理" },
      { type: "text", text: "  第一段\n" },
      { type: "text", text: "{{subject}} (light:1.2)  " },
    ])));
    vi.stubGlobal("fetch", fetchMock);
    expect(await requestPrompt({ ...input, protocol })).toBe("  第一段\n{{subject}} (light:1.2)  ");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://custom.example/v1/messages");
    expect(options).toMatchObject({
      method: "POST", credentials: "omit", redirect: "error",
      headers: {
        "Content-Type": "application/json", "x-api-key": "private-test-key",
        "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true",
      },
    });
    expect(options.headers).not.toHaveProperty("Authorization");
    expect(JSON.parse(options.body)).toEqual({
      model: input.model, max_tokens: 4096, system: expect.stringContaining("提示词编辑助手"),
      messages: [{ role: "user", content: `处理要求：\n${input.instruction}\n\n提示词原文：\n${input.source}` }],
      stream: false,
    });
    expect(options.body).not.toContain(input.apiKey);
  });

  it.each(["max_tokens", "model_context_window_exceeded"])("拒绝截断原因 %s", async (reason) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(
      anthropicOutput([{ type: "text", text: "partial" }], reason),
    )));
    await expect(requestPrompt({ ...input, protocol })).rejects.toThrow("被截断");
  });

  it.each([
    anthropicOutput([{ type: "text", text: "partial" }], "refusal"),
    anthropicOutput([{ type: "text", text: "partial" }, { type: "refusal", refusal: "raw-secret" }]),
  ])("拒绝响应不会被已生成的文本掩盖 %#", async (data) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(data)));
    await expect(requestPrompt({ ...input, protocol })).rejects.toThrow("未提供处理结果");
  });

  it.each(["tool_use", "pause_turn"])("拒绝仍需继续处理的停止原因 %s", async (reason) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(
      anthropicOutput([{ type: "text", text: "partial" }], reason),
    )));
    await expect(requestPrompt({ ...input, protocol })).rejects.toThrow("未完成处理");
  });

  it.each([
    anthropicOutput([]),
    anthropicOutput([{ type: "text", text: " \n " }]),
    anthropicOutput([{ type: "thinking", thinking: "不能作为最终答案" }]),
    anthropicOutput([{ type: "text", text: "valid" }, { type: "text", text: null }]),
    { content: "错误结构" },
    { choices: [{ message: { content: "不能回退到 Chat Completions" } }] },
  ])("拒绝空文本、错误结构和其他协议响应 %#", async (data) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(data));
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestPrompt({ ...input, protocol })).rejects.toThrow("有效文本");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe.each(PROTOCOLS)("$label 共享错误处理", ({ id }) => {
  it("HTTP 200 错误对象不会泄漏服务端错误或回退重试", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      type: "error", error: { message: `raw-error-${input.apiKey}` },
      choices: [{ message: { content: "不能误用的成功字段" } }],
      ...responsesOutput([{ type: "output_text", text: "不能误用的成功字段" }]),
      content: [{ type: "text", text: "不能误用的成功字段" }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    const error = await requestPrompt({ ...input, protocol: id }).catch((value: Error) => value);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("接口返回错误");
    expect((error as Error).message).not.toContain(input.apiKey);
    expect((error as Error).message).not.toContain("raw-error");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("未提供 API Key 时不添加任一种认证头", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      choices: [{ message: { content: "结果" } }],
      ...responsesOutput([{ type: "output_text", text: "结果" }]),
      ...anthropicOutput([{ type: "text", text: "结果" }]),
    }));
    vi.stubGlobal("fetch", fetchMock);
    await requestPrompt({ ...input, protocol: id, apiKey: " " });
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty("Authorization");
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty("x-api-key");
  });
});

describe("第三方模型列表", () => {
  const modelOptions = { url: input.url, apiKey: input.apiKey };
  const models = (...ids: string[]) => ({ data: ids.map((id) => ({ id })) });

  it.each(PROTOCOLS)("$label 从基础路径及任一完整端点构造同前缀 /models", async ({ id }) => {
    const fetchMock = vi.fn().mockImplementation(() => jsonResponse(models("model-1")));
    vi.stubGlobal("fetch", fetchMock);
    for (const suffix of ["", "/models", ...PROTOCOLS.map((entry) => entry.path)]) {
      expect(await listModels({ ...modelOptions, protocol: id, url: `https://custom.example/api/service${suffix}/` }))
        .toEqual(["model-1"]);
      expect(fetchMock.mock.lastCall?.[0]).toBe("https://custom.example/api/service/models");
    }
    await listModels({ ...modelOptions, protocol: id, url: " https://custom.example/ " });
    expect(fetchMock.mock.lastCall?.[0]).toBe("https://custom.example/models");
    await listModels({ ...modelOptions, protocol: id, url: "http://127.0.0.1:11434/v1" });
    expect(fetchMock.mock.lastCall?.[0]).toBe("http://127.0.0.1:11434/v1/models");
    await listModels({ ...modelOptions, protocol: id, url: "https://custom.example/my-models" });
    expect(fetchMock.mock.lastCall?.[0]).toBe("https://custom.example/my-models/models");
  });

  it.each(PROTOCOLS)("$label 以 GET 和所选协议认证读取、保序去重", async ({ id }) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(models("model-b", "model-a", "model-b")));
    vi.stubGlobal("fetch", fetchMock);
    expect(await listModels({ ...modelOptions, protocol: id, apiKey: ` ${input.apiKey} ` }))
      .toEqual(["model-b", "model-a"]);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://custom.example/v1/models");
    expect(options).toMatchObject({ method: "GET", credentials: "omit", redirect: "error" });
    expect(options).not.toHaveProperty("body");
    expect(options.signal).toBeInstanceOf(AbortSignal);
    if (id === "anthropic-messages") {
      expect(options.headers).toMatchObject({
        "x-api-key": input.apiKey, "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      });
      expect(options.headers).not.toHaveProperty("Authorization");
    } else {
      expect(options.headers).toMatchObject({ Authorization: `Bearer ${input.apiKey}` });
      expect(options.headers).not.toHaveProperty("x-api-key");
      expect(options.headers).not.toHaveProperty("anthropic-version");
    }
  });

  it.each(PROTOCOLS)("$label 允许无密钥本地接口且不发送空认证头", async ({ id }) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(models("local-model")));
    vi.stubGlobal("fetch", fetchMock);
    await listModels({ url: input.url, protocol: id });
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty("Authorization");
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty("x-api-key");
  });

  it.each([
    "", "custom.example/v1", "file:///etc/passwd",
    "https://user:pass@custom.example/v1", "https://custom.example/v1?key=secret",
    "https://custom.example/v1#fragment", "https://custom.example/v1?",
    "https://custom.example/v1#", "https://custom.example/v\n1",
    "https://custom.example/path with spaces",
  ])("拒绝无效地址 %j，不发送请求", async (url) => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels({ ...modelOptions, url })).rejects.toThrow("API 地址");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("未知协议、非法密钥和超时配置在网络调用前报错", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels({ ...modelOptions, protocol: "automatic" })).rejects.toThrow("未知的 API 协议");
    for (const apiKey of [null, 42, "key\r\nsecret", "key\0secret", "key\tsecret", "中文密钥"]) {
      await expect(listModels({ ...modelOptions, apiKey: apiKey as string })).rejects.toThrow("API Key");
    }
    for (const timeoutMs of [0, -1, NaN, Infinity]) {
      await expect(listModels({ ...modelOptions, timeoutMs })).rejects.toThrow("超时时间");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    null, [], {}, { models: ["model"] }, { data: "model" }, { data: ["model"] },
    { data: [null] }, { data: [{}] }, { data: [{ id: 123 }] },
    { data: [{ id: "" }] }, { data: [{ id: "  " }] }, { data: [{ id: " model " }] },
    { data: [{ id: "model\nsecret" }] }, { data: [{ id: "valid" }, { id: null }] },
  ])("拒绝错误列表结构，不忽略无效条目 %#", async (data) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(data));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels(modelOptions)).rejects.toThrow("模型列表格式无效");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each(PROTOCOLS)("$label 空列表明确报错", async ({ id }) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(models())));
    await expect(listModels({ ...modelOptions, protocol: id })).rejects.toThrow("模型列表为空");
  });

  it.each([401, 403, 404, 429, 500])("HTTP %s 不重试且不泄漏服务端内容", async (status) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(`raw-error-${input.apiKey}`, { status }));
    vi.stubGlobal("fetch", fetchMock);
    const error = await listModels(modelOptions).catch((value: Error) => value) as Error;
    expect(error.message).toContain(`HTTP ${status}`);
    expect(error.message).not.toContain(input.apiKey);
    expect(error.message).not.toContain("raw-error");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("JSON、网络与接口错误保持脱敏，不改协议重试", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(`<html>raw-error-${input.apiKey}</html>`))
      .mockRejectedValueOnce(new Error(`raw-error-${input.apiKey}`))
      .mockResolvedValueOnce(jsonResponse({ ...models("valid"), error: { message: `raw-error-${input.apiKey}` } }))
      .mockResolvedValueOnce(jsonResponse({ ...models("valid"), type: "error", message: `raw-error-${input.apiKey}` }));
    vi.stubGlobal("fetch", fetchMock);
    for (const message of ["有效的 JSON", "跨域（CORS）", "接口返回错误", "接口返回错误"]) {
      const error = await listModels(modelOptions).catch((value: Error) => value) as Error;
      expect(error.message).toContain(message);
      expect(error.message).not.toContain(input.apiKey);
      expect(error.message).not.toContain("raw-error");
    }
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("Anthropic 依据 last_id 连续翻页、编码游标并跨页保序去重", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ ...models("model-a", "model/b+1"), has_more: true, last_id: "model/b+1" }))
      .mockResolvedValueOnce(jsonResponse({ ...models("model/b+1", "model-c"), has_more: true, last_id: "model-c" }))
      .mockResolvedValueOnce(jsonResponse({ ...models("model-d"), has_more: false, last_id: "model-d" }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await listModels({ ...modelOptions, protocol: "anthropic-messages" }))
      .toEqual(["model-a", "model/b+1", "model-c", "model-d"]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://custom.example/v1/models",
      "https://custom.example/v1/models?after_id=model%2Fb%2B1",
      "https://custom.example/v1/models?after_id=model-c",
    ]);
    expect(fetchMock.mock.calls[0][1].signal).toBe(fetchMock.mock.calls[2][1].signal);
    expect(fetchMock.mock.calls[2][1].headers["x-api-key"]).toBe(input.apiKey);
  });

  it.each([
    { ...models("a"), has_more: "true", last_id: "a" },
    { ...models("a"), has_more: null },
    { ...models("a"), has_more: true },
    { ...models("a"), has_more: true, last_id: "" },
    { ...models("a"), has_more: true, last_id: 7 },
    { ...models("a"), has_more: true, last_id: "wrong-model" },
    { ...models(), has_more: true, last_id: "a" },
  ])("Anthropic 拒绝无效分页元数据 %#", async (data) => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(data));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels({ ...modelOptions, protocol: "anthropic-messages" })).rejects.toThrow("模型列表分页格式无效");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    { ...models("a"), has_more: true, last_id: "a" },
    { ...models("b", "a"), has_more: true, last_id: "a" },
  ])("Anthropic 对重复游标或无新模型报错，不返回部分列表 %#", async (page) => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ ...models("a"), has_more: true, last_id: "a" }))
      .mockResolvedValueOnce(jsonResponse(page));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels({ ...modelOptions, protocol: "anthropic-messages" })).rejects.toThrow("分页未取得进展或出现循环");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("Anthropic 后续页结构错误也拒绝整个列表", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ ...models("a"), has_more: true, last_id: "a" }))
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: 7 }], has_more: false }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels({ ...modelOptions, protocol: "anthropic-messages" })).rejects.toThrow("模型列表格式无效");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(PROTOCOLS)("$label 支持取消、预取消且移除监听器", async ({ id }) => {
    const fetchMock = vi.fn((_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(new DOMException("secret", "AbortError")));
    }));
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    const removeListener = vi.spyOn(controller.signal, "removeEventListener");
    const assertion = expect(listModels({ ...modelOptions, protocol: id, signal: controller.signal }))
      .rejects.toThrow("已取消获取模型列表");
    controller.abort();
    await assertion;
    await expect(listModels({ ...modelOptions, protocol: id, signal: controller.signal }))
      .rejects.toThrow("已取消获取模型列表");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("Anthropic 取消后续页请求，不返回已获取模型", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ ...models("a"), has_more: true, last_id: "a" }))
      .mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        controller.abort();
      }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels({ ...modelOptions, protocol: "anthropic-messages", signal: controller.signal }))
      .rejects.toThrow("已取消获取模型列表");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("Anthropic 使用跨所有页的整体超时，清理计时器和取消监听器", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const removeListener = vi.spyOn(controller.signal, "removeEventListener");
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve(
        jsonResponse({ ...models("a"), has_more: true, last_id: "a" }),
      ), 20)))
      .mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }));
    vi.stubGlobal("fetch", fetchMock);
    const assertion = expect(listModels({
      ...modelOptions, protocol: "anthropic-messages", timeoutMs: 30, signal: controller.signal,
    })).rejects.toThrow("获取模型列表超时");
    await vi.advanceTimersByTimeAsync(20);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(10);
    await assertion;
    expect(fetchMock.mock.calls[1][1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("取消 JSON 解码后不返回成功结果或继续分页", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => {
      controller.abort();
      return { ...models("a"), has_more: true, last_id: "a" };
    } });
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels({ ...modelOptions, protocol: "anthropic-messages", signal: controller.signal }))
      .rejects.toThrow("已取消获取模型列表");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("成功与格式错误都会清理超时计时器", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse(models("a")))
      .mockResolvedValueOnce(jsonResponse({ data: [null] }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(listModels(modelOptions)).resolves.toEqual(["a"]);
    expect(vi.getTimerCount()).toBe(0);
    await expect(listModels(modelOptions)).rejects.toThrow("模型列表格式无效");
    expect(vi.getTimerCount()).toBe(0);
  });
});
