import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Backup, Category, MediaAttachment, MediaMeta, Prompt, Snapshot } from "../types";
import { base64ToBlob, blobToBase64, MAX_MEDIA_COUNT } from "../lib/media";
import { createExamples, defaultCategories } from "./examples";
import { validateAttachment, validateBackup, validatePrompt } from "./validation";

export { parseBackup } from "./validation";

interface PromptBoxDB extends DBSchema {
  prompts: { key: string; value: Prompt };
  categories: { key: string; value: Category };
  meta: { key: string; value: { key: string; value: boolean } };
  media: { key: string; value: MediaAttachment; indexes: { promptId: string } };
}

let database: Promise<IDBPDatabase<PromptBoxDB>> | undefined;
const listeners = new Set<() => void>();
let channel: BroadcastChannel | undefined;

function db(): Promise<IDBPDatabase<PromptBoxDB>> {
  database ??= openDB<PromptBoxDB>("promptbox", 2, {
    upgrade(connection, oldVersion) {
      if (oldVersion < 1) {
        connection.createObjectStore("prompts", { keyPath: "id" });
        connection.createObjectStore("categories", { keyPath: "id" });
        connection.createObjectStore("meta", { keyPath: "key" });
      }
      if (oldVersion < 2)
        connection.createObjectStore("media", { keyPath: "id" }).createIndex("promptId", "promptId");
    },
    blocking() {
      void database?.then((connection) => connection.close());
      database = undefined;
    },
    terminated() {
      database = undefined;
    },
  });
  return database;
}

function publish() {
  for (const listener of listeners) queueMicrotask(listener);
  channel?.postMessage("changed");
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (
    !channel &&
    typeof window !== "undefined" &&
    typeof BroadcastChannel !== "undefined"
  ) {
    channel = new BroadcastChannel("promptbox-changes");
    channel.onmessage = () => {
      for (const callback of listeners) queueMicrotask(callback);
    };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      channel?.close();
      channel = undefined;
    }
  };
}

export async function initialize(): Promise<Snapshot> {
  const connection = await db();
  const tx = connection.transaction(
    ["meta", "categories", "prompts"],
    "readwrite",
  );
  const initialized = await tx.objectStore("meta").get("initialized");
  if (!initialized) {
    for (const category of defaultCategories)
      await tx.objectStore("categories").add({ ...category });
    for (const prompt of createExamples())
      await tx.objectStore("prompts").add(prompt);
    await tx.objectStore("meta").put({ key: "initialized", value: true });
  }
  await tx.done;
  if (!initialized) publish();
  return getSnapshot();
}

export async function getSnapshot(): Promise<Snapshot> {
  const connection = await db();
  const tx = connection.transaction(["prompts", "categories"], "readonly");
  const [prompts, categories] = await Promise.all([
    tx.objectStore("prompts").getAll(),
    tx.objectStore("categories").getAll(),
  ]);
  await tx.done;
  const order = new Map(
    defaultCategories.map((category, index) => [category.id, index]),
  );
  categories.sort(
    (a, b) =>
      (order.get(a.id) ?? 100) - (order.get(b.id) ?? 100) ||
      a.name.localeCompare(b.name, "zh-CN"),
  );
  return { prompts, categories };
}

function mediaMeta({ id, name, type, size, createdAt }: MediaMeta): MediaMeta {
  return { id, name, type, size, createdAt };
}

export async function getAttachment(id: string): Promise<MediaAttachment | undefined> {
  return (await db()).get("media", id);
}

export async function getAttachments(promptId: string): Promise<MediaAttachment[]> {
  const tx = (await db()).transaction(["prompts", "media"], "readonly");
  const prompt = await tx.objectStore("prompts").get(promptId);
  if (!prompt) throw new Error("提示词已不存在，无法读取效果文件。");
  const attachments = await Promise.all((prompt.media ?? []).map(async (meta) => {
    const item = await tx.objectStore("media").get(meta.id);
    if (!item || item.promptId !== promptId) throw new Error(`效果文件“${meta.name}”缺失。`);
    return item;
  }));
  await tx.done;
  return attachments;
}

