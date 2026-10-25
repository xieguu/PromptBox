import {
  Archive,
  ArchiveRestore,
  Copy,
  Eye,
  Pencil,
  Star,
  Trash2,
  Files,
} from "lucide-react";
import type { Category, Prompt } from "../types";
import type { CSSProperties } from "react";
import { MediaPreview } from "./PromptMedia";

export type CardAction =
  "copy" | "view" | "edit" | "duplicate" | "archive" | "delete" | "favorite";
export function PromptCard({
  prompt,
  category,
  busy,
  onAction,
}: {
  prompt: Prompt;
  category?: Category;
  busy: boolean;
  onAction: (action: CardAction, prompt: Prompt) => void;
}) {
  const date = new Date(prompt.updatedAt).toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return (
    <article
      className="prompt-card"
      aria-label={prompt.title}
      style={{ "--card-accent": category?.color ?? "#b3a0de" } as CSSProperties}
    >
      <div className="card-heading">
        <h2 title={prompt.title}>{prompt.title}</h2>
        <button
          className={`icon-button favorite-button ${prompt.favorite ? "is-favorite" : ""}`}
          aria-label={prompt.favorite ? "取消收藏" : "收藏提示词"}
          aria-pressed={prompt.favorite}
          disabled={busy}
          onClick={() => onAction("favorite", prompt)}
        >
          <Star size={19} fill={prompt.favorite ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="card-category">
        <span
          className="category-dot"
          style={{ background: category?.color ?? "#8b9ab5" }}
        />
        {category?.name ?? "未分类"}
        {prompt.archived && <span className="archived-label">已归档</span>}
      </div>
      <div className={`card-body ${prompt.media?.length ? "has-media" : ""}`}>
        <p className="card-preview">{prompt.content.replace(/\s+/g, " ")}</p>
        {!!prompt.media?.length && (
          <MediaPreview media={prompt.media} onOpen={() => onAction("view", prompt)} />
        )}
      </div>
      <div className="card-tags">
        {prompt.tags.slice(0, 4).map((tag) => (
          <span className="tag" key={tag} title={tag}>
            {tag}
          </span>
        ))}
        {prompt.tags.length > 4 && (
          <span className="tag" title={prompt.tags.slice(4).join("、")}>
            +{prompt.tags.length - 4}
          </span>
        )}
      </div>
      <div className="card-meta">
        <time dateTime={prompt.updatedAt}>修改于 {date}</time>
        <span>
          已使用 <b>{prompt.useCount}</b> 次
        </span>
      </div>
      <div className="card-actions">
        <div className="card-primary-actions">
          <button
            className="btn btn-primary btn-small"
            disabled={busy}
            onClick={() => onAction("copy", prompt)}
          >
            <Copy size={15} />
            复制
          </button>
          <button
            className="btn btn-small"
            onClick={() => onAction("view", prompt)}
          >
            <Eye size={15} />
            查看
          </button>
          <button
            className="btn btn-small"
            disabled={busy}
            onClick={() => onAction("edit", prompt)}
          >
            <Pencil size={14} />
            编辑
          </button>
        </div>
        <div className="card-secondary-actions">
          <button
            className="icon-button"
            title="复制一份"
            aria-label="复制一份"
            disabled={busy}
            onClick={() => onAction("duplicate", prompt)}
          >
            <Files size={16} />
          </button>
          <button
            className="icon-button"
            title={prompt.archived ? "取消归档" : "归档"}
            aria-label={prompt.archived ? "取消归档" : "归档"}
            disabled={busy}
            onClick={() => onAction("archive", prompt)}
          >
            {prompt.archived ? (
              <ArchiveRestore size={17} />
            ) : (
              <Archive size={17} />
            )}
          </button>
          <button
            className="icon-button danger-icon"
            title="删除"
            aria-label="删除提示词"
            disabled={busy}
            onClick={() => onAction("delete", prompt)}
          >
            <Trash2 size={16} />
          </button>
        </div>
      </div>
    </article>
  );
}
