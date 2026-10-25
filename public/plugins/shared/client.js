/** Explicit protocol adapters. All configuration belongs to the plugin. */
export const PROTOCOLS = Object.freeze([
  Object.freeze({
    id: "chat-completions",
    label: "Chat Completions",
    path: "/chat/completions",
  }),
  Object.freeze({ id: "responses", label: "Responses", path: "/responses" }),
  Object.freeze({
    id: "anthropic-messages",
    label: "Anthropic Messages",
    path: "/messages",
  }),
]);

export function validateProtocol(protocol = "chat-completions") {
  if (!PROTOCOLS.some((entry) => entry.id === protocol)) {
    throw new Error("未知的 API 协议，请选择支持的协议。");
  }
  return protocol;
}

/** @param {unknown} value @returns {number|null} */
export function validateMaxOutputTokens(value = null) {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error("最大输出 tokens 必须为正安全整数，留空时使用默认值。");
  }
  return value;
}

function parseEndpoint(input) {
  if (typeof input !== "string" || !input.trim()) {
    throw new Error("请填写第三方 API 地址。");
  }
  let endpoint;
  try {
    endpoint = new URL(input.trim());
  } catch {
    throw new Error(
      "API 地址格式不正确，请填写完整的 http:// 或 https:// 地址。",
    );
  }
  if (!/^https?:$/.test(endpoint.protocol)) {
    throw new Error("API 地址仅支持 http:// 或 https://。");
  }
  if (
    endpoint.username ||
    endpoint.password ||
    endpoint.href.includes("?") ||
    endpoint.href.includes("#")
  ) {
    throw new Error(
      "API 地址不能包含用户名、密码、查询参数或片段；密钥请填写到 API Key。",
    );
  }
  return endpoint;
}

export function normalizeEndpoint(input, protocol = "chat-completions") {
  validateProtocol(protocol);
  const endpoint = parseEndpoint(input);
  let path = endpoint.pathname.replace(/\/+$/, "");
  const current = PROTOCOLS.find((entry) => path.endsWith(entry.path));
  if (current) path = path.slice(0, -current.path.length);
  const selected = PROTOCOLS.find((entry) => entry.id === protocol);
  endpoint.pathname = `${path}${selected.path}`;
  return endpoint.href;
}

class RequestError extends Error {}

function requestHeaders(protocol, apiKey) {
  const headers = { "Content-Type": "application/json" };
  if (protocol === "anthropic-messages") {
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    if (apiKey.trim()) headers["x-api-key"] = apiKey.trim();
  } else if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
}

async function fetchJson(endpoint, options) {
  if (options.signal.aborted) throw new RequestError("请求已终止。");
  const response = await fetch(endpoint, {
    credentials: "omit",
    redirect: "error",
    ...options,
  });
  if (!response.ok) throw httpError(response.status);
  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (options.signal.aborted) throw error;
    throw new RequestError(
      "接口未返回有效的 JSON，请检查 API 地址和接口格式。",
    );
  }
  if (options.signal.aborted) throw new RequestError("请求已终止。");
  return data;
}

