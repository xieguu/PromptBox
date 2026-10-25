import { useEffect, useId, useRef, useState } from "react";
import { Download, ImagePlus, Images, Play, X, ZoomIn, ZoomOut } from "lucide-react";
import type { MediaAttachment, MediaMeta } from "../types";
import { getAttachment } from "../data/repository";
import { MAX_MEDIA_BYTES, MAX_MEDIA_COUNT, MEDIA_ACCEPT, validateMediaFile } from "../lib/media";
import "../media.css";

function readableSize(size: number): string {
  return size < 1024 * 1024
    ? `${Math.max(1, Math.round(size / 1024))} KB`
    : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function useBlobUrl(blob?: Blob): string | undefined {
  const [source, setSource] = useState<{ blob: Blob; url: string }>();
  useEffect(() => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    setSource({ blob, url });
    return () => URL.revokeObjectURL(url);
  }, [blob]);
  return source?.blob === blob ? source?.url : undefined;
}

function useStoredMedia(meta: MediaMeta | undefined, enabled = true) {
  const [result, setResult] = useState<{
    id: string;
    item?: MediaAttachment;
    error?: string;
  }>();
  useEffect(() => {
    if (!meta || !enabled) return;
    let active = true;
    void getAttachment(meta.id).then(
      (item) => {
        if (active) setResult({
          id: meta.id,
          ...(item ? { item } : { error: "效果文件不存在，请重新添加。" }),
        });
      },
      () => {
        if (active) setResult({ id: meta.id, error: "读取效果文件失败，请重新打开。" });
      },
    );
    return () => { active = false; };
  }, [meta?.id, enabled]);
  const current = result?.id === meta?.id ? result : undefined;
  const url = useBlobUrl(current?.item?.blob);
  return { url, error: current?.error };
}

function MediaThumbnail({ item }: { item: MediaAttachment }) {
  const url = useBlobUrl(item.blob);
  const [failed, setFailed] = useState(false);
  if (failed) return <span className="media-thumb-message">预览不可用</span>;
  if (!url) return <span className="media-thumb-message">加载中</span>;
  return item.type.startsWith("video/") ? (
    <>
      <video src={url} muted playsInline preload="metadata" aria-label={item.name}
        onError={() => setFailed(true)} />
      <span className="media-play"><Play size={18} fill="currentColor" /></span>
    </>
  ) : (
    <img src={url} alt={item.name} onError={() => setFailed(true)} />
  );
}

export function MediaEditor({ promptId, items, onChange, disabled = false }: {
  promptId: string;
  items: MediaAttachment[];
  onChange: (items: MediaAttachment[]) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const helpId = useId();
  const [error, setError] = useState("");
  return (
    <section className="media-editor" aria-label="生成效果附件">
      <div className="media-editor-heading">
        <div>
          <h3>生成效果 <span>选填 · {items.length}/{MAX_MEDIA_COUNT}</span></h3>
          <p id={helpId}>添加已生成的图片或视频，单个不超过 {MAX_MEDIA_BYTES / (1024 * 1024)} MB。</p>
        </div>
        <button type="button" className="btn btn-small" disabled={disabled || items.length >= MAX_MEDIA_COUNT}
          onClick={() => input.current?.click()}>
          <ImagePlus size={16} />添加效果
        </button>
      </div>
      <input ref={input} type="file" hidden multiple accept={MEDIA_ACCEPT}
        disabled={disabled} aria-label="添加效果图片或视频" aria-describedby={helpId}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (!files.length) return;
          try {
            if (items.length + files.length > MAX_MEDIA_COUNT)
              throw new Error(`每条提示词最多添加 ${MAX_MEDIA_COUNT} 个效果文件。`);
            files.forEach(validateMediaFile);
            const added = files.map((file): MediaAttachment => ({
              id: crypto.randomUUID(), promptId, name: file.name,
              type: file.type, size: file.size, createdAt: new Date().toISOString(), blob: file,
            }));
            onChange([...items, ...added]);
            setError("");
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "添加效果文件失败。");
          }
        }} />
      {error && <p className="media-error" role="alert">{error}</p>}
      {items.length > 0 && (
        <div className="media-editor-list">
          {items.map((item) => (
            <figure className="media-editor-item" key={item.id}>
              <div className="media-thumb"><MediaThumbnail item={item} /></div>
              <figcaption title={item.name}>{item.name}</figcaption>
              <span className="media-item-size">{readableSize(item.size)}</span>
              <button type="button" className="media-remove" disabled={disabled}
                aria-label={`移除 ${item.name}`} title="移除此效果"
                onClick={() => { onChange(items.filter((current) => current.id !== item.id)); setError(""); }}>
                <X size={14} />
              </button>
            </figure>
          ))}
        </div>
      )}
    </section>
  );
}

