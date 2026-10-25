import { afterEach, beforeEach, expect, it, vi } from "vitest";

const storageKey = "promptbox.plugin.ai-assistant.v1";
let entries: Map<string, string>;
let events: EventTarget;
beforeEach(() => {
  vi.resetModules();
  entries = new Map();
  events = new EventTarget();
  vi.stubGlobal("window", events);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());
const config = {
  url: "https://models.example.test/v1",
  model: "custom-model",
  protocol: "responses",
  key: "test-secret",
  remember: false,
  maxOutputTokens: null,
};
const storedProfile = {
  ...config,
  id: "stored-profile",
  name: "Stored",
};
const storedEnvelope = {
  version: 2,
  activeId: storedProfile.id,
  profiles: [storedProfile],
};

it("starts with no profiles and creates the default profile for the legacy save API", async () => {
  const settings = await import("../public/plugins/shared/config.js");
  expect(settings.readConfig()).toBeNull();
  expect(settings.readProfiles()).toEqual({ activeId: null, profiles: [] });
  const saved = settings.saveConfig(config);
  expect(saved).toEqual({ ...config, id: expect.any(String), name: "默认配置" });
  expect(settings.readConfig()).toEqual(saved);
  expect(JSON.parse(entries.get(storageKey)!)).toEqual({
    version: 2,
    activeId: saved.id,
    profiles: [{ ...saved, key: undefined }],
  });
});

it("shares a transient key without persisting it, leaking it in events, or exposing mutable state", async () => {
  const settings = await import("../public/plugins/shared/config.js");
  const changes: Event[] = [];
  events.addEventListener("promptbox:ai-config-changed", (event) =>
    changes.push(event),
  );
  const saved = settings.saveConfig(config);
  expect(settings.readConfig()).toEqual(saved);
  expect(entries.get(storageKey)).not.toContain(config.key);
  expect(changes).toHaveLength(1);
  expect(changes[0]).not.toHaveProperty("detail");
  saved.key = "changed return value";
  const copy = settings.readConfig()!;
  copy.key = "changed read value";
  const list = settings.readProfiles();
  list.profiles[0].key = "changed list value";
  list.profiles.splice(0);
  list.activeId = null;
  expect(settings.readConfig()!.key).toBe(config.key);
  expect(settings.readProfiles().profiles).toHaveLength(1);
  vi.resetModules();
  expect(
    (await import("../public/plugins/shared/config.js")).readConfig()!.key,
  ).toBe("");
});

it("keeps each profile's key, protocol, model and token limit independent through switching and reload", async () => {
  let settings = await import("../public/plugins/shared/config.js");
  const transient = settings.saveConfig({ ...config, id: null, name: "Transient" });
  const remembered = settings.saveConfig({
    ...config,
    id: null,
    name: "Remembered",
    key: "remembered-secret",
    model: "second-model",
    protocol: "anthropic-messages",
    maxOutputTokens: 8192,
    remember: true,
  });
  settings.selectProfile(transient.id);
  expect(settings.readConfig()).toEqual(transient);
  settings.selectProfile(remembered.id);
  expect(settings.readConfig()).toEqual(remembered);
  const raw = entries.get(storageKey)!;
  expect(raw).not.toContain(transient.key);
  expect(raw).toContain(remembered.key);
  vi.resetModules();
  settings = await import("../public/plugins/shared/config.js");
  expect(settings.readConfig()).toEqual(remembered);
  settings.selectProfile(transient.id);
  expect(settings.readConfig()).toEqual({ ...transient, key: "" });
  settings.selectProfile(remembered.id);
  settings.saveConfig({ ...remembered, remember: false });
  expect(entries.get(storageKey)).not.toContain(remembered.key);
  expect(settings.readConfig()!.key).toBe(remembered.key);
  vi.resetModules();
  settings = await import("../public/plugins/shared/config.js");
  expect(settings.readConfig()!.key).toBe("");
  expect(settings.readProfiles().profiles.every((profile) => profile.key === "")).toBe(true);
});

it("creates, edits, renames, deselects and deletes only the intended profiles", async () => {
  const settings = await import("../public/plugins/shared/config.js");
  const first = settings.saveConfig({ ...config, id: null, name: "  First  " });
  const second = settings.saveConfig({ ...config, id: null, name: "Second" });
  expect(first.name).toBe("First");
  const edited = settings.saveConfig({ ...config, id: first.id, model: "edited" });
  expect(edited).toEqual({ ...first, model: "edited" });
  expect(settings.readConfig()).toEqual(edited);
  settings.renameProfile(second.id, "  Renamed  ");
  expect(settings.readConfig()).toEqual(edited);
  expect(settings.readProfiles().profiles[1]).toEqual({ ...second, name: "Renamed" });
  const legacyUpdate = settings.saveConfig({ ...config, model: "compatibility" });
  expect(legacyUpdate.id).toBe(first.id);
  expect(legacyUpdate.name).toBe("First");
  expect(settings.readProfiles().profiles).toHaveLength(2);
  settings.selectProfile(null);
  expect(settings.readConfig()).toBeNull();
  settings.selectProfile(first.id);
  settings.deleteProfile(first.id);
  expect(settings.readConfig()).toBeNull();
  expect(settings.readProfiles()).toEqual({
    activeId: null,
    profiles: [{ ...second, name: "Renamed" }],
  });
  vi.resetModules();
  const reloaded = await import("../public/plugins/shared/config.js");
  expect(reloaded.readConfig()).toBeNull();
  reloaded.selectProfile(second.id);
  const third = reloaded.saveConfig({ ...config, id: null, name: "Third" });
  reloaded.deleteProfile(second.id);
  expect(reloaded.readConfig()).toEqual(third);
  expect(reloaded.readProfiles().profiles).toEqual([third]);
});

it("notifies without payload only after each successful mutation is readable and persisted", async () => {
  const settings = await import("../public/plugins/shared/config.js");
  const listener = vi.fn((event: Event) => {
    expect(event).not.toHaveProperty("detail");
    const stored = JSON.parse(entries.get(storageKey)!);
    const state = settings.readProfiles();
    expect(stored.activeId).toBe(state.activeId);
    expect(stored.profiles.map((profile) => profile.name)).toEqual(
      state.profiles.map((profile) => profile.name),
    );
  });
  events.addEventListener("promptbox:ai-config-changed", listener);
  const first = settings.saveConfig({ ...config, name: "First" });
  const second = settings.saveConfig({ ...config, id: null, name: "Second" });
  settings.renameProfile(first.id, "Renamed");
  settings.selectProfile(first.id);
  settings.deleteProfile(second.id);
  settings.selectProfile(null);
  expect(listener).toHaveBeenCalledTimes(6);
});

it("rejects duplicate and blank names, unknown IDs and invalid limits without changing storage or emitting events", async () => {
  const settings = await import("../public/plugins/shared/config.js");
  const first = settings.saveConfig({ ...config, name: "First" });
  const second = settings.saveConfig({ ...config, id: null, name: "Second" });
  const previous = settings.readProfiles();
  const raw = entries.get(storageKey);
  const listener = vi.fn();
  events.addEventListener("promptbox:ai-config-changed", listener);
  const invalid = [
    () => settings.saveConfig({ ...config, id: null, name: " fIrSt " }),
    () => settings.saveConfig({ ...config, id: first.id, name: "SECOND" }),
    () => settings.renameProfile(second.id, "first"),
    () => settings.saveConfig({ ...config, name: "  " }),
    () => settings.renameProfile(first.id, "  "),
    () => settings.saveConfig({ ...config, id: "missing", name: "New" }),
    () => settings.selectProfile("missing"),
    () => settings.deleteProfile("missing"),
    () => settings.renameProfile("missing", "New"),
    () => settings.saveConfig({ ...config, maxOutputTokens: 0 }),
    () => settings.saveConfig({ ...config, maxOutputTokens: -1 }),
    () => settings.saveConfig({ ...config, maxOutputTokens: 1.5 }),
    () => settings.saveConfig({ ...config, maxOutputTokens: "100" }),
  ];
  for (const operation of invalid) expect(operation).toThrow();
  expect(settings.readProfiles()).toEqual(previous);
  expect(entries.get(storageKey)).toBe(raw);
  expect(listener).not.toHaveBeenCalled();
});

it.each([true, false])("reads legacy remember=%s without rewriting it, then migrates on mutation", async (remember) => {
  const old = JSON.stringify({
    url: config.url,
    model: config.model,
    remember,
    key: config.key,
  });
  entries.set(storageKey, old);
  const settings = await import("../public/plugins/shared/config.js");
  const legacy = {
    ...config,
    id: "legacy-default",
    name: "默认配置",
    protocol: "chat-completions",
    remember,
    key: remember ? config.key : "",
  };
  expect(settings.readConfig()).toEqual(legacy);
  expect(settings.readProfiles()).toEqual({ activeId: legacy.id, profiles: [legacy] });
  expect(entries.get(storageKey)).toBe(old);
  settings.renameProfile(legacy.id, "Migrated");
  expect(JSON.parse(entries.get(storageKey)!)).toEqual({
    version: 2,
    activeId: legacy.id,
    profiles: [{ ...legacy, name: "Migrated", key: remember ? config.key : undefined }],
  });
});

it("preserves a legacy explicit protocol and omits old transient keys when migrating alongside a new profile", async () => {
  entries.set(storageKey, JSON.stringify(config));
  const settings = await import("../public/plugins/shared/config.js");
  expect(settings.readConfig()).toMatchObject({
    id: "legacy-default",
    protocol: "responses",
    key: "",
    maxOutputTokens: null,
  });
  const second = settings.saveConfig({ ...config, id: null, name: "Second" });
  const stored = JSON.parse(entries.get(storageKey)!);
  expect(stored.version).toBe(2);
  expect(stored.activeId).toBe(second.id);
  expect(stored.profiles).toHaveLength(2);
  expect(stored.profiles.every((profile) => !("key" in profile))).toBe(true);
});

it("keeps an empty store empty when its first save fails", async () => {
  const settings = await import("../public/plugins/shared/config.js");
  vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  expect(() => settings.saveConfig(config)).toThrow("保存失败");
  expect(settings.readConfig()).toBeNull();
  expect(settings.readProfiles()).toEqual({ activeId: null, profiles: [] });
  expect(entries.has(storageKey)).toBe(false);
});

it("failed persistence leaves all profiles, active selection and keys intact and emits no change", async () => {
  const settings = await import("../public/plugins/shared/config.js");
  const first = settings.saveConfig({ ...config, name: "First", remember: true });
  const second = settings.saveConfig({ ...config, id: null, name: "Second" });
  const previous = settings.readProfiles();
  const raw = entries.get(storageKey);
  const listener = vi.fn();
  events.addEventListener("promptbox:ai-config-changed", listener);
  vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  const mutations = [
    () => settings.saveConfig({ ...config, id: null, name: "Third" }),
    () => settings.saveConfig({ ...first, key: "replacement", remember: false }),
    () => settings.selectProfile(first.id),
    () => settings.selectProfile(null),
    () => settings.deleteProfile(second.id),
    () => settings.renameProfile(second.id, "Changed"),
  ];
  for (const mutate of mutations) {
    expect(mutate).toThrow("保存失败");
    expect(settings.readProfiles()).toEqual(previous);
    expect(settings.readConfig()).toEqual(second);
    expect(entries.get(storageKey)).toBe(raw);
  }
  expect(listener).not.toHaveBeenCalled();
});

it.each([
  "invalid JSON",
  "",
  "null",
  "[]",
  JSON.stringify({ ...config, version: 3 }),
  JSON.stringify({ ...config, version: 2 }),
  JSON.stringify({ ...config, activeId: null, profiles: [] }),
  JSON.stringify({ ...storedEnvelope, profiles: {} }),
  JSON.stringify({ ...storedEnvelope, activeId: "missing" }),
  JSON.stringify({ version: 2, profiles: [] }),
  JSON.stringify({ ...storedEnvelope, profiles: [storedProfile, storedProfile] }),
  JSON.stringify({
    ...storedEnvelope,
    profiles: [storedProfile, { ...storedProfile, id: "other", name: " stored " }],
  }),
  JSON.stringify({ ...storedEnvelope, profiles: [{ ...storedProfile, name: " " }] }),
  JSON.stringify({ ...storedEnvelope, profiles: [{ ...storedProfile, protocol: undefined }] }),
  JSON.stringify({ ...storedEnvelope, profiles: [{ ...storedProfile, maxOutputTokens: undefined }] }),
  JSON.stringify({ ...storedEnvelope, profiles: [{ ...storedProfile, maxOutputTokens: -1 }] }),
  JSON.stringify({ ...storedEnvelope, profiles: [{ ...storedProfile, remember: true, key: undefined }] }),
])("does not overwrite corrupt or incomplete stored data (%#)", async (raw) => {
  entries.set(storageKey, raw);
  const settings = await import("../public/plugins/shared/config.js");
  const listener = vi.fn();
  events.addEventListener("promptbox:ai-config-changed", listener);
  expect(() => settings.readConfig()).toThrow("无法读取");
  expect(() => settings.readProfiles()).toThrow("无法读取");
  expect(() => settings.saveConfig(config)).toThrow("无法读取");
  expect(() => settings.selectProfile(null)).toThrow("无法读取");
  expect(() => settings.deleteProfile(storedProfile.id)).toThrow("无法读取");
  expect(() => settings.renameProfile(storedProfile.id, "New")).toThrow("无法读取");
  expect(entries.get(storageKey)).toBe(raw);
  expect(listener).not.toHaveBeenCalled();
});

it("does not write when browser storage cannot be read", async () => {
  const settings = await import("../public/plugins/shared/config.js");
  vi.spyOn(localStorage, "getItem").mockImplementation(() => {
    throw new Error("storage denied");
  });
  const writer = vi.spyOn(localStorage, "setItem");
  expect(() => settings.readProfiles()).toThrow("无法读取");
  expect(() => settings.saveConfig(config)).toThrow("无法读取");
  expect(writer).not.toHaveBeenCalled();
});
