/* PromptBox AI 插件。移除 index.html 中对应 script 即可停用。 */
(async () => {
  "use strict";
  if (window.PromptBoxAIPlugin) return;
  const scriptURL = document.currentScript.src;
  const clientURL = new URL("../shared/client.js", scriptURL).href;
  const settings = await import(new URL("../shared/config.js", scriptURL).href);
  const { profileMarkup, createProfileControls } = await import(
    new URL("../shared/profiles-ui.js", scriptURL).href
  );
  const style = document.createElement("link");
  style.rel = "stylesheet";
  style.href = new URL("../shared/ui.css", scriptURL).href;
  document.head.append(style);

  const button = document.createElement("button");
  button.className = "btn";
  button.type = "button";
  button.textContent = "AI 处理";
  button.title = "使用自定义第三方接口处理提示词";

  const dialog = document.createElement("dialog");
  dialog.className = "pbai";
  dialog.setAttribute("aria-labelledby", "pbai-title");
  dialog.innerHTML = `
    <header class="pbai-header">
      <div><h2 id="pbai-title">AI 处理 <span>插件</span></h2><p>用自己的模型，让灵感更清晰。</p></div>
      <button type="button" class="pbai-close" aria-label="关闭 AI 插件">×</button>
    </header>
    <div class="pbai-body">
      <details class="pbai-config" open>
        <summary>接口配置 <span data-config-summary>自定义 API 地址与模型</span></summary>
        <div class="pbai-fields">
          <div class="pbai-profile-grid">${profileMarkup}</div>
          <div class="pbai-form-grid">
            <label class="pbai-field-wide">API 地址<input data-field="url" type="url" autocomplete="off" spellcheck="false" placeholder="Base URL 或完整接口地址" /></label>
            <label>模型名称<input data-field="model" autocomplete="off" spellcheck="false" placeholder="服务商提供的模型名称" /></label>
            <label>API Key<input data-field="key" type="password" autocomplete="off" spellcheck="false" placeholder="无需密钥时留空" /></label>
            <label>接口协议<select data-field="protocol"><option value="chat-completions">Chat Completions</option><option value="responses">Responses</option><option value="anthropic-messages">Anthropic Messages</option></select></label>
            <label>最大输出 tokens<input data-field="max-output-tokens" type="number" min="1" step="1" placeholder="留空使用默认值" /></label>
          </div>
          <div class="pbai-config-actions">
            <label class="pbai-checkbox"><input data-field="remember" type="checkbox" />在本机记住密钥</label>
            <button type="button" class="pbai-button" data-action="config">保存配置</button>
          </div>
          <p class="pbai-help">与「接口工具」共用配置。输出留空时使用接口默认值（Anthropic：4096）；密钥默认仅本页保留，勾选后记在此浏览器，不随备份导出。</p>
        </div>
      </details>
      <label class="pbai-instruction">处理要求<textarea data-field="instruction" rows="2" placeholder="例如：翻译成英文，保留权重参数。">在保留原意和模型参数的基础上，优化表达，让提示词更清晰、具体。只返回处理后的提示词。</textarea></label>
      <div class="pbai-compare">
        <label>原始提示词<textarea data-field="source" rows="10" spellcheck="false" placeholder="粘贴需要处理的提示词…"></textarea></label>
        <label>处理结果 <span>可手动修改</span><textarea data-field="result" rows="10" spellcheck="false" placeholder="等待灵感回信，原文会保留。"></textarea></label>
      </div>
      <p class="pbai-help">仅发送这里的原文与处理要求。</p>
      <p class="pbai-status" role="status" aria-live="polite"></p>
      <p class="pbai-error" role="alert" hidden></p>
    </div>
    <footer class="pbai-footer">
      <button type="button" class="pbai-button pbai-primary" data-action="run">开始处理</button>
      <button type="button" class="pbai-button" data-action="stop" hidden>停止</button>
      <div class="pbai-spacer"></div>
      <button type="button" class="pbai-button" data-action="copy" disabled>复制结果</button>
      <button type="button" class="pbai-button" data-action="save" disabled>保存到提示词库</button>
    </footer>`;
  document.body.append(dialog);

  const field = (name) => dialog.querySelector(`[data-field="${name}"]`);
  const action = (name) => dialog.querySelector(`[data-action="${name}"]`);
  const status = dialog.querySelector(".pbai-status");
  const error = dialog.querySelector(".pbai-error");
  let controller = null;
  let configPending = false;
  let disposed = false;
  let previousOverflow = "";
  let settingsReadError = "";
  const profiles = createProfileControls({
    dialog,
    store: settings,
    onDraft: () => applyConfig(null),
    isBusy: () => controller !== null,
    onError: showError,
    onStatus: (message) => {
      status.textContent = message;
    },
  });

  function applyConfig(config) {
    for (const name of ["url", "model", "key"])
      field(name).value = config?.[name] ?? "";
    field("protocol").value = config?.protocol ?? "chat-completions";
    field("remember").checked = config?.remember ?? false;
    field("max-output-tokens").value = config?.maxOutputTokens ?? "";
    dialog.querySelector("[data-config-summary]").textContent = config
      ? `${config.name} · ${config.model}`
      : "自定义 API 地址与模型";
    if (!config) dialog.querySelector("details").open = true;
  }

  function loadConfig() {
    try {
      const config = settings.readConfig();
      applyConfig(config);
      profiles.refresh();
      settingsReadError = "";
    } catch (cause) {
      settingsReadError = cause.message;
      showError(settingsReadError);
    }
  }
  loadConfig();
  if (field("url").value && field("model").value)
    dialog.querySelector("details").open = false;
  const configChanged = () => {
    if (controller) configPending = true;
    else loadConfig();
  };
  window.addEventListener("promptbox:ai-config-changed", configChanged);

  function showError(message) {
    error.textContent = message;
    error.hidden = !message;
  }
  function updateButtons() {
    const busy = controller !== null;
    action("run").disabled = busy;
    action("run").textContent = busy ? "正在处理…" : "开始处理";
    action("stop").hidden = !busy;
    action("config").disabled = busy;
    for (const name of [
      "source",
      "instruction",
      "url",
      "model",
      "protocol",
      "key",
      "remember",
      "result",
      "max-output-tokens",
    ])
      field(name).disabled = busy;
    const empty = !field("result").value.trim();
    action("copy").disabled = busy || empty;
    action("save").disabled = busy || empty;
    profiles.setDisabled(busy);
  }
  async function readConfig() {
    const { normalizeEndpoint, validateMaxOutputTokens } = await import(
      clientURL
    );
    const url = field("url").value.trim();
    const protocol = field("protocol").value;
    normalizeEndpoint(url, protocol);
    const model = field("model").value.trim();
    if (!model) throw new Error("请填写模型名称。");
    if (field("max-output-tokens").validity.badInput)
      throw new Error("请填写有效的最大输出 tokens。");
    const maxOutputTokens = validateMaxOutputTokens(
      field("max-output-tokens").value === ""
        ? null
        : Number(field("max-output-tokens").value),
    );
    return {
      ...profiles.identity(),
      url,
      model,
      protocol,
      apiKey: field("key").value.trim(),
      maxOutputTokens,
    };
  }
  async function saveConfig() {
    const config = await readConfig();
    settings.saveConfig({
      ...profiles.identity(),
      url: config.url,
      model: config.model,
      protocol: config.protocol,
      key: config.apiKey,
      remember: field("remember").checked,
      maxOutputTokens: config.maxOutputTokens,
    });
    settingsReadError = "";
    return config;
  }

  function open() {
    if (dialog.open) return;
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    if (settingsReadError) showError(settingsReadError);
    if (!field("url").value) field("url").focus();
    else field("source").focus();
  }
  function close() {
    controller?.abort();
    dialog.close();
    document.body.style.overflow = previousOverflow;
    button.focus();
    // Keep drafts in this plugin instance when the window is reopened.
  }
  button.addEventListener("click", open);
  dialog.querySelector(".pbai-close").addEventListener("click", close);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  field("result").addEventListener("input", updateButtons);
  action("config").addEventListener("click", async () => {
    showError("");
    try {
      await saveConfig();
      status.textContent = "配置已保存。";
    } catch (cause) {
      showError(cause.message);
    }
  });
  action("run").addEventListener("click", async () => {
    if (controller) return;
    showError("");
    status.textContent = "";
    if (!field("source").value.trim()) {
      showError("请先输入原始提示词。");
      return;
    }
    if (!field("instruction").value.trim()) {
      showError("请填写处理要求。");
      return;
    }
    if (
      field("result").value &&
      !window.confirm("重新处理会替换右侧结果，是否继续？")
    )
      return;
    controller = new AbortController();
    const current = controller;
    updateButtons();
    try {
      const config = await saveConfig();
      const { requestPrompt } = await import(clientURL);
      if (current.signal.aborted) return;
      const result = await requestPrompt({
        ...config,
        source: field("source").value,
        instruction: field("instruction").value,
        signal: current.signal,
      });
      if (disposed || current.signal.aborted) return;
      field("result").value = result;
      status.textContent = "处理完成。检查结果后可复制或保存为新提示词。";
    } catch (cause) {
      if (!disposed) {
        if (current.signal.aborted)
          status.textContent = "已停止，原文和已有结果保留。";
        else showError(cause.message);
      }
    } finally {
      controller = null;
      if (!disposed) {
        if (configPending) {
          configPending = false;
          loadConfig();
        }
        updateButtons();
      }
    }
  });
  action("stop").addEventListener("click", () => controller?.abort());
  action("copy").addEventListener("click", async () => {
    showError("");
    try {
      await navigator.clipboard.writeText(field("result").value);
      status.textContent = "结果已复制。";
    } catch {
      field("result").focus();
      field("result").select();
      showError("剪贴板访问失败，已选中结果，请按 Ctrl+C 手动复制。");
    }
  });
  action("save").addEventListener("click", () => {
    const content = field("result").value;
    if (!content.trim() || controller) return;
    close();
    window.dispatchEvent(
      new CustomEvent("promptbox:create-prompt", { detail: content }),
    );
  });

  function mount() {
    const slot = document.getElementById("promptbox-plugin-toolbar");
    if (!slot) return false;
    slot.append(button);
    return true;
  }
  const observer = new MutationObserver(() => {
    if (mount()) observer.disconnect();
  });
  if (!mount())
    observer.observe(document.getElementById("root"), {
      childList: true,
      subtree: true,
    });
  window.PromptBoxAIPlugin = {
    id: "ai-assistant",
    version: "1.4.0",
    uninstall() {
      disposed = true;
      controller?.abort();
      profiles.dispose();
      observer.disconnect();
      window.removeEventListener("promptbox:ai-config-changed", configChanged);
      if (dialog.open) {
        dialog.close();
        document.body.style.overflow = previousOverflow;
      }
      button.remove();
      dialog.remove();
      style.remove();
      delete window.PromptBoxAIPlugin;
    },
  };
})();
