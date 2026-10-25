import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Backup, MediaAttachment, Prompt } from "../src/types";
import * as repository from "../src/data/repository";
import { blobToBase64, MAX_MEDIA_BYTES, validateMediaFile } from "../src/lib/media";

const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 255]);
function prompt(): Prompt {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(), title: "效果测试", content: "猫咪 (细节:1.2)\n{{变量}} --ar 16:9",
    categoryId: "cat-other", tags: [], notes: "", favorite: false, archived: false,
    createdAt: now, updatedAt: now, lastUsedAt: null, useCount: 0,
  };
}
function attachment(promptId: string, type = "image/png"): MediaAttachment {
  return {
    id: crypto.randomUUID(), promptId, name: type === "image/png" ? "效果图.png" : "效果视频.webm",
    type, size: png.byteLength, createdAt: new Date().toISOString(), blob: new Blob([png], { type }),
  };
}
async function reset() {
  await repository.initialize();
  const db = await openDB("promptbox", 2);
  const tx = db.transaction(["prompts", "categories", "meta", "media"], "readwrite");
  for (const name of ["prompts", "categories", "meta", "media"]) await tx.objectStore(name).clear();
  await tx.done;
  db.close();
  await repository.initialize();
}
beforeEach(reset);

describe("图片和视频持久化", () => {
  it("版本 1 数据库升级保留用户正文和分类", async () => {
    const factory = new IDBFactory();
    vi.stubGlobal("indexedDB", factory);
    try {
      const original = prompt();
      const old = await openDB("promptbox", 1, { upgrade(db) {
        db.createObjectStore("prompts", { keyPath: "id" });
        db.createObjectStore("categories", { keyPath: "id" });
        db.createObjectStore("meta", { keyPath: "key" });
      } });
      await old.put("prompts", original);
      await old.put("categories", { id: "cat-other", name: "用户分类", color: "#ffffff" });
      await old.put("meta", { key: "initialized", value: true });
      old.close();
      vi.resetModules();
      const migrated = await import("../src/data/repository");
      const snapshot = await migrated.initialize();
      expect(snapshot.prompts).toEqual([original]);
      expect(snapshot.categories[0].name).toBe("用户分类");
      const file = attachment(original.id);
      await migrated.savePrompt(original, [file]);
      expect((await migrated.getAttachments(original.id))[0].blob.size).toBe(file.size);
    } finally { vi.unstubAllGlobals(); }
  });

  it("保存并重新初始化后按顺序读取原始图片和视频，列表只带元数据", async () => {
    const value = prompt();
    const image = attachment(value.id);
    const video = attachment(value.id, "video/webm");
    await repository.savePrompt(value, [image, video]);
    const saved = (await repository.initialize()).prompts.find((item) => item.id === value.id)!;
    expect(saved.content).toBe(value.content);
    expect(saved.media?.map((item) => item.id)).toEqual([image.id, video.id]);
    expect(saved.media?.[0]).not.toHaveProperty("blob");
    const files = await repository.getAttachments(value.id);
    expect(new Uint8Array(await files[1].blob.arrayBuffer())).toEqual(png);
    expect((await repository.getAttachment(image.id))?.blob.type).toBe("image/png");
  });

  it("普通编辑和收藏不丢附件，显式空列表才删除附件", async () => {
    const value = prompt();
    const file = attachment(value.id);
    await repository.savePrompt(value, [file]);
    await repository.savePrompt({ ...value, title: "编辑后" });
    await repository.patchPrompt(value.id, { favorite: true, media: [] });
    expect(await repository.getAttachments(value.id)).toHaveLength(1);
    await repository.savePrompt({ ...value, title: "移除效果" }, []);
    expect(await repository.getAttachments(value.id)).toEqual([]);
    expect(await repository.getAttachment(file.id)).toBeUndefined();
  });

  it("复制创建独立附件，删除原提示词不影响副本且清理原文件", async () => {
    const value = prompt();
    const file = attachment(value.id);
    await repository.savePrompt(value, [file]);
    await repository.recordUse(value.id);
    await repository.duplicatePrompt(value.id);
    const copy = (await repository.getSnapshot()).prompts.find((item) => item.title === "效果测试（副本）")!;
    expect(copy.id).not.toBe(value.id);
    expect(copy.useCount).toBe(0);
    expect(copy.lastUsedAt).toBeNull();
    expect(copy.media?.[0].id).not.toBe(file.id);
    await repository.removePrompt(value.id);
    expect(await repository.getAttachment(file.id)).toBeUndefined();
    expect(new Uint8Array(await (await repository.getAttachments(copy.id))[0].blob.arrayBuffer())).toEqual(png);
  });

  it("不允许跨提示词共用附件 ID 或伪造文件大小；失败保持原正文和附件", async () => {
    const first = prompt(), second = prompt();
    const file = attachment(first.id);
    await repository.savePrompt(first, [file]);
    await repository.savePrompt(second);
    await expect(repository.savePrompt({ ...second, title: "错误改动" }, [{ ...file, promptId: second.id }])).rejects.toThrow("另一条");
    await expect(repository.savePrompt(first, [{ ...file, size: file.size + 1 }])).rejects.toThrow("不符");
    expect((await repository.getSnapshot()).prompts.find((item) => item.id === second.id)?.title).toBe(second.title);
    expect(await repository.getAttachment(file.id)).toBeDefined();
  });

  it("附件写入失败时回滚已删除的旧附件及正文修改", async () => {
    const value = prompt(), file = attachment(value.id);
    await repository.savePrompt(value, [file]);
    const originalPut = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, data: unknown, key?: IDBValidKey) {
      if (this.name === "media") throw new DOMException("空间不足", "QuotaExceededError");
      return originalPut.call(this, data, key);
    });
    try {
      await expect(repository.savePrompt({ ...value, title: "不应保存" }, [attachment(value.id)])).rejects.toThrow("空间不足");
    } finally { spy.mockRestore(); }
    expect((await repository.getSnapshot()).prompts.find((item) => item.id === value.id)?.title).toBe(value.title);
    expect((await repository.getAttachments(value.id))[0].id).toBe(file.id);
  });

  it("校验格式、空文件、大小和单条附件数", async () => {
    expect(() => validateMediaFile(new Blob(["a"], { type: "text/html" }))).toThrow("仅支持");
    expect(() => validateMediaFile(new Blob([], { type: "image/png" }))).toThrow("不能为空");
    expect(() => validateMediaFile(new Blob([new Uint8Array(MAX_MEDIA_BYTES + 1)], { type: "video/mp4" }))).toThrow("25 MB");
    const value = prompt();
    await expect(repository.savePrompt(value, Array.from({ length: 9 }, () => attachment(value.id)))).rejects.toThrow("数量");
    expect((await repository.getSnapshot()).prompts.some((item) => item.id === value.id)).toBe(false);
  });
});

