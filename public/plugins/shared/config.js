import {
  normalizeEndpoint,
  validateMaxOutputTokens,
  validateProtocol,
} from "./client.js";

// Keep the original key so existing installations can migrate on their next write.
const storageKey = "promptbox.plugin.ai-assistant.v1";
let current;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateName(name) {
  if (typeof name !== "string" || !name.trim()) {
    throw new Error("请填写配置名称。");
  }
  return name.trim();
}

function validateId(id) {
  if (typeof id !== "string" || !id.trim() || id !== id.trim()) {
    throw new Error("配置 ID 格式无效。");
  }
  return id;
}

function validateValues(config) {
  if (
    !isObject(config) ||
    typeof config.url !== "string" ||
    typeof config.model !== "string" ||
    typeof config.remember !== "boolean" ||
    (config.key !== undefined && typeof config.key !== "string")
  ) {
    throw new Error("接口配置字段格式无效。");
  }
  const protocol = validateProtocol(config.protocol);
  normalizeEndpoint(config.url, protocol);
  if (!config.model.trim()) throw new Error("请填写模型名称。");
  if (/[\r\n]/.test(config.key ?? "")) {
    throw new Error("API Key 格式不正确，不能包含换行。");
  }
  return {
    url: config.url.trim(),
    model: config.model.trim(),
    protocol,
    key: (config.key ?? "").trim(),
    remember: config.remember,
    maxOutputTokens: validateMaxOutputTokens(config.maxOutputTokens),
  };
}

function validateEnvelope(data) {
  if (
    !isObject(data) ||
    data.version !== 2 ||
    !Array.isArray(data.profiles) ||
    (data.activeId !== null && typeof data.activeId !== "string")
  ) {
    throw new Error("配置列表格式或版本无效。");
  }
  const ids = new Set();
  const names = new Set();
  const profiles = data.profiles.map((profile) => {
    if (
      !isObject(profile) ||
      typeof profile.protocol !== "string" ||
      !Object.hasOwn(profile, "maxOutputTokens") ||
      (profile.remember === true && typeof profile.key !== "string")
    ) {
      throw new Error("配置列表中的接口字段不完整。");
    }
    const id = validateId(profile.id);
    const name = validateName(profile.name);
    if (ids.has(id)) throw new Error("配置列表包含重复 ID。");
    if (names.has(name.toLowerCase())) {
      throw new Error("配置列表包含重复名称。");
    }
    ids.add(id);
    names.add(name.toLowerCase());
    const values = validateValues(profile);
    return { id, name, ...values, key: values.remember ? values.key : "" };
  });
  if (data.activeId !== null && !ids.has(data.activeId)) {
    throw new Error("当前配置 ID 不在配置列表中。");
  }
  return { activeId: data.activeId, profiles };
}

function readState() {
  if (current !== undefined) return current;
  let raw;
  try {
    raw = localStorage.getItem(storageKey);
  } catch {
    throw new Error("接口配置无法读取，请检查浏览器存储设置。");
  }
  if (raw === null) {
    current = { activeId: null, profiles: [] };
    return current;
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("已有接口配置无法读取：存储内容不是有效的 JSON。");
  }
  try {
    if (!isObject(data)) throw new Error("配置格式无效。");
    if (
      Object.hasOwn(data, "version") ||
      Object.hasOwn(data, "profiles") ||
      Object.hasOwn(data, "activeId")
    ) {
      current = validateEnvelope(data);
    } else {
      // Reading the old flat configuration is side-effect free.
      const values = validateValues({ ...data, maxOutputTokens: null });
      current = {
        activeId: "legacy-default",
        profiles: [
          {
            id: "legacy-default",
            name: "默认配置",
            ...values,
            key: values.remember ? values.key : "",
          },
        ],
      };
    }
  } catch (error) {
    throw new Error(`已有接口配置无法读取：${error.message}`);
  }
  return current;
}

function persist(next) {
  const envelope = {
    version: 2,
    activeId: next.activeId,
    profiles: next.profiles.map(({ key, ...profile }) => ({
      ...profile,
      ...(profile.remember ? { key } : {}),
    })),
  };
  try {
    localStorage.setItem(storageKey, JSON.stringify(envelope));
  } catch {
    throw new Error("接口配置保存失败，请检查浏览器存储设置。");
  }
  current = next;
  // Credentials stay in this module; the event contains no profile or secret.
  window.dispatchEvent(new Event("promptbox:ai-config-changed"));
}

function findProfile(state, id) {
  validateId(id);
  const profile = state.profiles.find((entry) => entry.id === id);
  if (!profile) throw new Error("配置不存在，请重新选择。");
  return profile;
}

function checkUniqueName(state, name, id) {
  if (
    state.profiles.some(
      (profile) =>
        profile.id !== id && profile.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    throw new Error("配置名称已存在，请使用不同的名称。");
  }
}

export function readConfig() {
  const state = readState();
  const profile = state.profiles.find((entry) => entry.id === state.activeId);
  return profile ? { ...profile } : null;
}

export function readProfiles() {
  const state = readState();
  return {
    activeId: state.activeId,
    profiles: state.profiles.map((profile) => ({ ...profile })),
  };
}

export function saveConfig(config) {
  const state = readState();
  if (!isObject(config)) throw new Error("接口配置字段格式无效。");
  const id = config.id === undefined ? state.activeId : config.id;
  const previous = id === null ? null : findProfile(state, id);
  const name = validateName(
    config.name === undefined ? previous?.name ?? "默认配置" : config.name,
  );
  checkUniqueName(state, name, previous?.id);
  const saved = {
    id: previous?.id ?? crypto.randomUUID(),
    name,
    ...validateValues(config),
  };
  const profiles = previous
    ? state.profiles.map((profile) =>
        profile.id === saved.id ? saved : profile,
      )
    : [...state.profiles, saved];
  persist({ activeId: saved.id, profiles });
  return { ...saved };
}

export function selectProfile(id) {
  const state = readState();
  if (id !== null) findProfile(state, id);
  persist({ ...state, activeId: id });
  return readConfig();
}

export function deleteProfile(id) {
  const state = readState();
  findProfile(state, id);
  persist({
    activeId: state.activeId === id ? null : state.activeId,
    profiles: state.profiles.filter((profile) => profile.id !== id),
  });
  return readProfiles();
}

export function renameProfile(id, name) {
  const state = readState();
  const previous = findProfile(state, id);
  const normalized = validateName(name);
  checkUniqueName(state, normalized, id);
  const renamed = { ...previous, name: normalized };
  persist({
    ...state,
    profiles: state.profiles.map((profile) =>
      profile.id === id ? renamed : profile,
    ),
  });
  return { ...renamed };
}
