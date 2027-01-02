import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronLeft,
  ChevronRight,
  Database,
  FileText,
  FolderOpen,
  HardDrive,
  Plus,
  SearchX,
  ShieldCheck,
  Sparkles,
  AlertCircle,
  ArrowUpDown,
} from "lucide-react";
import type { Backup, Category, Prompt, Snapshot } from "./types";
import * as repository from "./data/repository";
import { Navigation } from "./components/Navigation";
import type { View } from "./components/Navigation";
import { PromptCard } from "./components/PromptCard";
import type { CardAction } from "./components/PromptCard";
import { Modal } from "./components/Modal";
import { ToastNotice } from "./components/ToastNotice";
import {
  BackupDialog,
  CategoriesDialog,
  DetailDialog,
  EditorDialog,
  ImportDialog,
  OrganizerDialog,
} from "./components/Dialogs";

type Dialog =
  | { type: "editor"; prompt?: Prompt; content?: string }
  | { type: "detail"; id: string }
  | { type: "organizer" }
  | { type: "categories" }
  | { type: "backup" }
  | { type: "import"; backup: Backup; total: number; duplicates: number }
  | { type: "delete"; prompt: Prompt }
  | null;
type Toast = { text: string; error: boolean } | null;
const viewNames: Record<View, string> = {
  all: "全部提示词",
  favorites: "我的收藏",
  recent: "最近使用",
  archived: "已归档",
};
const PAGE_SIZE = 12;
const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "操作未完成，请重试。";

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>({
    prompts: [],
    categories: [],
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [sort, setSort] = useState("updated");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [manualCopy, setManualCopy] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const readVersion = useRef(0);
  const notify = useCallback(
    (text: string, error = false) => setToast({ text, error }),
    [],
  );
  const refresh = useCallback(async () => {
    const version = ++readVersion.current;
    const next = await repository.getSnapshot();
    if (version === readVersion.current) setSnapshot(next);
  }, []);

  useEffect(() => {
    let active = true;
    repository
      .initialize()
      .then((data) => {
        if (active) {
          setSnapshot(data);
          setLoading(false);
        }
      })
      .catch((error) => {
        if (active) {
          setLoadError(errorMessage(error));
          setLoading(false);
        }
      });
    const unsubscribe = repository.subscribe(() => {
      if (active)
        void refresh().catch((error) => notify(errorMessage(error), true));
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [refresh, notify]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.error ? 7000 : 3200);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    setPage(1);
  }, [view, query, categoryId, sort]);
  useEffect(() => {
    const createFromPlugin = (event: Event) => {
      const content: unknown = (event as CustomEvent).detail;
      if (typeof content === "string" && content.trim()) {
        setDialog({ type: "editor", content });
      }
    };
    window.addEventListener("promptbox:create-prompt", createFromPlugin);
    return () =>
      window.removeEventListener("promptbox:create-prompt", createFromPlugin);
  }, []);
  useEffect(() => {
    if (categoryId && !snapshot.categories.some((c) => c.id === categoryId))
      setCategoryId("");
  }, [snapshot.categories, categoryId]);
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (
        event.key === "/" &&
        !dialog &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) &&
        !target.isContentEditable
      ) {
        event.preventDefault();
        document
          .querySelector<HTMLInputElement>('[aria-label="搜索提示词"]')
          ?.focus();
      }
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [dialog]);

  const categoryMap = useMemo(
    () => new Map<string, Category>(snapshot.categories.map((c) => [c.id, c])),
    [snapshot.categories],
  );
  const activePrompts = snapshot.prompts.filter((p) => !p.archived);
  const counts = {
    all: activePrompts.length,
    favorites: activePrompts.filter((p) => p.favorite).length,
    recent: activePrompts.filter((p) => p.lastUsedAt).length,
    archived: snapshot.prompts.length - activePrompts.length,
  };
  const filtered = useMemo(() => {
    const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return snapshot.prompts
      .filter((p) => {
        if (view === "archived" ? !p.archived : p.archived) return false;
        if (view === "favorites" && !p.favorite) return false;
        if (view === "recent" && !p.lastUsedAt) return false;
        if (categoryId && p.categoryId !== categoryId) return false;
        const haystack = [
          p.title,
          p.content,
          categoryMap.get(p.categoryId)?.name ?? "",
          ...p.tags,
        ]
          .join("\n")
          .toLocaleLowerCase();
        return terms.every((term) => haystack.includes(term));
      })
      .sort((a, b) => {
        if (view === "recent")
          return (b.lastUsedAt ?? "").localeCompare(a.lastUsedAt ?? "");
        if (sort === "title") return a.title.localeCompare(b.title, "zh-CN");
        if (sort === "usage")
          return (
            b.useCount - a.useCount || b.updatedAt.localeCompare(a.updatedAt)
          );
        return (
          b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)
        );
      });
  }, [snapshot.prompts, view, query, categoryId, categoryMap, sort]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const visible = filtered.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const detailPrompt =
    dialog?.type === "detail"
      ? snapshot.prompts.find((p) => p.id === dialog.id)
      : undefined;

  async function copyText(content: string, prompt?: Prompt) {
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("当前浏览器不支持剪贴板写入");
      await navigator.clipboard.writeText(content);
    } catch {
      setManualCopy(content);
      notify("剪贴板访问失败，可在窗口中手动复制。", true);
      return;
    }
    if (prompt) {
      try {
        await repository.recordUse(prompt.id);
        await refresh();
      } catch (error) {
        notify(`正文已复制，但使用次数保存失败：${errorMessage(error)}`, true);
        return;
      }
    }
    notify("已复制到剪贴板");
  }

  async function perform(action: CardAction, prompt: Prompt) {
    if (action === "view") {
      setDialog({ type: "detail", id: prompt.id });
      return;
    }
    if (action === "edit") {
      setDialog({ type: "editor", prompt });
      return;
    }
    if (action === "delete") {
      setDialog({ type: "delete", prompt });
      return;
    }
    setBusyIds((ids) => new Set(ids).add(prompt.id));
    try {
      if (action === "copy") await copyText(prompt.content, prompt);
      if (action === "favorite") {
        await repository.patchPrompt(prompt.id, { favorite: !prompt.favorite });
        notify(prompt.favorite ? "已取消收藏" : "已加入收藏");
      }
      if (action === "archive") {
        await repository.patchPrompt(prompt.id, { archived: !prompt.archived });
        notify(
          prompt.archived ? "已移回提示词库" : "已归档，可在「已归档」中找回",
        );
      }
      if (action === "duplicate") {
        await repository.duplicatePrompt(prompt.id);
        notify("已创建独立副本");
      }
      await refresh();
    } catch (error) {
      notify(errorMessage(error), true);
    } finally {
      setBusyIds((ids) => {
        const next = new Set(ids);
        next.delete(prompt.id);
        return next;
      });
    }
  }

  async function downloadBackup() {
    if (exporting) return;
    setExporting(true);
    try {
      const backup = await repository.exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `PromptBox-备份-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      notify(`已导出 ${backup.prompts.length} 条提示词、${backup.media?.length ?? 0} 个效果文件及全部分类`);
    } finally {
      setExporting(false);
    }
  }
  async function readImport(file: File | undefined) {
    if (!file) return;
    setImporting(true);
    try {
      const backup = repository.parseBackup(await file.text());
      const info = await repository.inspectImport(backup);
      setDialog({ type: "import", backup, ...info });
    } catch (error) {
      notify(`导入失败：${errorMessage(error)}`, true);
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }
  const chooseImport = () => fileInput.current?.click();

  return (
    <div className="app-shell">
      <header className="hero">
        <div className="hero-inner">
          <div className="brand">
            <div className="brand-line">
              <img
                className="brand-mascot"
                src="./mascot.svg"
                alt=""
                width="56"
                height="56"
              />
              <h1>PromptBox</h1>
              <span className="local-badge">
                <i />
                本地保存
              </span>
            </div>
            <p>收好灵感，轻松创作。</p>
          </div>
          <div className="header-actions">
            <a className="btn archive-link" href="./archive/index.html" aria-label="API 归档库"><Database size={17} />API 归档库</a>
            <button
              className="btn"
              aria-label="导入提示词"
              title="导入提示词"
              disabled={loading || importing || !!loadError}
              onClick={chooseImport}
            >
              <ArrowDownToLine size={17} />
              {importing ? "读取中…" : "导入"}
            </button>
            <button
              className="btn"
              aria-label="导出提示词"
              title="导出提示词"
              disabled={loading || exporting || !!loadError}
              onClick={() =>
                void downloadBackup().catch((error) =>
                  notify(errorMessage(error), true),
                )
              }
            >
              <ArrowUpFromLine size={17} />
              {exporting ? "导出中…" : "导出"}
            </button>
            <button
              className="btn"
              aria-label="备份与恢复"
              title="备份与恢复"
              disabled={loading || !!loadError}
              onClick={() => setDialog({ type: "backup" })}
            >
              <Database size={17} />
              备份
            </button>
            <button
              className="btn btn-primary"
              disabled={loading || !!loadError}
              onClick={() => setDialog({ type: "editor" })}
            >
              <Plus size={19} />
              新建提示词
            </button>
          </div>
        </div>
      </header>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label="导入 JSON 文件"
        onChange={(e) => void readImport(e.target.files?.[0])}
      />
      <main className="main-content">
        <Navigation
          view={view}
          onView={setView}
          query={query}
          onQuery={setQuery}
          categories={snapshot.categories}
          categoryId={categoryId}
          onCategory={setCategoryId}
          counts={counts}
          onManage={() => setDialog({ type: "categories" })}
        />
        <section className="organizer-banner">
          <div className="organizer-banner-icon">
            <Sparkles size={22} />
          </div>
          <div className="organizer-banner-copy">
            <h2>灵感工具</h2>
          </div>
          <button
            className="btn"
            aria-label="提示词整理器"
            onClick={() => setDialog({ type: "organizer" })}
          >
            <Sparkles size={16} />
            整理提示词
          </button>
          <div id="promptbox-plugin-toolbar" />
        </section>
        <div className="list-heading">
          <div>
            <h2>{viewNames[view]}</h2>
            <span className="result-count">
              {query || categoryId
                ? `找到 ${filtered.length} 条`
                : `${filtered.length} 条提示词`}
            </span>
          </div>
          <label className="sort-control">
            <ArrowUpDown size={14} />
            <select
              aria-label="排序方式"
              value={view === "recent" ? "recent" : sort}
              disabled={view === "recent"}
              onChange={(e) => setSort(e.target.value)}
            >
              {view === "recent" && (
                <option value="recent">最近使用优先</option>
              )}
              <option value="updated">最近修改优先</option>
              <option value="usage">使用次数优先</option>
              <option value="title">按标题排序</option>
            </select>
          </label>
        </div>
        {loading ? (
          <div className="empty-state">
            <Database size={32} />
            <h3>正在打开你的提示词库…</h3>
          </div>
        ) : loadError ? (
          <div className="empty-state error-state">
            <AlertCircle size={36} />
            <h3>本地存储无法打开</h3>
            <p>{loadError}</p>
            <p>请检查浏览器是否允许此站点保存数据。</p>
            <button className="btn" onClick={() => location.reload()}>
              重新加载
            </button>
          </div>
        ) : visible.length > 0 ? (
          <div className="prompt-grid">
            {visible.map((prompt) => (
              <PromptCard
                key={prompt.id}
                prompt={prompt}
                category={categoryMap.get(prompt.categoryId)}
                busy={busyIds.has(prompt.id)}
                onAction={(action, p) => void perform(action, p)}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            {query || categoryId ? (
              <SearchX size={40} />
            ) : (
              <FolderOpen size={40} />
            )}
            <h3>
              {query || categoryId
                ? "没有找到匹配的提示词"
                : view === "favorites"
                  ? "把常用的提示词收藏在这里"
                  : view === "recent"
                    ? "还没有使用记录"
                    : view === "archived"
                      ? "归档里空空如也"
                      : "从第一条提示词开始"}
            </h3>
            <p>
              {query || categoryId
                ? "换个关键词，或试试其他分类。"
                : view === "favorites"
                  ? "点击卡片右上角的星标，下次更快找到它。"
                  : view === "recent"
                    ? "复制使用提示词后，会自动出现在这里。"
                    : view === "archived"
                      ? "暂时不用的提示词可以归档，随时恢复。"
                      : "保存你的灵感，让好用的表达不再散落各处。"}
            </p>
            {query || categoryId ? (
              <button
                className="btn"
                onClick={() => {
                  setQuery("");
                  setCategoryId("");
                }}
              >
                清除筛选
              </button>
            ) : (
              view === "all" && (
                <button
                  className="btn btn-primary"
                  onClick={() => setDialog({ type: "editor" })}
                >
                  <Plus size={17} />
                  新建提示词
                </button>
              )
            )}
          </div>
        )}
        {totalPages > 1 && (
          <nav className="pagination" aria-label="分页">
            <span>
              共 {filtered.length} 条 · 每页 {PAGE_SIZE} 条
            </span>
            <div>
              <button
                className="icon-button"
                aria-label="上一页"
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
              >
                <ChevronLeft size={18} />
              </button>
              <span>
                {currentPage} / {totalPages}
              </span>
              <button
                className="icon-button"
                aria-label="下一页"
                disabled={currentPage >= totalPages}
                onClick={() => setPage(currentPage + 1)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </nav>
        )}
        <footer className="app-footer">
          <span>
            <ShieldCheck size={15} />
            提示词库保存在此浏览器本地
          </span>
          <span>
            <HardDrive size={14} />
            定期备份，让灵感安心留存
            <span className="footer-version">PromptBox 1.0</span>
          </span>
        </footer>
      </main>
      {dialog?.type === "editor" && (
        <EditorDialog
          key={dialog.prompt?.id ?? "new"}
          prompt={dialog.prompt}
          initialContent={dialog.content}
          categories={snapshot.categories}
          onClose={() => setDialog(null)}
          onSave={async (prompt, media) => {
            await repository.savePrompt(prompt, media);
            await refresh();
            setDialog(null);
            notify("提示词已保存");
          }}
        />
      )}
      {dialog?.type === "detail" &&
        (detailPrompt ? (
          <DetailDialog
            prompt={detailPrompt}
            category={categoryMap.get(detailPrompt.categoryId)}
            onClose={() => setDialog(null)}
            onCopy={() => copyText(detailPrompt.content, detailPrompt)}
            onEdit={() => setDialog({ type: "editor", prompt: detailPrompt })}
          />
        ) : (
          <Modal title="提示词已被删除" onClose={() => setDialog(null)}>
            <div className="modal-body">
              <p>这条提示词已在其他窗口中删除。</p>
            </div>
          </Modal>
        ))}
      {dialog?.type === "organizer" && (
        <OrganizerDialog
          onClose={() => setDialog(null)}
          onSave={(content) => setDialog({ type: "editor", content })}
          onCopy={(content) => copyText(content)}
        />
      )}
      {dialog?.type === "categories" && (
        <CategoriesDialog
          categories={snapshot.categories}
          prompts={snapshot.prompts}
          onClose={() => setDialog(null)}
          onChange={refresh}
        />
      )}
      {dialog?.type === "backup" && (
        <BackupDialog
          promptCount={snapshot.prompts.length}
          categoryCount={snapshot.categories.length}
          onClose={() => setDialog(null)}
          onExport={downloadBackup}
          onImport={chooseImport}
          onRestore={async () => {
            const count = await repository.restoreExamples();
            await refresh();
            notify(
              count
                ? `已补充 ${count} 条示例，现有提示词保持不变`
                : "示例已齐全，未改动任何提示词",
            );
          }}
        />
      )}
      {dialog?.type === "import" && (
        <ImportDialog
          backup={dialog.backup}
          total={dialog.total}
          duplicates={dialog.duplicates}
          onClose={() => setDialog(null)}
          onImport={async (mode) => {
            const result = await repository.importBackup(dialog.backup, mode);
            await refresh();
            setDialog(null);
            notify(
              `导入完成：写入 ${result.imported} 条，跳过 ${result.skipped} 条`,
            );
          }}
        />
      )}
      {dialog?.type === "delete" && (
        <Modal
          title="删除这条提示词？"
          subtitle="删除后无法撤销，请确认已不再需要。"
          onClose={() => {
            if (!deleting) setDialog(null);
          }}
        >
          <div className="modal-body">
            <div className="delete-preview">
              <FileText size={20} />
              <strong>{dialog.prompt.title}</strong>
            </div>
            {!!dialog.prompt.media?.length && <p className="form-help">同时删除这条提示词的 {dialog.prompt.media.length} 个效果文件。</p>}
          </div>
          <footer className="modal-footer">
            <button
              className="btn"
              disabled={deleting}
              onClick={() => setDialog(null)}
            >
              取消
            </button>
            <button
              className="btn btn-danger"
              disabled={deleting}
              onClick={async () => {
                setDeleting(true);
                try {
                  await repository.removePrompt(dialog.prompt.id);
                  await refresh();
                  setDialog(null);
                  notify("提示词已删除");
                } catch (error) {
                  notify(errorMessage(error), true);
                } finally {
                  setDeleting(false);
                }
              }}
            >
              {deleting ? "删除中…" : "确认删除"}
            </button>
          </footer>
        </Modal>
      )}
      {manualCopy !== null && (
        <Modal
          title="手动复制提示词"
          subtitle="浏览器未允许剪贴板访问。点击下方文本框，按 Ctrl+A、Ctrl+C 复制。"
          onClose={() => setManualCopy(null)}
        >
          <div className="modal-body">
            <textarea
              className="manual-copy"
              aria-label="手动复制正文"
              readOnly
              value={manualCopy}
              onFocus={(e) => e.currentTarget.select()}
              autoFocus
            />
          </div>
          <footer className="modal-footer">
            <button
              className="btn btn-primary"
              onClick={() => setManualCopy(null)}
            >
              完成
            </button>
          </footer>
        </Modal>
      )}
      {toast && (
        <ToastNotice
          text={toast.text}
          error={toast.error}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
}
