import type { Backup, BackupMedia, Category, MediaAttachment, MediaMeta, Prompt } from "../types";
import { MAX_MEDIA_COUNT, validateBase64, validateMediaFile, validateMediaSizeAndType } from "../lib/media";

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label}必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string, allowEmpty = false): string {
  if (typeof value !== "string" || (!allowEmpty && !value.trim())) {
    throw new Error(`${label}必须是${allowEmpty ? "" : "非空"}文本。`);
  }
  return value;
}

function timestamp(value: unknown, label: string): string {
  const result = string(value, label);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(result) ||
    !Number.isFinite(Date.parse(result)) ||
    new Date(result).toISOString().slice(0, 19) !== result.slice(0, 19)
  ) {
    throw new Error(`${label}必须是有效的 ISO UTC 时间。`);
  }
  return result;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${label}必须是布尔值。`);
  return value;
}

export function validateCategory(value: unknown, label = "分类"): Category {
  const data = record(value, label);
  const color = string(data.color, `${label}颜色`);
  if (!/^#[\da-f]{6}$/i.test(color))
    throw new Error(`${label}颜色必须是六位十六进制颜色。`);
  return {
    id: string(data.id, `${label} ID`),
    name: string(data.name, `${label}名称`),
    color,
  };
}

export function validateMediaMeta(value: unknown, label = "附件"): MediaMeta {
  const data = record(value, label);
  validateMediaSizeAndType(data.size, data.type);
  return {
    id: string(data.id, `${label} ID`),
    name: string(data.name, `${label}名称`),
    type: data.type as string,
    size: data.size as number,
    createdAt: timestamp(data.createdAt, `${label}创建时间`),
  };
}

export function validateAttachment(value: MediaAttachment): MediaAttachment {
  const meta = validateMediaMeta(value);
  validateMediaFile(value.blob);
  if (value.blob.size !== meta.size || value.blob.type !== meta.type)
    throw new Error("附件内容与文件信息不符。");
  return { ...meta, promptId: string(value.promptId, "附件所属提示词 ID"), blob: value.blob };
}

function validateMediaList(value: unknown): MediaMeta[] {
  if (!Array.isArray(value) || value.length > MAX_MEDIA_COUNT)
    throw new Error(`每条提示词最多保存 ${MAX_MEDIA_COUNT} 个效果文件。`);
  const media = value.map((item) => validateMediaMeta(item));
  if (new Set(media.map((item) => item.id)).size !== media.length)
    throw new Error("提示词存在重复的附件 ID。");
  return media;
}

export function validatePrompt(value: unknown, label = "提示词"): Prompt {
  const data = record(value, label);
  if (
    !Array.isArray(data.tags) ||
    !data.tags.every((tag) => typeof tag === "string" && tag.trim())
  ) {
    throw new Error(`${label}标签必须是非空文本数组。`);
  }
  if (
    typeof data.useCount !== "number" ||
    !Number.isSafeInteger(data.useCount) ||
    data.useCount < 0
  ) {
    throw new Error(`${label}使用次数必须是非负整数。`);
  }
  return {
    id: string(data.id, `${label} ID`),
    title: string(data.title, `${label}标题`),
    content: string(data.content, `${label}正文`),
    categoryId: string(data.categoryId, `${label}分类 ID`),
    tags: [...data.tags] as string[],
    notes: string(data.notes, `${label}备注`, true),
    favorite: boolean(data.favorite, `${label}收藏状态`),
    archived: boolean(data.archived, `${label}归档状态`),
    createdAt: timestamp(data.createdAt, `${label}创建时间`),
    updatedAt: timestamp(data.updatedAt, `${label}修改时间`),
    lastUsedAt:
      data.lastUsedAt === null
        ? null
        : timestamp(data.lastUsedAt, `${label}使用时间`),
    useCount: data.useCount,
    ...(data.exampleKey === undefined
      ? {}
      : { exampleKey: string(data.exampleKey, `${label}示例标记`) }),
    ...(data.media === undefined ? {} : { media: validateMediaList(data.media) }),
  };
}

export function validateBackup(value: unknown): Backup {
  const data = record(value, "备份");
  if (data.format !== "promptbox" || (data.version !== 1 && data.version !== 2)) {
    throw new Error(
      "不是受支持的 PromptBox JSON 备份（format: promptbox，version: 1 或 2）。",
    );
  }
  if (!Array.isArray(data.categories) || !Array.isArray(data.prompts)) {
    throw new Error("备份必须包含 categories 和 prompts 数组。");
  }
  const categories = data.categories.map((item, index) =>
    validateCategory(item, `分类 ${index + 1}`),
  );
  const prompts = data.prompts.map((item, index) =>
    validatePrompt(item, `提示词 ${index + 1}`),
  );
  const categoryIds = new Set(categories.map((category) => category.id));
  if (categoryIds.size !== categories.length)
    throw new Error("备份内存在重复的分类 ID。");
  const categoryNames = new Set(
    categories.map((category) => category.name.trim().toLocaleLowerCase()),
  );
  if (categoryNames.size !== categories.length)
    throw new Error("备份内存在重复的分类名称。");
  if (new Set(prompts.map((prompt) => prompt.id)).size !== prompts.length)
    throw new Error("备份内存在重复的提示词 ID。");
  for (const prompt of prompts) {
    if (!categoryIds.has(prompt.categoryId))
      throw new Error(`提示词“${prompt.title}”引用了不存在的分类。`);
  }
  let media: BackupMedia[] = [];
  if (data.version === 1) {
    if (prompts.some((prompt) => prompt.media?.length) || data.media !== undefined)
      throw new Error("含效果文件的备份必须使用 version: 2。");
  } else {
    if (!Array.isArray(data.media)) throw new Error("版本 2 备份必须包含 media 数组。");
    media = data.media.map((item) => {
      const value = record(item, "附件");
      const meta = validateMediaMeta(value);
      validateBase64(value.data, meta.size);
      return { ...meta, promptId: string(value.promptId, "附件所属提示词 ID"), data: value.data };
    });
    const byId = new Map(media.map((item) => [item.id, item]));
    if (byId.size !== media.length) throw new Error("备份存在重复的附件 ID。");
    const referenced = new Set<string>();
    for (const prompt of prompts) {
      for (const meta of prompt.media ?? []) {
        const item = byId.get(meta.id);
        if (!item || item.promptId !== prompt.id || item.name !== meta.name ||
            item.size !== meta.size || item.type !== meta.type || item.createdAt !== meta.createdAt)
          throw new Error(`提示词“${prompt.title}”的附件缺失或信息不一致。`);
        if (referenced.has(meta.id)) throw new Error("附件不能由多条提示词共用 ID。");
        referenced.add(meta.id);
      }
    }
    if (referenced.size !== media.length) throw new Error("备份存在未关联提示词的附件。");
  }
  return {
    format: "promptbox",
    version: data.version,
    exportedAt: timestamp(data.exportedAt, "导出时间"),
    categories,
    prompts,
    ...(data.version === 2 ? { media } : {}),
  };
}

export function parseBackup(text: string): Backup {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("文件不是有效的 JSON，请选择 PromptBox 导出的备份。");
  }
  return validateBackup(value);
}
