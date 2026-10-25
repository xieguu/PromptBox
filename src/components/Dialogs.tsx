import { useEffect, useState, type FormEvent } from "react";
import {
  Check,
  Copy,
  Download,
  FilePlus2,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Modal } from "./Modal";
import type { Backup, Category, MediaAttachment, Prompt } from "../types";
import {
  addCategory,
  getAttachments,
  removeCategory,
  renameCategory,
} from "../data/repository";
import { organizePrompt } from "../lib/organizer";
import { MediaEditor, MediaGallery } from "./PromptMedia";

function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const run = async (action: () => Promise<void>) => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作未完成，请重试。");
    } finally {
      setPending(false);
    }
  };
  return { pending, error, setError, run };
}

function ErrorMessage({ message }: { message: string }) {
  return message ? (
    <p className="inline-error" role="alert">
      {message}
    </p>
  ) : null;
}

export function EditorDialog({
  prompt,
  initialContent = "",
  categories,
  onClose,
  onSave,
}: {
  prompt?: Prompt;
  initialContent?: string;
  categories: Category[];
  onClose: () => void;
  onSave: (prompt: Prompt, media?: MediaAttachment[]) => Promise<void>;
}) {
  const initial = {
    title: prompt?.title ?? "",
    content: prompt?.content ?? initialContent,
    categoryId: prompt?.categoryId ?? categories[0]?.id ?? "",
    tags: prompt?.tags.join("，") ?? "",
    notes: prompt?.notes ?? "",
  };
  const [form, setForm] = useState(initial);
  const [promptId] = useState(() => prompt?.id ?? crypto.randomUUID());
  const [media, setMedia] = useState<MediaAttachment[]>([]);
  const [mediaReady, setMediaReady] = useState(!prompt);
  const [mediaError, setMediaError] = useState("");
  const [mediaDirty, setMediaDirty] = useState(false);
  const { pending, error, setError, run } = useAction();
  useEffect(() => {
    if (!prompt) return;
    let active = true;
    void getAttachments(promptId)
      .then((items) => {
        if (active) {
          setMedia(items);
          setMediaReady(true);
        }
      })
      .catch((cause) => {
        if (active)
          setMediaError(
            cause instanceof Error
              ? cause.message
              : "效果文件读取失败，请重新打开编辑窗口。",
          );
      });
    return () => { active = false; };
  }, [promptId, prompt]);
  const dirty = mediaDirty ||
    Object.keys(form).some(
      (key) => form[key as keyof typeof form] !== initial[key as keyof typeof initial],
    );
  const close = () => {
    if (
      !pending &&
      (!dirty || window.confirm("还有未保存的修改，确定放弃并关闭吗？"))
    )
      onClose();
  };
  const update = (key: keyof typeof form, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!mediaReady || pending) return;
    if (!form.title.trim() || !form.content.trim()) {
      setError("请填写标题和提示词正文。");
      return;
    }
    if (!categories.some((category) => category.id === form.categoryId)) {
      setError("原分类已被修改，请重新选择分类。");
      return;
    }
    const now = new Date().toISOString();
    void run(async () => {
      await onSave({
        ...prompt,
        id: promptId,
        title: form.title,
        content: form.content,
        categoryId: form.categoryId,
        tags: [
          ...new Set(
            form.tags
              .split(/[,，\n]/)
              .map((tag) => tag.trim())
              .filter(Boolean),
          ),
        ],
        notes: form.notes,
        favorite: prompt?.favorite ?? false,
        archived: prompt?.archived ?? false,
        createdAt: prompt?.createdAt ?? now,
        updatedAt: now,
        lastUsedAt: prompt?.lastUsedAt ?? null,
        useCount: prompt?.useCount ?? 0,
      }, mediaDirty ? media : undefined);
      onClose();
    });
  };
  return (
    <Modal
      title={prompt ? "编辑提示词" : "新建提示词"}
      subtitle="让每一个好想法，都有处可寻。"
      wide
      onClose={close}
    >
      <form onSubmit={submit}>
        <div className="modal-body">
          <label className="form-field">
            <span>
              标题 <span className="required">*</span>
            </span>
            <input
              autoFocus
              required
              value={form.title}
              onChange={(event) => update("title", event.target.value)}
              placeholder="给提示词起一个容易找到的名字"
              disabled={pending}
            />
          </label>
          <label className="form-field">
            <span>
              提示词正文 <span className="required">*</span>
            </span>
            <textarea
              className="prompt-editor"
              required
              rows={10}
              value={form.content}
              onChange={(event) => update("content", event.target.value)}
              placeholder="在这里写下或粘贴完整提示词…"
              spellCheck={false}
              disabled={pending}
            />
            <span className="form-help">
              原样保留换行、参数与特殊符号 ·{" "}
              {form.content.length.toLocaleString("zh-CN")} 字符
            </span>
          </label>
          <div className="form-row">
            <label className="form-field">
              分类
              <select
                aria-label="分类"
                value={form.categoryId}
                onChange={(event) => update("categoryId", event.target.value)}
                disabled={pending}
              >
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field">
              标签
              <input
                value={form.tags}
                onChange={(event) => update("tags", event.target.value)}
                placeholder="例如：写实，电影感，负面提示词"
                disabled={pending}
              />
              <span className="form-help">多个标签用中文或英文逗号分隔</span>
            </label>
          </div>
          <label className="form-field">
            <span>
              备注 <span className="optional">可选</span>
            </span>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(event) => update("notes", event.target.value)}
              placeholder="适用模型、使用方式，或你的灵感来源"
              disabled={pending}
            />
          </label>
          {mediaReady ? (
            <MediaEditor
              promptId={promptId}
              items={media}
              onChange={(items) => {
                setMedia(items);
                setMediaDirty(true);
              }}
              disabled={pending}
            />
          ) : (
            <p className="form-help" role="status">{mediaError ? "效果文件未能加载。" : "正在读取效果文件…"}</p>
          )}
          <ErrorMessage message={mediaError} />
          <ErrorMessage message={error} />
        </div>
        <div className="modal-footer">
          <button
            className="btn"
            type="button"
            onClick={close}
            disabled={pending}
          >
            取消
          </button>
          <button className="btn btn-primary" type="submit" disabled={pending || !mediaReady}>
            <Check size={16} />
            {pending ? "正在保存…" : "保存提示词"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function DetailDialog({
  prompt,
  category,
  onClose,
  onCopy,
  onEdit,
}: {
  prompt: Prompt;
  category?: Category;
  onClose: () => void;
  onCopy: () => Promise<void>;
  onEdit: () => void;
}) {
  const { pending, error, run } = useAction();
  return (
    <Modal
      title={prompt.title}
      subtitle={category?.name ?? "提示词详情"}
      wide
      onClose={onClose}
    >
      <div className="modal-body">
        {prompt.tags.length > 0 && (
          <div className="detail-tags">
            {prompt.tags.map((tag) => (
              <span className="tag" key={tag}>
                {tag}
              </span>
            ))}
          </div>
        )}
        <div className={`detail-layout ${prompt.media?.length ? "has-media" : ""}`}>
          <div className="detail-content" tabIndex={0}>
            {prompt.content}
          </div>
          {!!prompt.media?.length && <MediaGallery media={prompt.media} />}
        </div>
        {prompt.notes && (
          <div className="detail-notes">
            <span className="section-label">备注</span>
            <p>{prompt.notes}</p>
          </div>
        )}
        <p className="form-help">
          修改于 {new Date(prompt.updatedAt).toLocaleString("zh-CN")} · 已使用{" "}
          {prompt.useCount} 次 · {prompt.content.length.toLocaleString("zh-CN")}{" "}
          字符
        </p>
        <ErrorMessage message={error} />
      </div>
      <div className="modal-footer">
        <button className="btn" type="button" onClick={onEdit}>
          <Pencil size={16} />
          编辑
        </button>
        <button
          className="btn btn-primary"
          type="button"
          disabled={pending}
          onClick={() => void run(onCopy)}
        >
          <Copy size={16} />
          {pending ? "正在复制…" : "复制完整提示词"}
        </button>
      </div>
    </Modal>
  );
}

export function OrganizerDialog({
  onClose,
  onSave,
  onCopy,
}: {
  onClose: () => void;
  onSave: (content: string) => void;
  onCopy: (content: string) => Promise<void>;
}) {
  const [source, setSource] = useState("");
  const [result, setResult] = useState("");
  const [mergeParagraphs, setMergeParagraphs] = useState(true);
  const [organizedSource, setOrganizedSource] = useState<string | null>(null);
  const { pending, error, setError, run } = useAction();
  const close = () => {
    if (
      !pending &&
      ((!source && !result) ||
        window.confirm("整理器中的内容尚未保存，确定关闭吗？"))
    )
      onClose();
  };
  const organize = () => {
    if (!source.trim()) {
      setError("请先粘贴需要整理的提示词。");
      return;
    }
    if (
      result &&
      organizedSource !== null &&
      !window.confirm("重新整理会替换右侧结果，是否继续？")
    )
      return;
    setError("");
    setResult(organizePrompt(source, { mergeParagraphs }));
    setOrganizedSource(source);
  };
  return (
    <Modal
      title="提示词整理器"
      subtitle="去掉多余格式，保留真正重要的表达。"
      wide
      onClose={close}
    >
      <div className="modal-body">
        <div className="organizer-toolbar">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={mergeParagraphs}
              onChange={(event) => setMergeParagraphs(event.target.checked)}
            />
            合并为连续文本
          </label>
          <button
            className="btn btn-primary"
            type="button"
            onClick={organize}
            disabled={!source.trim()}
          >
            <Sparkles size={16} />
            整理文本
          </button>
        </div>
        <div className="organizer-grid">
          <label className="organizer-pane">
            <span className="section-label">
              整理前 <span>{source.length.toLocaleString("zh-CN")} 字符</span>
            </span>
            <textarea
              autoFocus
              rows={15}
              value={source}
              onChange={(event) => setSource(event.target.value)}
              placeholder="粘贴从其他地方复制的提示词…"
              spellCheck={false}
            />
          </label>
          <label className="organizer-pane">
            <span className="section-label">
              整理后 <span>{result.length.toLocaleString("zh-CN")} 字符</span>
            </span>
            <textarea
              rows={15}
              value={result}
              onChange={(event) => setResult(event.target.value)}
              placeholder="整理后的内容会出现在这里，也可以直接修改"
              spellCheck={false}
            />
          </label>
        </div>
        <p className="form-help">
          清理空格、空行和标题符号；保留权重、变量、括号与代码。保存前可在右侧检查和修改。
        </p>
        {organizedSource !== null && source !== organizedSource && (
          <p className="notice">左侧原文已更改，右侧仍为上次整理结果。</p>
        )}
        <ErrorMessage message={error} />
      </div>
      <div className="modal-footer">
        <button
          className="btn"
          type="button"
          disabled={!result.trim() || pending}
          onClick={() => void run(() => onCopy(result))}
        >
          <Copy size={16} />
          复制结果
        </button>
        <button
          className="btn btn-primary"
          type="button"
          disabled={!result.trim() || pending}
          onClick={() => onSave(result)}
        >
          <FilePlus2 size={16} />
          保存到提示词库
        </button>
      </div>
    </Modal>
  );
}

export function CategoriesDialog({
  categories,
  prompts,
  onClose,
  onChange,
}: {
  categories: Category[];
  prompts: Prompt[];
  onClose: () => void;
  onChange: () => Promise<void>;
}) {
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState("");
  const { pending, error, setError, run } = useAction();
  const deletingCategory = categories.find(
    (category) => category.id === deletingId,
  );
  const count = (id: string) =>
    prompts.filter((prompt) => prompt.categoryId === id).length;
  const create = (event: FormEvent) => {
    event.preventDefault();
    if (!newName.trim()) return;
    void run(async () => {
      await addCategory(newName.trim());
      await onChange();
      setNewName("");
    });
  };
  const rename = (event: FormEvent, id: string) => {
    event.preventDefault();
    if (!editName.trim()) return;
    void run(async () => {
      await renameCategory(id, editName.trim());
      await onChange();
      setEditingId(null);
    });
  };
  const beginDelete = (id: string) => {
    setError("");
    setDeletingId(id);
    setTargetId(categories.find((category) => category.id !== id)?.id ?? "");
  };
  return (
    <Modal
      title="管理分类"
      subtitle="按自己的方式，给灵感分门别类。"
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <div className="modal-body">
        <div className="category-list">
          {categories.map((category) => (
            <div className="category-row" key={category.id}>
              {editingId === category.id ? (
                <form
                  className="category-form"
                  onSubmit={(event) => rename(event, category.id)}
                >
                  <input
                    autoFocus
                    aria-label="分类新名称"
                    required
                    value={editName}
                    disabled={pending}
                    onChange={(event) => setEditName(event.target.value)}
                  />
                  <button
                    className="icon-button"
                    type="submit"
                    aria-label="保存分类名称"
                    disabled={pending || !editName.trim()}
                  >
                    <Check size={17} />
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="取消重命名"
                    disabled={pending}
                    onClick={() => setEditingId(null)}
                  >
                    <X size={17} />
                  </button>
                </form>
              ) : (
                <>
                  <div className="category-name">
                    <span
                      className="category-dot"
                      style={{ backgroundColor: category.color }}
                    />
                    <span>{category.name}</span>
                    <small>{count(category.id)} 条</small>
                  </div>
                  <div className="category-actions">
                    <button
                      className="icon-button"
                      type="button"
                      aria-label={`重命名${category.name}`}
                      title="重命名"
                      disabled={pending}
                      onClick={() => {
                        setEditingId(category.id);
                        setEditName(category.name);
                      }}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      className="icon-button danger-icon"
                      type="button"
                      aria-label={`删除分类${category.name}`}
                      title={
                        categories.length === 1
                          ? "至少保留一个分类"
                          : "删除分类"
                      }
                      disabled={pending || categories.length === 1}
                      onClick={() => beginDelete(category.id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
        {deletingCategory && (
          <div className="category-delete-panel notice">
            <strong>删除「{deletingCategory.name}」？</strong>
            <p>
              其中的 {count(deletingCategory.id)}{" "}
              条提示词（含归档）将移入指定分类，内容会完整保留。
            </p>
            <label className="form-field">
              移入分类
              <select
                aria-label="移入分类"
                value={targetId}
                disabled={pending}
                onChange={(event) => setTargetId(event.target.value)}
              >
                {categories
                  .filter((category) => category.id !== deletingId)
                  .map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
              </select>
            </label>
            <div className="category-actions">
              <button
                className="btn"
                type="button"
                disabled={pending}
                onClick={() => setDeletingId(null)}
              >
                取消
              </button>
              <button
                className="btn btn-danger"
                type="button"
                disabled={pending || !targetId}
                onClick={() =>
                  void run(async () => {
                    await removeCategory(deletingCategory.id, targetId);
                    await onChange();
                    setDeletingId(null);
                  })
                }
              >
                迁移并删除分类
              </button>
            </div>
          </div>
        )}
        <form className="category-form add-category" onSubmit={create}>
          <input
            aria-label="新分类名称"
            value={newName}
            disabled={pending}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="输入新分类名称"
            required
          />
          <button
            className="btn btn-primary"
            type="submit"
            disabled={pending || !newName.trim()}
          >
            <Plus size={16} />
            新增
          </button>
        </form>
        <ErrorMessage message={error} />
      </div>
      <div className="modal-footer">
        <button
          className="btn"
          type="button"
          disabled={pending}
          onClick={onClose}
        >
          完成
        </button>
      </div>
    </Modal>
  );
}

export function BackupDialog({
  onClose,
  onExport,
  onImport,
  onRestore,
  promptCount,
  categoryCount,
}: {
  onClose: () => void;
  onExport: () => Promise<void>;
  onImport: () => void;
  onRestore: () => Promise<void>;
  promptCount: number;
  categoryCount: number;
}) {
  const { pending, error, run } = useAction();
  return (
    <Modal
      title="备份与恢复"
      subtitle="把你的提示词库，妥善留在手边。"
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <div className="modal-body">
        <p className="notice">
          当前保存了 <strong>{promptCount}</strong> 条提示词、
          <strong>{categoryCount}</strong>{" "}
          个分类。数据保存在当前浏览器中；更换浏览器、访问地址或清除网站数据前，请先导出备份。
        </p>
        <div className="backup-option">
          <div>
            <strong>完整备份</strong>
            <p>包含所有提示词、图片与视频效果、分类、标签及收藏与归档状态。</p>
          </div>
          <button
            className="btn"
            type="button"
            disabled={pending}
            onClick={() => void run(onExport)}
          >
            <Download size={16} />
            导出 JSON
          </button>
        </div>
        <div className="backup-option">
          <div>
            <strong>从备份恢复</strong>
            <p>导入前检查格式，由你选择重复记录的处理方式。</p>
          </div>
          <button
            className="btn"
            type="button"
            disabled={pending}
            onClick={onImport}
          >
            <Upload size={16} />
            选择备份
          </button>
        </div>
        <div className="backup-option">
          <div>
            <strong>恢复默认示例</strong>
            <p>仅补充缺失的示例，不清空或替换已有提示词。</p>
          </div>
          <button
            className="btn"
            type="button"
            disabled={pending}
            onClick={() => {
              if (
                window.confirm(
                  "将补充缺失的默认示例，保留所有已有提示词与修改。是否继续？",
                )
              )
                void run(onRestore);
            }}
          >
            <RotateCcw size={16} />
            恢复示例
          </button>
        </div>
        <ErrorMessage message={error} />
      </div>
      <div className="modal-footer">
        <button
          className="btn"
          type="button"
          disabled={pending}
          onClick={onClose}
        >
          完成
        </button>
      </div>
    </Modal>
  );
}

export function ImportDialog({
  backup,
  total,
  duplicates,
  onClose,
  onImport,
}: {
  backup: Backup;
  total: number;
  duplicates: number;
  onClose: () => void;
  onImport: (mode: "skip" | "copy" | "replace") => Promise<void>;
}) {
  const [mode, setMode] = useState<"skip" | "copy" | "replace">("skip");
  const [confirmed, setConfirmed] = useState(false);
  const { pending, error, run } = useAction();
  return (
    <Modal
      title="导入提示词"
      subtitle="备份已通过格式检查，请确认导入方式。"
      onClose={() => {
        if (!pending) onClose();
      }}
    >
      <div className="modal-body">
        <p className="notice">
          包含 <strong>{total}</strong> 条提示词、
          <strong>{backup.categories.length}</strong> 个分类，检测到{" "}
          <strong>{duplicates}</strong> 条重复记录。
        </p>
        <p className="form-help">
          备份时间：{new Date(backup.exportedAt).toLocaleString("zh-CN")}
          。编号相同或标题与正文完全一致时视为重复。
        </p>
        {!!backup.media?.length && <p className="form-help">包含 {backup.media.length} 个图片或视频效果文件，将随对应提示词一起导入。</p>}
        <fieldset className="import-options" disabled={pending}>
          <legend className="section-label">遇到重复记录时</legend>
          <label
            className={`radio-option${mode === "skip" ? " selected" : ""}`}
          >
            <input
              type="radio"
              name="import-mode"
              value="skip"
              checked={mode === "skip"}
              onChange={() => setMode("skip")}
            />
            <span>
              <strong>跳过重复</strong>
              <small>保留已有版本，只导入新记录。</small>
            </span>
          </label>
          <label
            className={`radio-option${mode === "copy" ? " selected" : ""}`}
          >
            <input
              type="radio"
              name="import-mode"
              value="copy"
              checked={mode === "copy"}
              onChange={() => setMode("copy")}
            />
            <span>
              <strong>保留两份</strong>
              <small>为重复提示词创建独立副本。</small>
            </span>
          </label>
          <label
            className={`radio-option${mode === "replace" ? " selected" : ""}`}
          >
            <input
              type="radio"
              name="import-mode"
              value="replace"
              checked={mode === "replace"}
              onChange={() => setMode("replace")}
            />
            <span>
              <strong>覆盖重复</strong>
              <small>使用备份中的版本替换对应记录。</small>
            </span>
          </label>
        </fieldset>
        {mode === "replace" && duplicates > 0 && (
          <label className="checkbox-row replace-confirm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              disabled={pending}
            />
            我确认使用备份版本覆盖 {duplicates} 条重复记录
          </label>
        )}
        <ErrorMessage message={error} />
      </div>
      <div className="modal-footer">
        <button
          className="btn"
          type="button"
          disabled={pending}
          onClick={onClose}
        >
          取消
        </button>
        <button
          className="btn btn-primary"
          type="button"
          disabled={
            pending || (mode === "replace" && duplicates > 0 && !confirmed)
          }
          onClick={() =>
            void run(async () => {
              await onImport(mode);
              onClose();
            })
          }
        >
          <Upload size={16} />
          {pending ? "正在导入…" : "确认导入"}
        </button>
      </div>
    </Modal>
  );
}