async function withRequest({ signal, timeoutMs, action }, run) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new Error("请求超时时间必须大于 0。");
  if (signal?.aborted) throw new Error(`已取消${action}。`);
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => {
    if (!controller.signal.aborted) {
      timedOut = true;
      controller.abort();
    }
  }, timeoutMs);
  try {
    return await run(controller.signal);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        timedOut
          ? `${action.trim()}超时，请稍后手动重试。`
          : `已取消${action}。`,
      );
    }
    if (error instanceof RequestError) throw error;
    throw new Error(
      "无法连接第三方接口，请检查 API 地址、网络及接口的跨域（CORS）设置。",
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

function httpError(status) {
  const messages = {
    400: "接口未接受请求，请检查模型名称及接口兼容格式。",
    401: "接口认证或客户端授权失败，请检查认证方式、API Key 及客户端访问授权。",
    403: "接口拒绝访问，请检查密钥权限及模型权限。",
    404: "未找到接口或模型，请检查 API 地址及模型名称。",
    408: "接口处理超时，请稍后手动重试。",
    413: "提示词超出接口允许的大小，请缩短后重试。",
    429: "接口请求受限或额度不足，请检查第三方服务的限额。",
  };
  const message =
    messages[status] ||
    (status >= 500
      ? "第三方接口暂时不可用，请稍后手动重试。"
      : "接口请求失败，请检查第三方服务的接口设置。");
  return new RequestError(`${message}（HTTP ${status}）`);
}

const SYSTEM_PROMPT =
  "你是提示词编辑助手。按照用户的处理要求修改原文，尽量保留原意、变量、括号、模型参数和权重语法。仅返回处理后的提示词正文，不附加解释或代码围栏。";
const TRUNCATED =
  "接口返回的内容被截断，请缩短输入或调整最大输出 tokens 后重试。";
const REFUSED = "第三方接口未提供处理结果，请调整处理要求后重试。";
const UNFINISHED = "接口未完成处理，请检查服务端状态后手动重试。";

function textResult(content, format) {
  if (typeof content !== "string" || !content.trim()) {
    throw new RequestError(`接口未返回有效文本，需要 ${format} 格式。`);
  }
  return content;
}

function blockText(blocks, type, format) {
  if (blocks.some((block) => block?.type === "refusal" || block?.refusal)) {
    throw new RequestError(REFUSED);
  }
  const parts = blocks.filter((block) => block?.type === type);
  if (parts.some((block) => typeof block.text !== "string")) {
    throw new RequestError(`接口未返回有效文本，需要 ${format} 格式。`);
  }
  return textResult(parts.map((block) => block.text).join(""), format);
}

function parseResult(data, protocol) {
  if (data?.error || data?.type === "error") {
    throw new RequestError("接口返回错误，请检查模型、协议及服务端状态。");
  }
  if (protocol === "responses") {
    if (data?.status === "incomplete" || data?.incomplete_details) {
      throw new RequestError(
        data?.incomplete_details?.reason === "content_filter"
          ? REFUSED
          : TRUNCATED,
      );
    }
    if (data?.status && data.status !== "completed") {
      throw new RequestError(UNFINISHED);
    }
    const messages = Array.isArray(data?.output)
      ? data.output.filter((item) => item?.type === "message")
      : [];
    for (const message of messages) {
      if (message.status === "incomplete") throw new RequestError(TRUNCATED);
      if (message.status && message.status !== "completed") {
        throw new RequestError(UNFINISHED);
      }
    }
    return blockText(
      messages.flatMap((item) =>
        Array.isArray(item.content) ? item.content : [],
      ),
      "output_text",
      "output[].content[type=output_text].text",
    );
  }
  if (protocol === "anthropic-messages") {
    if (
      ["max_tokens", "model_context_window_exceeded"].includes(
        data?.stop_reason,
      )
    ) {
      throw new RequestError(TRUNCATED);
    }
    if (data?.stop_reason === "refusal") throw new RequestError(REFUSED);
    if (
      data?.stop_reason &&
      !["end_turn", "stop_sequence"].includes(data.stop_reason)
    ) {
      throw new RequestError(UNFINISHED);
    }
    return blockText(
      Array.isArray(data?.content) ? data.content : [],
      "text",
      "content[].text",
    );
  }
  const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
  if (choice?.finish_reason === "length") throw new RequestError(TRUNCATED);
  if (choice?.finish_reason === "content_filter" || choice?.message?.refusal) {
    throw new RequestError(REFUSED);
  }
  return textResult(choice?.message?.content, "choices[0].message.content");
}

/**
 * @param {{url:string, model:string, apiKey?:string, source:string,
 * instruction:string, signal?:AbortSignal, timeoutMs?:number, protocol?:string,
 * maxOutputTokens?:number|null}} options
 * @returns {Promise<string>} The returned text is kept verbatim.
 */
export async function requestPrompt({
  url,
  model,
  apiKey = "",
  source,
  instruction,
  signal,
  timeoutMs = 90000,
  protocol = "chat-completions",
  maxOutputTokens = null,
}) {
  const endpoint = normalizeEndpoint(url, protocol);
  const outputLimit = validateMaxOutputTokens(maxOutputTokens);
  if (typeof model !== "string" || !model.trim())
    throw new Error("请填写模型名称。");
  if (typeof source !== "string" || !source.trim())
    throw new Error("请填写待处理的提示词。");
  if (typeof instruction !== "string" || !instruction.trim())
    throw new Error("请填写处理要求。");
  if (typeof apiKey !== "string" || /[\r\n]/.test(apiKey))
    throw new Error("API Key 格式不正确，不能包含换行。");
  const headers = requestHeaders(protocol, apiKey);
  const userText = `处理要求：\n${instruction}\n\n提示词原文：\n${source}`;
  const body = { model: model.trim(), stream: false };
  if (protocol === "anthropic-messages") {
    Object.assign(body, {
      max_tokens: outputLimit ?? 4096,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userText }],
    });
  } else {
    if (protocol === "responses") {
      Object.assign(body, {
        instructions: SYSTEM_PROMPT,
        input: userText,
        store: false,
      });
      if (outputLimit !== null) body.max_output_tokens = outputLimit;
    } else {
      body.messages = [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userText },
      ];
      if (outputLimit !== null) body.max_completion_tokens = outputLimit;
    }
  }

  return withRequest(
    { signal, timeoutMs, action: " AI 处理" },
    async (requestSignal) => {
      const data = await fetchJson(endpoint, {
        method: "POST",
        headers,
        signal: requestSignal,
        body: JSON.stringify(body),
      });
      return parseResult(data, protocol);
    },
  );
}

