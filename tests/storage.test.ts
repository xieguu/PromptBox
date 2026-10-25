import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { openDB } from "idb";
import type { Backup, Prompt } from "../src/types";
import {
  addCategory,
  exportBackup,
  getSnapshot,
  importBackup,
  initialize,
  inspectImport,
  parseBackup,
  patchPrompt,
  recordUse,
  removeCategory,
  removePrompt,
  renameCategory,
  restoreExamples,
  savePrompt,
} from "../src/data/repository";

beforeEach(async () => {
  await initialize();
  const connection = await openDB("promptbox", 2);
  const tx = connection.transaction(
    ["prompts", "categories", "meta", "media"],
    "readwrite",
  );
  await Promise.all(
    ["prompts", "categories", "meta", "media"].map((name) =>
      tx.objectStore(name).clear(),
    ),
  );
  await tx.done;
  connection.close();
  await initialize();
});

function makePrompt(overrides: Partial<Prompt> = {}): Prompt {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: "自定义提示词",
    content: "原文\n  保留空格 (画质:1.25) --ar 16:9 {{变量}}，中文。",
    categoryId: "cat-other",
    tags: ["测试"],
    notes: "备注",
    favorite: false,
    archived: false,
    createdAt: now,
    updatedAt: now,
    lastUsedAt: null,
    useCount: 0,
    ...overrides,
  };
}

async function backupWith(prompts: Prompt[]): Promise<Backup> {
  return { ...(await exportBackup()), prompts };
}

describe("PromptBox 持久化", () => {
  it("只在首次初始化生成示例；全部删除后不会重新添加", async () => {
    const initial = await getSnapshot();
    expect(initial.prompts).toHaveLength(9);
    expect(initial.categories).toHaveLength(5);
    expect(initial.prompts.filter((prompt) => prompt.favorite)).toHaveLength(3);
    expect(
      initial.prompts.every(
        (prompt) => prompt.useCount === 0 && prompt.lastUsedAt === null,
      ),
    ).toBe(true);
    for (const prompt of initial.prompts) await removePrompt(prompt.id);
    expect((await initialize()).prompts).toHaveLength(0);
  });

  it("长正文、中文、换行及模型语法原样保存并导出", async () => {
    const prompt = makePrompt({
      content:
        "【中文】\n  (detail:1.25), [a:b:0.4] {{变量}} --ar 16:9\n".repeat(
          2000,
        ),
    });
    await savePrompt(prompt);
    const reloaded = (await initialize()).prompts.find(
      (item) => item.id === prompt.id,
    );
    expect(reloaded).toEqual(prompt);
    const parsed = parseBackup(JSON.stringify(await exportBackup()));
    expect(parsed.prompts.find((item) => item.id === prompt.id)?.content).toBe(
      prompt.content,
    );
  });

  it("旧编辑草稿不会覆盖最新使用计数、收藏或归档状态", async () => {
    const draft = makePrompt();
    await savePrompt(draft);
    await Promise.all(Array.from({ length: 5 }, () => recordUse(draft.id)));
    await patchPrompt(draft.id, { favorite: true, archived: true });
    await savePrompt({ ...draft, title: "已编辑" });
    const saved = (await getSnapshot()).prompts.find(
      (item) => item.id === draft.id,
    )!;
    expect(saved).toMatchObject({
      title: "已编辑",
      useCount: 5,
      favorite: true,
      archived: true,
    });
    expect(saved.lastUsedAt).not.toBeNull();
    expect(saved.createdAt).toBe(draft.createdAt);
  });

  it("分类删除将全部记录迁移到目标分类，包含归档记录", async () => {
    const snapshot = await getSnapshot();
    const imagePrompts = snapshot.prompts.filter(
      (prompt) => prompt.categoryId === "cat-image",
    );
    await patchPrompt(imagePrompts[0].id, { archived: true });
    await removeCategory("cat-image", "cat-other");
    const after = await getSnapshot();
    expect(after.prompts).toHaveLength(snapshot.prompts.length);
    expect(
      after.categories.some((category) => category.id === "cat-image"),
    ).toBe(false);
    for (const prompt of imagePrompts) {
      expect(
        after.prompts.find((item) => item.id === prompt.id)?.categoryId,
      ).toBe("cat-other");
    }
    await expect(removeCategory("cat-other", "missing")).rejects.toThrow(
      "目标分类",
    );
    expect((await getSnapshot()).prompts).toHaveLength(snapshot.prompts.length);
  });

  it("分类名称新增、重命名真实保存，并阻止重名和失效分类写入", async () => {
    await addCategory("  我的分类  ");
    const category = (await getSnapshot()).categories.find(
      (item) => item.name === "我的分类",
    )!;
    await renameCategory(category.id, "新分类");
    expect(
      (await getSnapshot()).categories.find((item) => item.id === category.id)
        ?.name,
    ).toBe("新分类");
    await expect(addCategory("新分类")).rejects.toThrow("同名");
    await expect(renameCategory(category.id, "图像生成")).rejects.toThrow(
      "同名",
    );
    await expect(
      savePrompt(makePrompt({ categoryId: "missing" })),
    ).rejects.toThrow("分类");
  });

  it("恢复示例只补缺失记录，保留编辑过的示例及自建提示词", async () => {
    const snapshot = await getSnapshot();
    const modified = snapshot.prompts[0];
    await savePrompt({
      ...modified,
      title: "用户改过的示例",
      content: "用户自己的正文",
    });
    await removePrompt(snapshot.prompts[1].id);
    const own = makePrompt();
    await savePrompt(own);
    expect(await restoreExamples()).toBe(1);
    expect(await restoreExamples()).toBe(0);
    const after = await getSnapshot();
    expect(after.prompts).toHaveLength(10);
    expect(
      after.prompts.find((prompt) => prompt.id === modified.id)?.content,
    ).toBe("用户自己的正文");
    expect(after.prompts.find((prompt) => prompt.id === own.id)).toEqual(own);
  });
});

