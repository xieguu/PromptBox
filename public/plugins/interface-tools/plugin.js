/* PromptBox interface tools. Remove its script tag to disable this plugin. */
(async () => {
  "use strict";
  if (window.PromptBoxInterfaceToolsPlugin) return;
  const scriptURL = document.currentScript.src;
  const clientURL = new URL("../shared/client.js", scriptURL).href;
  const configURL = new URL("../shared/config.js", scriptURL).href;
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
  button.textContent = "接口工具";
  button.title = "获取模型、测试协议和保存接口配置";

  const dialog = document.createElement("dialog");
  dialog.className = "pbai pbtools";
  dialog.setAttribute("aria-labelledby", "pbtools-title");
  dialog.innerHTML = `
    <header class="pbai-header">
      <div><h2 id="pbtools-title">接口工具 <span>插件</span></h2><p>连接模型，为下一次灵感做好准备。</p></div>
      <button type="button" class="pbai-close" aria-label="关闭接口工具">×</button>
    </header>
    <div class="pbai-body">
      <details class="pbai-config" open>
        <summary>接口配置 <span data-config-summary>自定义 API 地址与模型</span></summary>
        <div class="pbai-fields">
          <div class="pbai-profile-grid">${profileMarkup}</div>
          <div class="pbai-form-grid">
            <label class="pbai-field-wide">API 地址<input data-field="url" type="url" autocomplete="off" spellcheck="false" placeholder="Base URL 或完整接口地址" /></label>
            <label>模型名称<input data-field="model" autocomplete="off" spellcheck="false" placeholder="填写或获取模型后选择" /></label>
            <label>API Key<input data-field="key" type="password" autocomplete="off" spellcheck="false" placeholder="无需密钥的接口可留空" /></label>
            <label>接口协议<select data-field="protocol"><option value="chat-completions">Chat Completions</option><option value="responses">Responses</option><option value="anthropic-messages">Anthropic Messages</option></select></label>
            <label>最大输出 tokens<input data-field="max-output-tokens" type="number" min="1" step="1" placeholder="留空使用默认值" /></label>
          </div>
          <select data-field="model-list" aria-label="可用模型" hidden></select>
          <div class="pbai-config-actions">
            <label class="pbai-checkbox"><input data-field="remember" type="checkbox" />在本机记住密钥</label>
            <div class="pbai-config-buttons">
              <button type="button" class="pbai-button" data-action="models">获取模型</button>
              <button type="button" class="pbai-button" data-action="probe">测试所有协议</button>
              <button type="button" class="pbai-button pbai-primary" data-action="config">保存配置</button>
            </div>
          </div>
          <p class="pbai-help">获取模型无需先填名称，选择后保存生效。测试发送 3 条短请求，通过后可点击「保留此协议」。输出留空使用接口默认值（Anthropic：4096）。</p>
          <section class="pbai-probe-results" aria-label="协议检测结果" aria-live="polite" hidden></section>
          <p class="pbai-help">密钥默认仅本页保留，勾选后记在此浏览器，不随备份导出。</p>
        </div>
      </details>
      <p class="pbai-status" role="status" aria-live="polite"></p>
      <p class="pbai-error" role="alert" hidden></p>
    </div>
    <footer class="pbai-footer">
      <button type="button" class="pbai-button" data-action="stop" hidden>停止</button>
      <p class="pbai-help">保存后，前往「AI 处理」使用。</p>
    </footer>`;
  document.body.append(dialog);

  const field = (name) => dialog.querySelector(`[data-field="${name}"]`);
  const action = (name) => dialog.querySelector(`[data-action="${name}"]`);
  const status = dialog.querySelector(".pbai-status");
  const error = dialog.querySelector(".pbai-error");
  const results = dialog.querySelector(".pbai-probe-results");
  let client;
  let configStore;
  let operation = null;
  let initialized = false;
  let disposed = false;
  let saving = false;
  let previousOverflow = "";
  let settingsReadError = "";
  let profiles;

  function showError(message) {
    error.textContent = message;
    error.hidden = !message;
  }

  function updateButtons() {
    const busy = operation !== null;
    for (const input of dialog.querySelectorAll("[data-field]"))
      input.disabled = busy || !initialized;
    for (const name of ["models", "probe", "config"])
      action(name).disabled = busy || !initialized;
    action("models").textContent =
      operation?.kind === "models" ? "获取中…" : "获取模型";
    action("probe").textContent =
      operation?.kind === "probe" ? "检测中…" : "测试所有协议";
    action("stop").hidden = !busy;
    for (const keep of dialog.querySelectorAll(".pbai-keep"))
      keep.disabled = busy || keep.dataset.passed !== "true";
    profiles?.setDisabled(busy || !initialized);
  }

  function readFields() {
    if (field("max-output-tokens").validity.badInput)
      throw new Error("请填写有效的最大输出 tokens。");
    return {
      ...profiles.identity(),
      url: field("url").value.trim(),
      model: field("model").value.trim(),
      protocol: field("protocol").value,
      key: field("key").value.trim(),
      remember: field("remember").checked,
      maxOutputTokens:
        field("max-output-tokens").value === ""
          ? null
          : Number(field("max-output-tokens").value),
    };
  }

  function applyFields(config) {
    field("url").value = config?.url ?? "";
    field("model").value = config?.model ?? "";
    field("protocol").value = config?.protocol ?? "chat-completions";
    field("key").value = config?.key ?? "";
    field("remember").checked = config?.remember ?? false;
    field("max-output-tokens").value = config?.maxOutputTokens ?? "";
    dialog.querySelector("[data-config-summary]").textContent = config
      ? `${config.name} · ${config.model}`
      : "自定义 API 地址与模型";
  }

  function clearModels() {
    field("model-list").replaceChildren();
    field("model-list").hidden = true;
  }

  function clearProbes() {
    results.replaceChildren();
    results.hidden = true;
  }

  function isCurrent(current) {
    return (
      !disposed && operation === current && !current.controller.signal.aborted
    );
  }

  function begin(kind) {
    const current = { kind, controller: new AbortController() };
    operation = current;
    showError("");
    status.textContent = "";
    updateButtons();
    return current;
  }

  function finish(current) {
    if (operation !== current) return;
    operation = null;
    if (!disposed) updateButtons();
  }

  function stop() {
    const current = operation;
    if (!current) return;
    operation = null;
    current.controller.abort();
    if (current.kind === "probe") {
      for (const outcome of results.querySelectorAll(".pbai-probe-outcome")) {
        if (outcome.dataset.state) continue;
        outcome.dataset.state = "error";
        outcome.textContent = "已取消";
      }
      status.textContent = "测试已停止，尚未更改所选协议。";
    } else {
      status.textContent = "获取模型已停止。";
    }
    if (!disposed) updateButtons();
  }

  function save(config = readFields()) {
    saving = true;
    let saved;
    try {
      saved = configStore.saveConfig(config);
    } finally {
      saving = false;
    }
    const previous = readFields();
    applyFields(saved);
    profiles.refresh();
    if (
      previous.url !== saved.url ||
      previous.protocol !== saved.protocol ||
      previous.key !== saved.key
    )
      clearModels();
    for (const row of results.querySelectorAll(".pbai-probe-row")) {
      const keep = row.querySelector(".pbai-keep");
      keep.textContent =
        row.dataset.protocol === saved.protocol &&
        keep.dataset.passed === "true"
          ? "已保留"
          : "保留此协议";
    }
    settingsReadError = "";
    return saved;
  }

  function readSavedConfig() {
    clearModels();
    clearProbes();
    status.textContent = "";
    try {
      applyFields(configStore.readConfig());
      profiles.refresh();
      settingsReadError = "";
      showError("");
    } catch (cause) {
      settingsReadError = cause.message;
      showError(settingsReadError);
    }
  }

  function onConfigChanged() {
    if (disposed || saving || !configStore) return;
    stop();
    readSavedConfig();
  }

  function open() {
    if (dialog.open || disposed) return;
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    if (settingsReadError) showError(settingsReadError);
    if (initialized) field("url").focus();
  }

  function close() {
    stop();
    dialog.close();
    document.body.style.overflow = previousOverflow;
    button.focus();
  }

  button.addEventListener("click", open);
  dialog.querySelector(".pbai-close").addEventListener("click", close);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  window.addEventListener("promptbox:ai-config-changed", onConfigChanged);

  for (const name of ["url", "model", "key", "max-output-tokens"]) {
    field(name).addEventListener("input", () => {
      clearProbes();
      if (name === "url" || name === "key") clearModels();
      status.textContent = "";
      showError("");
    });
  }
  field("protocol").addEventListener("change", () => {
    clearModels();
    status.textContent = "";
    showError("");
  });
  field("model-list").addEventListener("change", () => {
    const model = field("model-list").value;
    if (!model) return;
    field("model").value = model;
    clearProbes();
    showError("");
    status.textContent = `已填入模型 ${model}，尚未保存配置。`;
  });

  action("config").addEventListener("click", () => {
    if (operation || !initialized) return;
    showError("");
    try {
      save();
      status.textContent = "配置已保存，AI 处理将使用此配置。";
    } catch (cause) {
      showError(cause.message);
    }
  });

  action("models").addEventListener("click", async () => {
    if (operation || !initialized) return;
    const current = begin("models");
    clearModels();
    try {
      const config = readFields();
      const models = await client.listModels({
        url: config.url,
        protocol: config.protocol,
        apiKey: config.key,
        timeoutMs: 30000,
        signal: current.controller.signal,
      });
      if (!isCurrent(current)) return;
      if (!models.length) {
        showError(
          "接口未返回可用模型，请手动填写模型名称，或检查模型列表权限。",
        );
        return;
      }
      const placeholder = document.createElement("option");
      placeholder.value = "";
      placeholder.textContent = "请选择模型";
      const options = models.map((model) => {
        const option = document.createElement("option");
        option.value = model;
        option.textContent = model;
        return option;
      });
      field("model-list").replaceChildren(placeholder, ...options);
      field("model-list").hidden = false;
      status.textContent = `已获取 ${models.length} 个模型，请选择或手动填写模型名称。`;
    } catch (cause) {
      if (isCurrent(current)) showError(cause.message);
    } finally {
      finish(current);
    }
  });

  action("probe").addEventListener("click", async () => {
    if (operation || !initialized) return;
    const current = begin("probe");
    clearProbes();
    try {
      const config = readFields();
      client.normalizeEndpoint(config.url, config.protocol);
      client.validateMaxOutputTokens(config.maxOutputTokens);
      if (!config.model) throw new Error("请填写模型名称。");
      results.hidden = false;
      let passed = 0;
      await Promise.all(
        client.PROTOCOLS.map(async (protocol) => {
          const endpoint = client.normalizeEndpoint(config.url, protocol.id);
          const row = document.createElement("div");
          row.className = "pbai-probe-row";
          row.dataset.protocol = protocol.id;
          const info = document.createElement("div");
          info.className = "pbai-probe-info";
          const name = document.createElement("strong");
          name.textContent = protocol.label;
          const address = document.createElement("small");
          address.textContent = endpoint;
          const outcome = document.createElement("p");
          outcome.className = "pbai-probe-outcome";
          outcome.textContent = "检测中…";
          const keep = document.createElement("button");
          keep.type = "button";
          keep.className = "pbai-button pbai-keep";
          keep.textContent = "保留此协议";
          keep.setAttribute("aria-label", `保留 ${protocol.label}`);
          keep.disabled = true;
          keep.addEventListener("click", () => {
            if (operation || keep.dataset.passed !== "true") return;
            showError("");
            try {
              save({ ...readFields(), url: endpoint, protocol: protocol.id });
              status.textContent = `已保存 ${protocol.label}，后续处理只使用此协议。`;
            } catch (cause) {
              showError(cause.message);
            }
          });
          info.append(name, address, outcome);
          row.append(info, keep);
          results.append(row);
          const started = performance.now();
          try {
            await client.requestPrompt({
              url: config.url,
              model: config.model,
              apiKey: config.key,
              maxOutputTokens: config.maxOutputTokens,
              protocol: protocol.id,
              source: "连接测试",
              instruction: "仅回复 OK。",
              timeoutMs: 30000,
              signal: current.controller.signal,
            });
            if (!isCurrent(current)) return;
            passed++;
            outcome.textContent = `成功 · ${Math.round(performance.now() - started)} ms · 已收到有效文本`;
            outcome.dataset.state = "success";
            keep.dataset.passed = "true";
          } catch (cause) {
            if (!isCurrent(current)) return;
            outcome.textContent = `失败 · ${Math.round(performance.now() - started)} ms · ${cause.message}`;
            outcome.dataset.state = "error";
          }
        }),
      );
      if (isCurrent(current))
        status.textContent = `测试完成，${passed} / ${client.PROTOCOLS.length} 种协议通过。${passed ? "请选择并保留需要使用的协议。" : "请根据上方错误检查接口配置。"}`;
    } catch (cause) {
      if (isCurrent(current)) showError(cause.message);
    } finally {
      finish(current);
    }
  });
  action("stop").addEventListener("click", stop);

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
    observer.observe(document.getElementById("root") || document.body, {
      childList: true,
      subtree: true,
    });

  window.PromptBoxInterfaceToolsPlugin = {
    id: "interface-tools",
    version: "1.2.0",
    uninstall() {
      disposed = true;
      stop();
      profiles?.dispose();
      observer.disconnect();
      window.removeEventListener(
        "promptbox:ai-config-changed",
        onConfigChanged,
      );
      if (dialog.open) {
        dialog.close();
        document.body.style.overflow = previousOverflow;
      }
      button.remove();
      dialog.remove();
      style.remove();
      delete window.PromptBoxInterfaceToolsPlugin;
    },
  };

  updateButtons();
  Promise.all([import(clientURL), import(configURL)])
    .then(([clientModule, configModule]) => {
      if (disposed) return;
      client = clientModule;
      configStore = configModule;
      profiles = createProfileControls({
        dialog,
        store: configStore,
        onDraft: () => {
          applyFields(null);
          clearModels();
          clearProbes();
        },
        isBusy: () => operation !== null || !initialized,
        onError: showError,
        onStatus: (message) => {
          status.textContent = message;
        },
      });
      readSavedConfig();
      initialized = true;
      updateButtons();
    })
    .catch((cause) => {
      if (!disposed) showError(`接口工具加载失败：${cause.message}`);
    });
})();
