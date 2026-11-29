import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  Building2,
  Check,
  ChevronDown,
  RotateCcw,
  Search,
  Tag,
  X,
} from "lucide-react";
import { EASE_OUT, POPOVER_TRANSITION } from "../motion";
import {
  STATUS_META,
  type Game,
  type GameStatus,
  type LaunchType,
} from "../types";

export interface LibraryFilters {
  statuses: GameStatus[];
  developer: string;
  tags: string[];
  launchType: "all" | LaunchType;
}

export const EMPTY_LIBRARY_FILTERS: LibraryFilters = {
  statuses: [],
  developer: "",
  tags: [],
  launchType: "all",
};

export function countActiveFilters(
  filters: LibraryFilters,
  showStatusFilter: boolean
): number {
  let count = 0;
  if (showStatusFilter && filters.statuses.length > 0) count += 1;
  if (filters.developer) count += 1;
  if (filters.tags.length > 0) count += 1;
  if (filters.launchType !== "all") count += 1;
  return count;
}

interface LibraryFilterBarProps {
  open: boolean;
  games: Game[];
  filters: LibraryFilters;
  showStatusFilter: boolean;
  onChange: (next: LibraryFilters) => void;
  onReset: () => void;
}

interface PopoverPos {
  left: number;
  top: number;
}

const ALL_STATUSES: GameStatus[] = [
  "playing",
  "unplayed",
  "completed",
  "shelved",
  "none",
];

function computePopoverPosition(
  triggerEl: HTMLElement | null,
  popoverWidth: number
): PopoverPos {
  if (!triggerEl) return { left: 16, top: 120 };
  const rect = triggerEl.getBoundingClientRect();
  const maxLeft = Math.max(12, window.innerWidth - popoverWidth - 12);
  return {
    left: Math.min(Math.max(12, rect.left), maxLeft),
    top: rect.bottom + 6,
  };
}

/**
 * 顶部库视图多维筛选条：
 * - 展开/收起采用 height: 0 <-> auto 平滑过渡，避免下方游戏网格瞬间跳变
 * - 社团与标签下拉浮层通过 Portal 挂载到 document.body，彻底避免被封面层叠上下文遮挡
 */