export async function savePrompt(value: Prompt, media?: MediaAttachment[]): Promise<void> {
  const prompt = validatePrompt(value);
  const attachments = media?.map(validateAttachment);
  if (attachments && (attachments.length > MAX_MEDIA_COUNT ||
      new Set(attachments.map((item) => item.id)).size !== attachments.length ||
      attachments.some((item) => item.promptId !== prompt.id)))
    throw new Error("效果文件数量、关联或 ID 无效。");
  const connection = await db();
  const tx = connection.transaction(["prompts", "categories", "media"], "readwrite");
  try {
    const category = await tx.objectStore("categories").get(prompt.categoryId);
    if (!category) throw new Error("所选分类已不存在，请重新选择分类。");
    const existing = await tx.objectStore("prompts").get(prompt.id);
    if (attachments) {
      for (const item of attachments) {
        const stored = await tx.objectStore("media").get(item.id);
        if (stored && stored.promptId !== prompt.id)
          throw new Error("效果文件 ID 已由另一条提示词使用。");
      }
      const oldIds = await tx.objectStore("media").index("promptId").getAllKeys(prompt.id);
      for (const id of oldIds) await tx.objectStore("media").delete(id);
      for (const item of attachments) await tx.objectStore("media").put(item);
      prompt.media = attachments.map(mediaMeta);
    } else {
      if (!existing && prompt.media?.length)
        throw new Error("新增提示词时必须同时提供效果文件内容。");
      if (existing?.media) prompt.media = existing.media;
      else delete prompt.media;
    }
    await tx.objectStore("prompts").put(
      existing
        ? {
            ...prompt,
            createdAt: existing.createdAt,
            updatedAt: new Date().toISOString(),
            useCount: existing.useCount,
            lastUsedAt: existing.lastUsedAt,
            favorite: existing.favorite,
            archived: existing.archived,
            ...(existing.exampleKey ? { exampleKey: existing.exampleKey } : {}),
          }
        : prompt,
    );
    await tx.done;
  } catch (error) {
    try { tx.abort(); } catch { /* Transaction may already have aborted. */ }
    await tx.done.catch(() => undefined);
    throw error;
  }
  publish();
}

export async function patchPrompt(
  id: string,
  patch: Partial<Prompt>,
): Promise<void> {
  const connection = await db();
  const tx = connection.transaction(["prompts", "categories"], "readwrite");
  const existing = await tx.objectStore("prompts").get(id);
  if (!existing) throw new Error("提示词已被删除，请刷新列表。");
  const prompt = validatePrompt({
    ...existing,
    ...patch,
    id: existing.id,
    createdAt: existing.createdAt,
    useCount: existing.useCount,
    lastUsedAt: existing.lastUsedAt,
    media: existing.media,
    updatedAt: new Date().toISOString(),
  });
  if (!(await tx.objectStore("categories").get(prompt.categoryId)))
    throw new Error("所选分类已不存在。");
  await tx.objectStore("prompts").put(prompt);
  await tx.done;
  publish();
}

export async function removePrompt(id: string): Promise<void> {
  const connection = await db();
  const tx = connection.transaction(["prompts", "media"], "readwrite");
  try {
    const mediaIds = await tx.objectStore("media").index("promptId").getAllKeys(id);
    for (const mediaId of mediaIds) await tx.objectStore("media").delete(mediaId);
    await tx.objectStore("prompts").delete(id);
    await tx.done;
  } catch (error) {
    try { tx.abort(); } catch { /* Already finished. */ }
    await tx.done.catch(() => undefined);
    throw error;
  }
  publish();
}

export async function duplicatePrompt(id: string): Promise<void> {
  const tx = (await db()).transaction(["prompts", "media"], "readwrite");
  try {
    const source = await tx.objectStore("prompts").get(id);
    if (!source) throw new Error("提示词已被删除，无法复制。");
    const now = new Date().toISOString();
    const copy: Prompt = {
      ...source, id: crypto.randomUUID(), title: `${source.title}（副本）`,
      createdAt: now, updatedAt: now, useCount: 0, lastUsedAt: null,
    };
    delete copy.exampleKey;
    if (source.media) {
      copy.media = [];
      for (const meta of source.media) {
        const attachment = await tx.objectStore("media").get(meta.id);
        if (!attachment || attachment.promptId !== id) throw new Error(`效果文件“${meta.name}”缺失，复制未完成。`);
        const item = { ...attachment, id: crypto.randomUUID(), promptId: copy.id, createdAt: now };
        copy.media.push(mediaMeta(item));
        await tx.objectStore("media").add(item);
      }
    }
    await tx.objectStore("prompts").add(copy);
    await tx.done;
  } catch (error) {
    try { tx.abort(); } catch { /* Already finished. */ }
    await tx.done.catch(() => undefined);
    throw error;
  }
  publish();
}

