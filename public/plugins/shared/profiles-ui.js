export const profileMarkup = `
  <label class="pbai-profile-picker">已保存配置<select data-field="profile"><option value="">未保存的新配置</option></select></label>
  <label class="pbai-profile-name">名称<input data-field="name" value="默认配置" autocomplete="off" placeholder="例如：日常写作" /></label>
  <div class="pbai-config-buttons pbai-profile-actions">
    <button type="button" class="pbai-button" data-action="profile-new">新建配置</button>
    <button type="button" class="pbai-button" data-action="profile-copy">另存为</button>
    <button type="button" class="pbai-button pbai-danger" data-action="profile-delete" disabled>删除配置</button>
  </div>`;

// Only configuration fields belong here; prompt drafts remain in their plugin.
export function createProfileControls({
  dialog,
  store,
  onDraft,
  isBusy,
  onError,
  onStatus,
}) {
  const field = (name) => dialog.querySelector(`[data-field="${name}"]`);
  const action = (name) =>
    dialog.querySelector(`[data-action="profile-${name}"]`);
  const events = new AbortController();
  let draftId = null;
  let baseline = "";
  function snapshot() {
    return JSON.stringify(
      [
        "url",
        "model",
        "protocol",
        "key",
        "remember",
        "max-output-tokens",
        "name",
      ].map((name) => {
        const input = field(name);
        return name === "remember" ? input.checked : input.value;
      }),
    );
  }
  function confirmSwitch() {
    return (
      snapshot() === baseline ||
      window.confirm("当前配置有未保存的修改，是否放弃修改并切换？")
    );
  }
  function setDisabled(busy) {
    field("profile").disabled = busy;
    field("name").disabled = busy;
    action("new").disabled = busy;
    action("copy").disabled = busy;
    action("delete").disabled = busy || !draftId;
  }
  function refresh() {
    const { activeId, profiles } = store.readProfiles();
    const selected = profiles.find((profile) => profile.id === activeId);
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "未保存的新配置";
    field("profile").replaceChildren(
      empty,
      ...profiles.map((profile) => {
        const option = document.createElement("option");
        option.value = profile.id;
        option.textContent = profile.name;
        return option;
      }),
    );
    draftId = activeId;
    field("profile").value = activeId ?? "";
    field("name").value = selected?.name ?? "默认配置";
    baseline = snapshot();
    setDisabled(isBusy());
  }
  field("profile").addEventListener(
    "change",
    () => {
      const id = field("profile").value || null;
      if (isBusy() || !confirmSwitch()) {
        field("profile").value = draftId ?? "";
        return;
      }
      try {
        store.selectProfile(id);
        onError("");
        onStatus(id ? "已切换配置。" : "当前未选择已保存配置。");
      } catch (cause) {
        field("profile").value = draftId ?? "";
        onError(cause.message);
      }
    },
    { signal: events.signal },
  );
  action("new").addEventListener(
    "click",
    () => {
      if (isBusy() || !confirmSwitch()) return;
      draftId = null;
      field("profile").value = "";
      field("name").value = "";
      onDraft();
      baseline = snapshot();
      setDisabled(false);
      onError("");
      onStatus("请填写新配置并保存，已有配置保持不变。");
      field("name").focus();
    },
    { signal: events.signal },
  );
  action("copy").addEventListener(
    "click",
    () => {
      if (isBusy()) return;
      draftId = null;
      field("profile").value = "";
      field("name").value = `${field("name").value.trim() || "配置"} 副本`;
      setDisabled(false);
      onError("");
      onStatus("已准备配置副本，请命名并保存。");
      field("name").focus();
      field("name").select();
    },
    { signal: events.signal },
  );
  action("delete").addEventListener(
    "click",
    () => {
      if (isBusy() || !draftId) return;
      const profile = store
        .readProfiles()
        .profiles.find((item) => item.id === draftId);
      if (
        !window.confirm(`删除配置「${profile.name}」？此操作不会删除提示词。`)
      )
        return;
      try {
        store.deleteProfile(draftId);
        onError("");
        onStatus("配置已删除，请手动选择其他配置或新建。");
      } catch (cause) {
        onError(cause.message);
      }
    },
    { signal: events.signal },
  );
  return {
    identity: () => ({ id: draftId, name: field("name").value.trim() }),
    refresh,
    setDisabled,
    dispose: () => events.abort(),
  };
}
