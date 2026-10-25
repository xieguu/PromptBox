import {
  Archive,
  Clock3,
  Grid2X2,
  Search,
  Star,
  X,
  SlidersHorizontal,
} from "lucide-react";
import type { Category } from "../types";
export type View = "all" | "favorites" | "recent" | "archived";
export function Navigation({
  view,
  onView,
  query,
  onQuery,
  categories,
  categoryId,
  onCategory,
  counts,
  onManage,
}: {
  view: View;
  onView: (v: View) => void;
  query: string;
  onQuery: (v: string) => void;
  categories: Category[];
  categoryId: string;
  onCategory: (v: string) => void;
  counts: Record<View, number>;
  onManage: () => void;
}) {
  const tabs = [
    { id: "all", label: "全部提示词", icon: Grid2X2 },
    { id: "favorites", label: "收藏", icon: Star },
    { id: "recent", label: "最近使用", icon: Clock3 },
    { id: "archived", label: "已归档", icon: Archive },
  ] as const;
  return (
    <section className="navigation" aria-label="提示词筛选">
      <div className="navigation-main">
        <div className="view-tabs" role="tablist" aria-label="提示词视图">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              role="tab"
              aria-selected={view === id}
              className={`view-tab ${view === id ? "active" : ""}`}
              key={id}
              onClick={() => onView(id)}
            >
              <Icon size={16} />
              <span>{label}</span>
              <span className="tab-count">{counts[id]}</span>
            </button>
          ))}
        </div>
        <div className="search-box">
          <Search size={18} />
          <input
            aria-label="搜索提示词"
            placeholder="搜索标题、正文、分类或标签…"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
          />
          {query && (
            <button
              className="icon-button"
              aria-label="清空搜索"
              onClick={() => onQuery("")}
            >
              <X size={16} />
            </button>
          )}
          <kbd>/</kbd>
        </div>
      </div>
      <div className="category-bar">
        <div className="category-filters">
          <span className="filter-label">分类</span>
          <button
            className={`category-filter ${categoryId === "" ? "selected" : ""}`}
            onClick={() => onCategory("")}
          >
            全部
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              className={`category-filter ${categoryId === c.id ? "selected" : ""}`}
              onClick={() => onCategory(c.id)}
            >
              <span className="category-dot" style={{ background: c.color }} />
              {c.name}
            </button>
          ))}
        </div>
        <button className="manage-categories" onClick={onManage}>
          <SlidersHorizontal size={15} />
          管理分类
        </button>
      </div>
    </section>
  );
}