export async function recordUse(id: string): Promise<void> {
  const connection = await db();
  const tx = connection.transaction("prompts", "readwrite");
  const prompt = await tx.store.get(id);
  if (!prompt) throw new Error("提示词已被删除，无法记录使用次数。");
  if (prompt.useCount >= Number.MAX_SAFE_INTEGER)
    throw new Error("使用次数已达到可存储上限。");
  await tx.store.put({
    ...prompt,
    useCount: prompt.useCount + 1,
    lastUsedAt: new Date().toISOString(),
  });
  await tx.done;
  publish();
}

function nameKey(name: string): string {
  return name.trim().toLocaleLowerCase();
}

function validateName(name: string): string {
  const result = name.trim();
  if (!result) throw new Error("请输入分类名称。");
  if (result.length > 60) throw new Error("分类名称不能超过 60 个字符。");
  return result;
}

export async function addCategory(name: string): Promise<void> {
  const cleanName = validateName(name);
  const connection = await db();
  const tx = connection.transaction("categories", "readwrite");
  const categories = await tx.store.getAll();
  if (
    categories.some((category) => nameKey(category.name) === nameKey(cleanName))
  )
    throw new Error("已存在同名分类。");
  await tx.store.add({
    id: crypto.randomUUID(),
    name: cleanName,
    color: "#97a8c4",
  });
  await tx.done;
  publish();
}

export async function renameCategory(id: string, name: string): Promise<void> {
  const cleanName = validateName(name);
  const connection = await db();
  const tx = connection.transaction("categories", "readwrite");
  const categories = await tx.store.getAll();
  const existing = categories.find((category) => category.id === id);
  if (!existing) throw new Error("分类已不存在。");
  if (
    categories.some(
      (category) =>
        category.id !== id && nameKey(category.name) === nameKey(cleanName),
    )
  )
    throw new Error("已存在同名分类。");
  await tx.store.put({ ...existing, name: cleanName });
  await tx.done;
  publish();
}

export async function removeCategory(
  id: string,
  targetId: string,
): Promise<void> {
  if (id === targetId) throw new Error("请选择另一个分类接收其中的提示词。");
  const connection = await db();
  const tx = connection.transaction(["categories", "prompts"], "readwrite");
  if (!(await tx.objectStore("categories").get(id)))
    throw new Error("分类已不存在。");
  if (!(await tx.objectStore("categories").get(targetId)))
    throw new Error("目标分类已不存在，至少需要保留一个分类。");
  const prompts = await tx.objectStore("prompts").getAll();
  const now = new Date().toISOString();
  for (const prompt of prompts) {
    if (prompt.categoryId === id)
      await tx
        .objectStore("prompts")
        .put({ ...prompt, categoryId: targetId, updatedAt: now });
  }
  await tx.objectStore("categories").delete(id);
  await tx.done;
  publish();
}

export async function exportBackup(): Promise<Backup> {
  // Read all stores in one snapshot; do binary conversion after the transaction.
  const tx = (await db()).transaction(["prompts", "categories", "media"], "readonly");
  const [prompts, categories, attachments] = await Promise.all([
    tx.objectStore("prompts").getAll(), tx.objectStore("categories").getAll(),
    tx.objectStore("media").getAll(),
  ]);
  await tx.done;
  const media = [];
  for (const item of attachments)
    media.push({ ...mediaMeta(item), promptId: item.promptId, data: await blobToBase64(item.blob) });
  return validateBackup({
    format: "promptbox",
    version: 2,
    exportedAt: new Date().toISOString(),
    prompts, categories, media,
  });
}

function sameContent(a: Prompt, b: Prompt): boolean {
  return a.title === b.title && a.content === b.content;
}

function findDuplicate(
  prompts: Prompt[],
  incoming: Prompt,
): Prompt | undefined {
  return (
    prompts.find((prompt) => prompt.id === incoming.id) ??
    prompts.find((prompt) => sameContent(prompt, incoming))
  );
}

export async function inspectImport(
  value: Backup,
): Promise<{ total: number; duplicates: number }> {
  const backup = validateBackup(value);
  const prompts = [...(await getSnapshot()).prompts];
  let duplicates = 0;
  for (const incoming of backup.prompts) {
    if (findDuplicate(prompts, incoming)) duplicates++;
    else prompts.push(incoming);
  }
  return { total: backup.prompts.length, duplicates };
}