export function LibraryFilterBar({
  open,
  games,
  filters,
  showStatusFilter,
  onChange,
  onReset,
}: LibraryFilterBarProps) {
  const [devOpen, setDevOpen] = useState(false);
  const [devSearch, setDevSearch] = useState("");
  const [devPos, setDevPos] = useState<PopoverPos>({ left: 16, top: 120 });
  const devBtnRef = useRef<HTMLButtonElement>(null);
  const devMenuRef = useRef<HTMLDivElement>(null);

  const [tagOpen, setTagOpen] = useState(false);
  const [tagSearch, setTagSearch] = useState("");
  const [tagPos, setTagPos] = useState<PopoverPos>({ left: 16, top: 120 });
  const tagBtnRef = useRef<HTMLButtonElement>(null);
  const tagMenuRef = useRef<HTMLDivElement>(null);

  // 面板收起时同步关闭下拉浮层
  useEffect(() => {
    if (!open) {
      setDevOpen(false);
      setTagOpen(false);
    }
  }, [open]);

  // 定位 Portal 下拉浮层
  useLayoutEffect(() => {
    if (devOpen) {
      setDevPos(computePopoverPosition(devBtnRef.current, 256));
    }
  }, [devOpen]);

  useLayoutEffect(() => {
    if (tagOpen) {
      setTagPos(computePopoverPosition(tagBtnRef.current, 288));
    }
  }, [tagOpen]);

  useEffect(() => {
    if (!devOpen && !tagOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        devOpen &&
        !devBtnRef.current?.contains(target) &&
        !devMenuRef.current?.contains(target)
      ) {
        setDevOpen(false);
      }
      if (
        tagOpen &&
        !tagBtnRef.current?.contains(target) &&
        !tagMenuRef.current?.contains(target)
      ) {
        setTagOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setDevOpen(false);
        setTagOpen(false);
      }
    };
    const handleReposition = () => {
      if (devOpen) setDevPos(computePopoverPosition(devBtnRef.current, 256));
      if (tagOpen) setTagPos(computePopoverPosition(tagBtnRef.current, 288));
    };

    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    window.addEventListener("resize", handleReposition);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", handleReposition);
    };
  }, [devOpen, tagOpen]);

  // 统计当前基础集合中的社团与作品数（按频次降序）
  const developerOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of games) {
      const dev = g.developer.trim();
      if (!dev) continue;
      map.set(dev, (map.get(dev) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
  }, [games]);

  // 统计当前基础集合中的标签与作品数（按频次降序）
  const tagOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of games) {
      const seen = new Set<string>();
      for (const raw of g.tags) {
        const t = raw.trim();
        if (!t || seen.has(t)) continue;
        seen.add(t);
        map.set(t, (map.get(t) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
  }, [games]);

  const filteredDevelopers = useMemo(() => {
    const q = devSearch.trim().toLowerCase();
    if (!q) return developerOptions;
    return developerOptions.filter((d) => d.name.toLowerCase().includes(q));
  }, [developerOptions, devSearch]);

  const filteredTags = useMemo(() => {
    const q = tagSearch.trim().toLowerCase();
    if (!q) return tagOptions;
    return tagOptions.filter((t) => t.name.toLowerCase().includes(q));
  }, [tagOptions, tagSearch]);

  const activeCount = countActiveFilters(filters, showStatusFilter);
  const showChipsRow = activeCount > 0 && (!open || filters.tags.length > 1);

  function toggleStatus(st: GameStatus) {
    const exists = filters.statuses.includes(st);
    const next = exists
      ? filters.statuses.filter((s) => s !== st)
      : [...filters.statuses, st];
    onChange({ ...filters, statuses: next });
  }

  function toggleTag(tag: string) {
    const exists = filters.tags.includes(tag);
    const next = exists
      ? filters.tags.filter((t) => t !== tag)
      : [...filters.tags, tag];
    onChange({ ...filters, tags: next });
  }

  return (
    <div className="relative z-30 px-6">
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="filter-panel"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <div className={showChipsRow ? "pb-2.5" : "pb-4"}>
              <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/75 p-3.5 backdrop-blur-md space-y-3">
                {/* 第一行：游玩状态（全部游戏 / 收藏夹可见） */}
                {showStatusFilter && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-12 shrink-0 text-[11px] font-medium text-zinc-500">
                      状态
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onChange({ ...filters, statuses: [] })}
                        className={`rounded-lg border px-2.5 py-1 text-xs transition cursor-pointer ${
                          filters.statuses.length === 0
                            ? "border-fuchsia-500/40 bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                            : "border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                        }`}
                      >
                        全部
                      </button>
                      {ALL_STATUSES.map((st) => {
                        const meta = STATUS_META[st];
                        const active = filters.statuses.includes(st);
                        return (
                          <button
                            key={st}
                            type="button"
                            onClick={() => toggleStatus(st)}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition cursor-pointer ${
                              active
                                ? "border-fuchsia-500/45 bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                                : "border-zinc-800 bg-zinc-900/80 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/80"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`}
                            />
                            {meta.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 第二行：社团 + 标签 + 启动方式 + 重置 */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="w-12 shrink-0 text-[11px] font-medium text-zinc-500">
                    条件
                  </span>

                  {/* 社团 / 开发商筛选按钮 */}
                  <button
                    ref={devBtnRef}
                    type="button"
                    onClick={() => {
                      const next = !devOpen;
                      if (next) {
                        setDevPos(computePopoverPosition(devBtnRef.current, 256));
                        setTagOpen(false);
                      }
                      setDevOpen(next);
                    }}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs transition cursor-pointer ${
                      filters.developer
                        ? "border-fuchsia-500/45 bg-fuchsia-500/15 text-fuchsia-200"
                        : devOpen
                          ? "border-fuchsia-500/60 bg-zinc-900 text-zinc-100 ring-1 ring-fuchsia-500/25"
                          : "border-zinc-800 bg-zinc-900/90 text-zinc-200 hover:border-zinc-700"
                    }`}
                  >
                    <Building2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span className="max-w-36 truncate">
                      {filters.developer || "社团 / 开发商"}
                    </span>
                    {filters.developer ? (
                      <span
                        role="button"
                        tabIndex={-1}
                        onClick={(e) => {
                          e.stopPropagation();
                          onChange({ ...filters, developer: "" });
                        }}
                        className="rounded-full p-0.5 text-fuchsia-300 hover:bg-fuchsia-500/25"
                        title="清除社团筛选"
                      >
                        <X className="h-3 w-3" />
                      </span>
                    ) : (
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform duration-200 ${
                          devOpen ? "rotate-180 text-fuchsia-400" : ""
                        }`}
                      />
                    )}
                  </button>

                  {/* 标签多选筛选按钮 */}
                  <button
                    ref={tagBtnRef}
                    type="button"
                    onClick={() => {
                      const next = !tagOpen;
                      if (next) {
                        setTagPos(computePopoverPosition(tagBtnRef.current, 288));
                        setDevOpen(false);
                      }
                      setTagOpen(next);
                    }}
                    className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs transition cursor-pointer ${
                      filters.tags.length > 0
                        ? "border-fuchsia-500/45 bg-fuchsia-500/15 text-fuchsia-200"
                        : tagOpen
                          ? "border-fuchsia-500/60 bg-zinc-900 text-zinc-100 ring-1 ring-fuchsia-500/25"
                          : "border-zinc-800 bg-zinc-900/90 text-zinc-200 hover:border-zinc-700"
                    }`}
                  >
                    <Tag className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span>
                      {filters.tags.length === 0
                        ? "标签"
                        : filters.tags.length === 1
                          ? filters.tags[0]
                          : `标签 (${filters.tags.length})`}
                    </span>
                    {filters.tags.length > 0 ? (
                      <span
                        role="button"
                        tabIndex={-1}
                        onClick={(e) => {
                          e.stopPropagation();
                          onChange({ ...filters, tags: [] });
                        }}
                        className="rounded-full p-0.5 text-fuchsia-300 hover:bg-fuchsia-500/25"
                        title="清除标签筛选"
                      >
                        <X className="h-3 w-3" />
                      </span>
                    ) : (
                      <ChevronDown
                        className={`h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform duration-200 ${
                          tagOpen ? "rotate-180 text-fuchsia-400" : ""
                        }`}
                      />
                    )}
                  </button>

                  {/* 启动方式分段切换 */}
                  <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950/70 p-0.5 text-[11px]">
                    {(
                      [
                        { value: "all", label: "全部来源" },
                        { value: "local", label: "本地" },
                        { value: "steam", label: "Steam" },
                      ] as const
                    ).map((item) => {
                      const active = filters.launchType === item.value;
                      return (
                        <button
                          key={item.value}
                          type="button"
                          onClick={() =>
                            onChange({ ...filters, launchType: item.value })
                          }
                          className={`rounded-lg px-2.5 py-1 transition cursor-pointer ${
                            active
                              ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                              : "text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          {item.label}
                        </button>
                      );
                    })}
                  </div>

                  {activeCount > 0 && (
                    <button
                      type="button"
                      onClick={onReset}
                      className="ml-auto inline-flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-xs text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      重置筛选
                    </button>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 已选条件胶囊条（平滑高度过渡） */}
      <AnimatePresence initial={false}>
        {showChipsRow && (
          <motion.div
            key="filter-chips"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            <div className="flex flex-wrap items-center gap-1.5 pb-4">
              {!open &&
                showStatusFilter &&
                filters.statuses.map((st) => {
                  const meta = STATUS_META[st];
                  return (
                    <span
                      key={`st-${st}`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-500/35 bg-fuchsia-500/15 px-2.5 py-0.5 text-[11px] text-fuchsia-200"
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`}
                      />
                      {meta.label}
                      <button
                        type="button"
                        onClick={() => toggleStatus(st)}
                        className="rounded-full hover:bg-fuchsia-500/25 p-0.5 cursor-pointer"
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  );
                })}

              {!open && filters.developer && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-500/35 bg-fuchsia-500/15 px-2.5 py-0.5 text-[11px] text-fuchsia-200">
                  <Building2 className="h-3 w-3 opacity-75" />
                  {filters.developer}
                  <button
                    type="button"
                    onClick={() => onChange({ ...filters, developer: "" })}
                    className="rounded-full hover:bg-fuchsia-500/25 p-0.5 cursor-pointer"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              )}

              {filters.tags.map((tag) => (
                <span
                  key={`tag-${tag}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] text-indigo-200"
                >
                  <Tag className="h-2.5 w-2.5 opacity-75" />
                  {tag}
                  <button
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className="rounded-full hover:bg-indigo-500/25 p-0.5 cursor-pointer"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}

              {!open && filters.launchType !== "all" && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/35 bg-sky-500/15 px-2.5 py-0.5 text-[11px] text-sky-200">
                  {filters.launchType === "steam" ? "Steam" : "本地游戏"}
                  <button
                    type="button"
                    onClick={() => onChange({ ...filters, launchType: "all" })}
                    className="rounded-full hover:bg-sky-500/25 p-0.5 cursor-pointer"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              )}

              {!open && (
                <button
                  type="button"
                  onClick={onReset}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  清空筛选
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Portal 挂载的社团下拉浮层 */}
      {createPortal(
        <AnimatePresence>
          {devOpen && (
            <motion.div
              ref={devMenuRef}
              initial={{ opacity: 0, scale: 0.96, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -4 }}
              transition={POPOVER_TRANSITION}
              style={{
                left: devPos.left,
                top: devPos.top,
                transformOrigin: "top left",
              }}
              className="fixed z-[95] w-64 rounded-2xl border border-zinc-700/70 bg-zinc-900/95 p-2 shadow-2xl shadow-black/60 backdrop-blur-xl"
            >
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  value={devSearch}
                  onChange={(e) => setDevSearch(e.target.value)}
                  placeholder="搜索社团 / 开发商..."
                  autoFocus
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 py-1.5 pr-2.5 pl-8 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-fuchsia-500/60"
                />
              </div>

              <div className="max-h-56 overflow-y-auto space-y-0.5">
                {filters.developer && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ ...filters, developer: "" });
                      setDevOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
                  >
                    <span>全部社团</span>
                  </button>
                )}
                {filteredDevelopers.length === 0 ? (
                  <div className="py-5 text-center text-xs text-zinc-500">
                    {developerOptions.length === 0
                      ? "当前暂无社团信息"
                      : "未找到匹配的社团"}
                  </div>
                ) : (
                  filteredDevelopers.map((opt) => {
                    const active = filters.developer === opt.name;
                    return (
                      <button
                        key={opt.name}
                        type="button"
                        onClick={() => {
                          onChange({
                            ...filters,
                            developer: active ? "" : opt.name,
                          });
                          setDevOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition cursor-pointer ${
                          active
                            ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                            : "text-zinc-200 hover:bg-zinc-800 hover:text-zinc-100"
                        }`}
                      >
                        <span className="truncate">{opt.name}</span>
                        <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-zinc-500">
                          <span>{opt.count}</span>
                          {active && (
                            <Check className="h-3.5 w-3.5 text-fuchsia-400" />
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}

      {/* Portal 挂载的标签多选下拉浮层 */}
      {createPortal(
        <AnimatePresence>
          {tagOpen && (
            <motion.div
              ref={tagMenuRef}
              initial={{ opacity: 0, scale: 0.96, y: -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -4 }}
              transition={POPOVER_TRANSITION}
              style={{
                left: tagPos.left,
                top: tagPos.top,
                transformOrigin: "top left",
              }}
              className="fixed z-[95] w-72 rounded-2xl border border-zinc-700/70 bg-zinc-900/95 p-2 shadow-2xl shadow-black/60 backdrop-blur-xl"
            >
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  value={tagSearch}
                  onChange={(e) => setTagSearch(e.target.value)}
                  placeholder="搜索标签（可多选，取交集）..."
                  autoFocus
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-950/80 py-1.5 pr-2.5 pl-8 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-fuchsia-500/60"
                />
              </div>

              <div className="max-h-56 overflow-y-auto space-y-0.5">
                {filteredTags.length === 0 ? (
                  <div className="py-5 text-center text-xs text-zinc-500">
                    {tagOptions.length === 0
                      ? "当前暂无标签信息"
                      : "未找到匹配的标签"}
                  </div>
                ) : (
                  filteredTags.map((opt) => {
                    const active = filters.tags.includes(opt.name);
                    return (
                      <button
                        key={opt.name}
                        type="button"
                        onClick={() => toggleTag(opt.name)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition cursor-pointer ${
                          active
                            ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                            : "text-zinc-200 hover:bg-zinc-800 hover:text-zinc-100"
                        }`}
                      >
                        <span className="truncate">{opt.name}</span>
                        <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-zinc-500">
                          <span>{opt.count}</span>
                          {active && (
                            <Check className="h-3.5 w-3.5 text-fuchsia-400" />
                          )}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              {filters.tags.length > 0 && (
                <div className="mt-1.5 flex items-center justify-between border-t border-zinc-800/80 pt-1.5 px-1">
                  <span className="text-[11px] text-zinc-500">
                    已选 {filters.tags.length} 个标签
                  </span>
                  <button
                    type="button"
                    onClick={() => onChange({ ...filters, tags: [] })}
                    className="text-[11px] text-fuchsia-400 hover:underline cursor-pointer"
                  >
                    清空标签
                  </button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  );
}