export function MediaPreview({ media, onOpen }: {
  media: MediaMeta[];
  onOpen: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const first = media[0];
  const { url, error } = useStoredMedia(first, visible);
  const [failedId, setFailedId] = useState<string>();
  useEffect(() => {
    if (!button.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: "120px" });
    observer.observe(button.current);
    return () => observer.disconnect();
  }, [first?.id]);
  if (!first) return null;
  const failed = failedId === first.id;
  return (
    <button ref={button} type="button" className="media-preview" onClick={onOpen}
      aria-label="查看生成效果" title={`查看生成效果 · ${media.length} 个文件`}>
      {error || failed ? (
        <span className="media-preview-message">预览不可用<br />点击查看</span>
      ) : url ? first.type.startsWith("video/") ? (
        <>
          <video src={url} muted playsInline preload="metadata" aria-hidden="true"
            onError={() => setFailedId(first.id)} />
          <span className="media-play"><Play size={20} fill="currentColor" /></span>
        </>
      ) : (
        <img src={url} alt={first.name} loading="lazy" onError={() => setFailedId(first.id)} />
      ) : <Images size={24} aria-hidden="true" />}
      <span className="media-count">{first.type.startsWith("video/") ? "视频" : "图片"}{media.length > 1 ? ` +${media.length - 1}` : ""}</span>
    </button>
  );
}

function GalleryAsset({ item }: { item: MediaMeta }) {
  const { url, error } = useStoredMedia(item);
  const [failed, setFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const isVideo = item.type.startsWith("video/");
  return (
    <>
      <div className={`media-stage${zoomed ? " is-zoomed" : ""}`}>
        {error ? <p className="media-error" role="alert">{error}</p> : !url ? (
          <p className="media-loading" role="status">正在读取效果…</p>
        ) : failed ? (
          <p className="media-error" role="alert">{isVideo ? "视频无法播放" : "图片无法显示"}，请下载原文件查看。</p>
        ) : isVideo ? (
          <video src={url} controls playsInline preload="metadata" aria-label={item.name}
            onError={() => setFailed(true)} />
        ) : (
          <button type="button" className="media-image-button" aria-label={zoomed ? "缩小图片" : "放大图片"}
            onClick={() => setZoomed(!zoomed)}>
            <img src={url} alt={item.name} onError={() => setFailed(true)} />
          </button>
        )}
      </div>
      <div className="media-caption">
        <span title={item.name}>{item.name}<small>{readableSize(item.size)}</small></span>
        <div className="media-gallery-actions">
          {!isVideo && url && !failed && (
            <button type="button" className="icon-button" title={zoomed ? "适应窗口" : "原尺寸查看"}
              aria-label={zoomed ? "适应窗口" : "原尺寸查看"} onClick={() => setZoomed(!zoomed)}>
              {zoomed ? <ZoomOut size={17} /> : <ZoomIn size={17} />}
            </button>
          )}
          {url && <a className="icon-button media-download" href={url} download={item.name}
            title="下载原文件" aria-label={`下载 ${item.name}`}><Download size={17} /></a>}
        </div>
      </div>
    </>
  );
}

export function MediaGallery({ media }: { media: MediaMeta[] }) {
  const [selectedId, setSelectedId] = useState(media[0]?.id);
  const selected = media.find((item) => item.id === selectedId) ?? media[0];
  if (!selected) return null;
  return (
    <section className="media-gallery" aria-label="生成效果">
      <div className="media-gallery-heading"><h3>生成效果</h3><span>{media.length} 个文件</span></div>
      <GalleryAsset key={selected.id} item={selected} />
      {media.length > 1 && (
        <div className="media-gallery-tabs" aria-label="切换生成效果">
          {media.map((item, index) => (
            <button type="button" key={item.id}
              className={`media-gallery-tab${selected.id === item.id ? " is-selected" : ""}`}
              aria-pressed={selected.id === item.id} aria-label={`查看 ${item.name}`} title={item.name}
              onClick={() => setSelectedId(item.id)}>
              {item.type.startsWith("video/") ? <Play size={14} /> : <Images size={14} />}
              <span>{index + 1}. {item.name}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