function modelIds(data, protocol) {
  if (data?.error || data?.type === "error") {
    throw new RequestError("接口返回错误，请检查模型、协议及服务端状态。");
  }
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    !Array.isArray(data.data) ||
    data.data.some(
      (model) =>
        !model ||
        typeof model !== "object" ||
        Array.isArray(model) ||
        typeof model.id !== "string" ||
        !model.id.trim() ||
        model.id !== model.id.trim() ||
        /[\u0000-\u001f\u007f]/.test(model.id),
    )
  ) {
    throw new RequestError("模型列表格式无效，需要 data[].id 为非空字符串。");
  }
  if (
    protocol === "anthropic-messages" &&
    data.has_more !== undefined &&
    typeof data.has_more !== "boolean"
  ) {
    throw new RequestError("模型列表分页格式无效，has_more 必须为布尔值。");
  }
  return data.data.map((model) => model.id);
}

/**
 * @param {{url:string, protocol?:string, apiKey?:string,
 * signal?:AbortSignal, timeoutMs?:number}} options
 * @returns {Promise<string[]>} Model IDs in server order, without duplicates.
 */
export async function listModels({
  url,
  protocol = "chat-completions",
  apiKey = "",
  signal,
  timeoutMs = 30000,
}) {
  validateProtocol(protocol);
  const endpoint = parseEndpoint(url);
  if (/[\u0000-\u0020\u007f]/.test(url.trim())) {
    throw new Error("API 地址格式不正确，不能包含空白或控制字符。");
  }
  if (typeof apiKey !== "string" || /[^\u0020-\u007e]/.test(apiKey)) {
    throw new Error("API Key 格式不正确，不能包含控制字符或非 ASCII 字符。");
  }
  let path = endpoint.pathname.replace(/\/+$/, "");
  const suffix = ["/models", ...PROTOCOLS.map((entry) => entry.path)].find(
    (value) => path.endsWith(value),
  );
  if (suffix) path = path.slice(0, -suffix.length);
  endpoint.pathname = `${path}/models`;
  const headers = requestHeaders(protocol, apiKey);
  return withRequest(
    { signal, timeoutMs, action: "获取模型列表" },
    async (requestSignal) => {
      const models = new Set();
      const cursors = new Set();
      while (true) {
        const data = await fetchJson(endpoint.href, {
          method: "GET",
          headers,
          signal: requestSignal,
        });
        const ids = modelIds(data, protocol);
        const previousSize = models.size;
        for (const id of ids) models.add(id);
        if (protocol !== "anthropic-messages" || !data.has_more) {
          if (!models.size) throw new RequestError("接口返回的模型列表为空。");
          return [...models];
        }
        if (
          typeof data.last_id !== "string" ||
          !data.last_id.trim() ||
          data.last_id !== ids.at(-1)
        ) {
          throw new RequestError("模型列表分页格式无效，缺少有效的 last_id。");
        }
        if (models.size === previousSize || cursors.has(data.last_id)) {
          throw new RequestError("模型列表分页未取得进展或出现循环。");
        }
        cursors.add(data.last_id);
        endpoint.searchParams.set("after_id", data.last_id);
      }
    },
  );
}