describe("带效果文件的完整备份", () => {
  async function setup() {
    const value = prompt();
    const file = attachment(value.id);
    await repository.savePrompt(value, [file]);
    return { value, file, backup: await repository.exportBackup() };
  }

  it("JSON 往返包含原始字节和关联，同时兼容版本 1", async () => {
    const { value, file, backup } = await setup();
    expect(backup.version).toBe(2);
    expect(backup.media?.[0].data).toBe(await blobToBase64(file.blob));
    const parsed = repository.parseBackup(JSON.stringify(backup));
    await repository.removePrompt(value.id);
    await repository.importBackup(parsed, "skip");
    const restored = await repository.getAttachments(value.id);
    expect(restored[0].id).toBe(file.id);
    expect(new Uint8Array(await restored[0].blob.arrayBuffer())).toEqual(png);
    const legacy: Backup = { format: "promptbox", version: 1, exportedAt: backup.exportedAt, categories: backup.categories, prompts: [{ ...prompt(), title: "旧版内容" }] };
    await repository.importBackup(legacy, "skip");
    expect((await repository.getSnapshot()).prompts.some((item) => item.id === legacy.prompts[0].id)).toBe(true);
  });

  it("跳过保留附件，复制重映射全部关联，替换移除旧附件", async () => {
    const { value, file, backup } = await setup();
    const incoming = { ...backup, prompts: backup.prompts.filter((item) => item.id === value.id) };
    await repository.importBackup(incoming, "skip");
    expect((await repository.getAttachments(value.id))[0].id).toBe(file.id);
    await repository.importBackup(incoming, "copy");
    const copy = (await repository.getSnapshot()).prompts.find((item) => item.title === "效果测试（导入副本）")!;
    const copyMedia = (await repository.getAttachments(copy.id))[0];
    expect(copyMedia.id).not.toBe(file.id);
    expect(copyMedia.promptId).toBe(copy.id);
    const replacement: Backup = { ...incoming, prompts: [{ ...incoming.prompts[0], notes: "替换", media: [] }], media: [] };
    await repository.importBackup(replacement, "replace");
    expect(await repository.getAttachment(file.id)).toBeUndefined();
    expect(await repository.getAttachment(copyMedia.id)).toBeDefined();
  });

  it("不同提示词 ID 的同内容替换仍关联原记录，附件 ID 撞车时独立重映射", async () => {
    const { value, backup } = await setup();
    const incomingId = crypto.randomUUID();
    const source = backup.prompts.find((item) => item.id === value.id)!;
    const incoming: Backup = { ...backup, prompts: [{ ...source, id: incomingId }], media: backup.media?.map((item) => ({ ...item, promptId: incomingId })) };
    await repository.importBackup(incoming, "replace");
    const replaced = (await repository.getAttachments(value.id))[0];
    expect(replaced.promptId).toBe(value.id);
    incoming.media![0].id = replaced.id;
    incoming.prompts[0].media![0].id = replaced.id;
    incoming.prompts[0].title = "不同内容的新记录";
    await repository.importBackup(incoming, "skip");
    const second = (await repository.getAttachments(incomingId))[0];
    expect(second.id).not.toBe(replaced.id);
    expect(second.promptId).toBe(incomingId);
    expect(await repository.getAttachment(replaced.id)).toBeDefined();
  });

  it("拒绝丢失、未关联、重复 ID、大小不符及非规范 Base64，整个库保持不变", async () => {
    const { backup } = await setup();
    const file = backup.media![0];
    const invalid = [
      { ...backup, media: [] },
      { ...backup, media: [file, file] },
      { ...backup, media: [{ ...file, promptId: "missing" }] },
      { ...backup, media: [{ ...file, data: "?".repeat(file.data.length) }] },
      { ...backup, media: [{ ...file, data: file.data.slice(0, -4) }] },
      { ...backup, version: 1 },
    ];
    for (const corrupt of invalid) await expect(repository.importBackup(corrupt as Backup, "replace")).rejects.toThrow();
    expect((await repository.exportBackup()).media).toEqual(backup.media);
    expect((await repository.getSnapshot()).prompts).toEqual(backup.prompts);
  });
});