describe("JSON 备份与冲突处理", () => {
  it("严格拒绝损坏 JSON、缺失字段、无效元数据及悬空分类", async () => {
    expect(() => parseBackup("{")).toThrow("JSON");
    expect(() => parseBackup("{}")).toThrow("不");
    const backup = await exportBackup();
    const invalid: unknown[] = [
      { ...backup, version: 99 },
      { ...backup, exportedAt: "2025-02-30T01:00:00.000Z" },
      { ...backup, prompts: [{ ...backup.prompts[0], favorite: "true" }] },
      { ...backup, prompts: [{ ...backup.prompts[0], useCount: -1 }] },
      { ...backup, prompts: [{ ...backup.prompts[0], categoryId: "missing" }] },
      { ...backup, prompts: [{ ...backup.prompts[0], content: null }] },
      { ...backup, prompts: [backup.prompts[0], backup.prompts[0]] },
      { ...backup, categories: [backup.categories[0], backup.categories[0]] },
    ];
    for (const value of invalid)
      expect(() => parseBackup(JSON.stringify(value))).toThrow();
    expect((await getSnapshot()).prompts).toHaveLength(9);
  });

  it("跳过重复记录，保留现有数据并导入新增记录", async () => {
    const existing = makePrompt();
    await savePrompt(existing);
    const fresh = makePrompt({ title: "新增内容" });
    const backup = await backupWith([
      { ...existing, notes: "不应覆盖" },
      fresh,
    ]);
    expect(await inspectImport(backup)).toEqual({ total: 2, duplicates: 1 });
    expect(await importBackup(backup, "skip")).toEqual({
      imported: 1,
      skipped: 1,
    });
    const after = await getSnapshot();
    expect(
      after.prompts.find((prompt) => prompt.id === existing.id)?.notes,
    ).toBe("备注");
    expect(after.prompts.find((prompt) => prompt.id === fresh.id)).toEqual(
      fresh,
    );
  });

  it("复制重复记录时创建独立 ID，不覆盖现有记录", async () => {
    const prompt = makePrompt();
    await savePrompt(prompt);
    const backup = await backupWith([prompt]);
    expect(await importBackup(backup, "copy")).toEqual({
      imported: 1,
      skipped: 0,
    });
    const after = await getSnapshot();
    const copies = after.prompts.filter(
      (item) => item.content === prompt.content,
    );
    expect(copies).toHaveLength(2);
    expect(new Set(copies.map((item) => item.id)).size).toBe(2);
    expect(after.prompts.find((item) => item.id === prompt.id)).toEqual(prompt);
  });

  it("显式替换只修改匹配记录，同标题正文不同 ID 也判定重复", async () => {
    const prompt = makePrompt();
    const unrelated = makePrompt({ title: "独立记录" });
    await savePrompt(prompt);
    await savePrompt(unrelated);
    const incoming = {
      ...prompt,
      id: crypto.randomUUID(),
      notes: "已从备份恢复",
      favorite: true,
    };
    const backup = await backupWith([incoming]);
    expect((await inspectImport(backup)).duplicates).toBe(1);
    await importBackup(backup, "replace");
    const after = await getSnapshot();
    expect(after.prompts).toHaveLength(11);
    expect(after.prompts.find((item) => item.id === prompt.id)).toMatchObject({
      notes: incoming.notes,
      favorite: true,
    });
    expect(after.prompts.find((item) => item.id === unrelated.id)).toEqual(
      unrelated,
    );
  });

  it("导入时同名分类复用；相同 ID 不同名称分类分配新 ID", async () => {
    const first = makePrompt({ categoryId: "foreign-other" });
    const second = makePrompt({
      title: "外部分类记录",
      categoryId: "cat-image",
    });
    const backup: Backup = {
      format: "promptbox",
      version: 1,
      exportedAt: new Date().toISOString(),
      categories: [
        { id: "foreign-other", name: "其他", color: "#112233" },
        { id: "cat-image", name: "外部分类", color: "#445566" },
      ],
      prompts: [first, second],
    };
    await importBackup(backup, "skip");
    const after = await getSnapshot();
    expect(after.categories).toHaveLength(6);
    expect(after.prompts.find((item) => item.id === first.id)?.categoryId).toBe(
      "cat-other",
    );
    const categoryId = after.prompts.find(
      (item) => item.id === second.id,
    )!.categoryId;
    expect(categoryId).not.toBe("cat-image");
    expect(
      after.categories.find((category) => category.id === categoryId)?.name,
    ).toBe("外部分类");
    expect(
      after.categories.find((category) => category.id === "cat-image")?.name,
    ).toBe("图像生成");
  });

  it("完整备份往返保留所有字段", async () => {
    const prompt = makePrompt({ favorite: true, archived: true });
    await savePrompt(prompt);
    await recordUse(prompt.id);
    const backup = parseBackup(JSON.stringify(await exportBackup()));
    for (const item of (await getSnapshot()).prompts)
      await removePrompt(item.id);
    expect(await importBackup(backup, "skip")).toEqual({
      imported: 10,
      skipped: 0,
    });
    expect((await getSnapshot()).prompts).toEqual(backup.prompts);
  });
});