export async function importBackup(
  value: Backup,
  mode: "skip" | "copy" | "replace",
): Promise<{ imported: number; skipped: number }> {
  if (!["skip", "copy", "replace"].includes(mode))
    throw new Error("请选择重复记录的处理方式。");
  const backup = validateBackup(value);
  const attachments = new Map((backup.media ?? []).map((item) => [item.id, {
    ...mediaMeta(item), promptId: item.promptId, blob: base64ToBlob(item.data, item.type),
  }]));
  const connection = await db();
  const tx = connection.transaction(["categories", "prompts", "media"], "readwrite");
  try {
    const categories = await tx.objectStore("categories").getAll();
    const prompts = await tx.objectStore("prompts").getAll();
    const categoryMap = new Map<string, string>();
    // Reconcile by name before ID: another library may use the same ID for a different category.
    for (const category of backup.categories) {
      const named = categories.find(
        (current) => nameKey(current.name) === nameKey(category.name),
      );
      if (named) {
        categoryMap.set(category.id, named.id);
        continue;
      }
      const imported = {
        ...category,
        id: categories.some((current) => current.id === category.id)
          ? crypto.randomUUID()
          : category.id,
      };
      categories.push(imported);
      categoryMap.set(category.id, imported.id);
      await tx.objectStore("categories").add(imported);
    }
    let imported = 0;
    let skipped = 0;
    for (const source of backup.prompts) {
      const duplicate = findDuplicate(prompts, source);
      if (duplicate && mode === "skip") {
        skipped++;
        continue;
      }
      const prompt: Prompt = {
        ...source,
        categoryId: categoryMap.get(source.categoryId)!,
      };
      if (duplicate && mode === "copy") {
        prompt.id = crypto.randomUUID();
        prompt.title = `${prompt.title}（导入副本）`;
        delete prompt.exampleKey;
      } else if (duplicate && mode === "replace") {
        prompt.id = duplicate.id;
      }
      if (duplicate && mode === "replace") {
        const oldIds = await tx.objectStore("media").index("promptId").getAllKeys(prompt.id);
        for (const id of oldIds) await tx.objectStore("media").delete(id);
      }
      if (source.media) {
        prompt.media = [];
        for (const meta of source.media) {
          const sourceAttachment = attachments.get(meta.id)!;
          const collision = await tx.objectStore("media").get(meta.id);
          const attachment = {
            ...sourceAttachment,
            id: duplicate || collision ? crypto.randomUUID() : meta.id,
            promptId: prompt.id,
          };
          await tx.objectStore("media").add(attachment);
          prompt.media.push(mediaMeta(attachment));
        }
      }
      await tx.objectStore("prompts").put(prompt);
      const index = prompts.findIndex((current) => current.id === prompt.id);
      if (index === -1) prompts.push(prompt);
      else prompts[index] = prompt;
      imported++;
    }
    await tx.done;
    publish();
    return { imported, skipped };
  } catch (error) {
    try { tx.abort(); } catch { /* Already finished. */ }
    await tx.done.catch(() => undefined);
    throw error;
  }
}

export async function restoreExamples(): Promise<number> {
  const connection = await db();
  const tx = connection.transaction(["categories", "prompts"], "readwrite");
  const prompts = await tx.objectStore("prompts").getAll();
  const categories = await tx.objectStore("categories").getAll();
  let restored = 0;
  for (const example of createExamples()) {
    if (
      prompts.some(
        (prompt) =>
          prompt.exampleKey === example.exampleKey || prompt.id === example.id,
      )
    )
      continue;
    const defaultCategory = defaultCategories.find(
      (category) => category.id === example.categoryId,
    )!;
    let category = categories.find(
      (current) => nameKey(current.name) === nameKey(defaultCategory.name),
    );
    if (!category) {
      category = {
        ...defaultCategory,
        id: categories.some((current) => current.id === defaultCategory.id)
          ? crypto.randomUUID()
          : defaultCategory.id,
      };
      await tx.objectStore("categories").add(category);
      categories.push(category);
    }
    await tx
      .objectStore("prompts")
      .add({ ...example, categoryId: category.id });
    restored++;
  }
  await tx.done;
  if (restored) publish();
  return restored;
}
