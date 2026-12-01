import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  Award,
  ChevronLeft,
  ChevronRight,
  Clock,
  EyeOff,
  GitBranch,
  Layers,
  Pencil,
  Trash2,
} from "lucide-react";
import { formatDateTime, formatPlayTime, resolveImageSrc } from "../api";
import { EASE_OUT } from "../motion";
import {
  resolveRouteColorPreset,
  useRouteColors,
} from "../routeColors";
import {
  JOURNAL_TYPE_META,
  type Game,
  type JournalEntry,
} from "../types";
import { RouteColorPicker } from "./RouteColorPicker";

interface RouteSwimlanesViewProps {
  entries: JournalEntry[];
  game?: Game | null;
  nsfwBlur: boolean;
  onOpenEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onEditEntry?: (entry: JournalEntry) => void;
  onDeleteEntry?: (entry: JournalEntry) => void;
}

/**
 * 单作品横向并排多列路线泳道（共通/未指定 | 路线 A | 路线 B | TE ...），
 * 支持：自定义主角发色、顶部快捷路线定位与同步滑条、左右边缘动态羽化、
 * 空白处按住拖拽画布、以及 Shift+滚轮 横向平滑滚动。
 */
export function RouteSwimlanesView({
  entries,
  game,
  nsfwBlur,
  onOpenEntry,
  onEditEntry,
  onDeleteEntry,
}: RouteSwimlanesViewProps) {
  const routeColors = useRouteColors();
  const activeGameId = game?.id || entries[0]?.gameId || "";

  const scrollRef = useRef<HTMLDivElement>(null);
  const laneRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origScrollLeft: number;
    vParent: HTMLElement | null;
    origScrollTop: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [scrollState, setScrollState] = useState({
    scrollLeft: 0,
    maxScroll: 0,
    canLeft: false,
    canRight: false,
  });

  const lanes = useMemo(() => {
    const map = new Map<string, JournalEntry[]>();
    // 按时间正序排在单条路线内，更像攻略历程流程图
    const sorted = [...entries].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt)
    );
    for (const e of sorted) {
      const key = e.route.trim() || "__default__";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(e);
    }

    const keys = Array.from(map.keys()).sort((a, b) => {
      if (a === "__default__") return -1;
      if (b === "__default__") return 1;
      if (a.includes("共通")) return -1;
      if (b.includes("共通")) return 1;
      if (/^(te|true|真结局)/i.test(a)) return 1;
      if (/^(te|true|真结局)/i.test(b)) return -1;
      const firstA = map.get(a)?.[0]?.createdAt ?? "";
      const firstB = map.get(b)?.[0]?.createdAt ?? "";
      return firstA.localeCompare(firstB);
    });

    return keys.map((k, idx) => ({
      key: k,
      label: k === "__default__" ? "共通 / 未指定路线" : k,
      shortLabel: k === "__default__" ? "共通/未指定" : k,
      isCustomRoute: k !== "__default__",
      entries: map.get(k) ?? [],
      preset: resolveRouteColorPreset(routeColors, activeGameId, k, idx),
      fallbackIndex: idx,
    }));
  }, [entries, routeColors, activeGameId]);

  const syncScrollMetrics = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const left = Math.min(maxScroll, Math.max(0, el.scrollLeft));
    setScrollState((prev) => {
      const next = {
        scrollLeft: Math.round(left),
        maxScroll: Math.round(maxScroll),
        canLeft: left > 6,
        canRight: maxScroll - left > 6,
      };
      if (
        prev.scrollLeft === next.scrollLeft &&
        prev.maxScroll === next.maxScroll &&
        prev.canLeft === next.canLeft &&
        prev.canRight === next.canRight
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    syncScrollMetrics();
    const el = scrollRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.shiftKey) return;
      const maxScroll = el.scrollWidth - el.clientWidth;
      if (maxScroll <= 0) return;
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      el.scrollLeft += delta;
      syncScrollMetrics();
    };
    el.addEventListener("wheel", handleWheel, { passive: false });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => syncScrollMetrics());
      ro.observe(el);
    }

    return () => {
      el.removeEventListener("wheel", handleWheel);
      ro?.disconnect();
    };
  }, [lanes.length, syncScrollMetrics]);

  // 空白处按住左键 360° 全向拖拽画布（同时驱动横向与外层纵向滚动）
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      const el = scrollRef.current;
      const drag = dragRef.current;
      if (!el || !drag) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      el.scrollLeft = drag.origScrollLeft - dx;
      if (drag.vParent) {
        drag.vParent.scrollTop = drag.origScrollTop - dy;
      }
      syncScrollMetrics();
    };
    const onUp = () => {
      dragRef.current = null;
      setDragging(false);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [dragging, syncScrollMetrics]);

  function findVerticalScrollParent(node: HTMLElement | null): HTMLElement | null {
    let cur = node?.parentElement ?? null;
    while (cur) {
      const style = window.getComputedStyle(cur);
      const oy = style.overflowY;
      if ((oy === "auto" || oy === "scroll") && cur.scrollHeight > cur.clientHeight) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  function handleCanvasMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        "article, button, a, input, textarea, [data-no-drag='true']"
      )
    ) {
      return;
    }
    const el = scrollRef.current;
    if (!el) return;
    const vParent = findVerticalScrollParent(el);
    if (scrollState.maxScroll <= 0 && !vParent) return;
    e.preventDefault();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origScrollLeft: el.scrollLeft,
      vParent,
      origScrollTop: vParent ? vParent.scrollTop : 0,
    };
    setDragging(true);
  }

  function scrollByStep(delta: number) {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({
      left: Math.max(0, Math.min(scrollState.maxScroll, el.scrollLeft + delta)),
      behavior: "smooth",
    });
  }

  function scrollToLane(key: string) {
    const el = scrollRef.current;
    const laneEl = laneRefs.current.get(key);
    if (!el || !laneEl) return;
    const targetLeft = Math.max(0, laneEl.offsetLeft - 12);
    el.scrollTo({
      left: Math.min(scrollState.maxScroll, targetLeft),
      behavior: "smooth",
    });
  }

  const hasOverflow = scrollState.maxScroll > 4;

  // 真实 CSS Alpha 渐隐遮罩（104px 多段柔光羽化，彻底消除硬边和主题色差）
  const edgeMaskImage = useMemo(() => {
    const leftStop = scrollState.canLeft
      ? "transparent 0px, rgba(0,0,0,0.35) 28px, rgba(0,0,0,0.82) 66px, black 104px"
      : "black 0px";
    const rightStop = scrollState.canRight
      ? "black calc(100% - 104px), rgba(0,0,0,0.82) calc(100% - 66px), rgba(0,0,0,0.35) calc(100% - 28px), transparent 100%"
      : "black 100%";
    if (!scrollState.canLeft && !scrollState.canRight) return undefined;
    return `linear-gradient(to right, ${leftStop}, ${rightStop})`;
  }, [scrollState.canLeft, scrollState.canRight]);

  return (
    <div className="space-y-3">
      {/* 顶部常驻路线快捷定位条 + 同步横向滑条（随时可见，不用滚到底） */}
      <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800/75 bg-zinc-950/88 px-3.5 py-2 backdrop-blur-xl">
        {/* 路线快捷胶囊 */}
        <div className="flex flex-wrap items-center gap-1.5">
          {lanes.map((lane) => (
            <button
              key={lane.key}
              type="button"
              onClick={() => scrollToLane(lane.key)}
              className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-[11px] text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/80 hover:text-zinc-100 cursor-pointer"
              title={`跳转到「${lane.label}」`}
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: lane.preset.swatchHex }}
              />
              <span className="max-w-[96px] truncate">{lane.shortLabel}</span>
              <span className="text-[10px] text-zinc-500">
                {lane.entries.length}
              </span>
            </button>
          ))}
        </div>

        {/* 顶部同步横向滑条 + 左右按钮（仅当超出屏幕宽度时显示） */}
        {hasOverflow && (
          <div
            className="flex items-center gap-2 text-xs text-zinc-400"
            title="拖动滑条、在空白处按住左键拖动，或按住 Shift + 滚轮左右滑动"
          >
            <button
              type="button"
              disabled={!scrollState.canLeft}
              onClick={() => scrollByStep(-320)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-zinc-300 transition hover:border-fuchsia-500/40 hover:text-zinc-100 disabled:opacity-35 cursor-pointer disabled:cursor-default"
              title="向左滑动"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <input
              type="range"
              min={0}
              max={scrollState.maxScroll}
              value={scrollState.scrollLeft}
              onChange={(e) => {
                const el = scrollRef.current;
                if (!el) return;
                el.scrollLeft = Number(e.target.value);
                syncScrollMetrics();
              }}
              className="h-1.5 w-28 sm:w-36 accent-fuchsia-500 cursor-pointer"
            />
            <button
              type="button"
              disabled={!scrollState.canRight}
              onClick={() => scrollByStep(320)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-1 text-zinc-300 transition hover:border-fuchsia-500/40 hover:text-zinc-100 disabled:opacity-35 cursor-pointer disabled:cursor-default"
              title="向右滑动"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 横向泳道主画布 + 真实 Alpha 边缘羽化 */}
      <div className="relative">
        <div
          ref={scrollRef}
          onScroll={syncScrollMetrics}
          onMouseDown={handleCanvasMouseDown}
          style={
            edgeMaskImage
              ? {
                  maskImage: edgeMaskImage,
                  WebkitMaskImage: edgeMaskImage,
                }
              : undefined
          }
          className={`overflow-x-auto pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
            dragging ? "cursor-grabbing select-none" : "cursor-grab"
          }`}
        >
          <div className="flex min-w-max items-start gap-5 px-1">
            {lanes.map((lane) => (
              <div
                key={lane.key}
                ref={(el) => {
                  if (el) laneRefs.current.set(lane.key, el);
                  else laneRefs.current.delete(lane.key);
                }}
                className="w-[300px] shrink-0"
              >
                {/* 泳道路线头（支持点击色点自定义发色） */}
                <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-zinc-800/80 bg-zinc-900/80 px-3.5 py-2.5 backdrop-blur-md">
                  <div className="flex min-w-0 items-center gap-2">
                    {lane.isCustomRoute && activeGameId && (
                      <RouteColorPicker
                        gameId={activeGameId}
                        route={lane.key}
                        fallbackIndex={lane.fallbackIndex}
                        align="left"
                        size="sm"
                      />
                    )}
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${lane.preset.badgeClass}`}
                    >
                      <GitBranch className="h-3 w-3 shrink-0" />
                      <span className="truncate max-w-[148px]">
                        {lane.label}
                      </span>
                    </span>
                  </div>
                  <span className="shrink-0 text-[11px] text-zinc-500">
                    {lane.entries.length} 条
                  </span>
                </div>

                {/* 泳道纵向轨道 + 卡片流 */}
                <div className="relative pl-6 space-y-4">
                  {/* 独立配色丝滑纵轨 */}
                  <div
                    className="pointer-events-none absolute top-2 bottom-2 left-2.5 w-0.5 rounded-full"
                    style={{
                      background: `linear-gradient(to bottom, ${lane.preset.dotColor}, ${lane.preset.lineColor}, transparent)`,
                    }}
                  />

                  {lane.entries.map((entry, idx) => {
                    const firstImg = entry.images[0];
                    const typeMeta =
                      JOURNAL_TYPE_META[entry.entryType] ??
                      JOURNAL_TYPE_META.note;
                    const isMasked = Boolean(
                      entry.spoiler ||
                        firstImg?.spoiler ||
                        (nsfwBlur && game?.nsfw)
                    );

                    return (
                      <motion.article
                        key={entry.id}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{
                          duration: 0.2,
                          delay: Math.min(idx * 0.03, 0.2),
                          ease: EASE_OUT,
                        }}
                        onClick={() => onOpenEntry(entry, 0)}
                        className="group relative rounded-2xl border border-zinc-800/90 bg-zinc-900/85 p-3 journal-card-shadow transition hover:-translate-y-0.5 hover:border-fuchsia-500/40 cursor-pointer"
                      >
                        {/* 轨道发光节点 */}
                        <span
                          className="pointer-events-none absolute top-5 -left-[20px] h-2.5 w-2.5 rounded-full"
                          style={{
                            backgroundColor: lane.preset.dotColor,
                            boxShadow: `0 0 0 4px ${lane.preset.glowColor}`,
                          }}
                        />

                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${typeMeta.badgeClass}`}
                          >
                            {entry.entryType === "milestone" && (
                              <Award className="h-2.5 w-2.5" />
                            )}
                            {typeMeta.label}
                          </span>

                          <div className="flex items-center gap-1">
                            <span className="text-[10px] text-zinc-500">
                              {formatDateTime(entry.createdAt)}
                            </span>
                            {onEditEntry && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onEditEntry(entry);
                                }}
                                className="hidden rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 group-hover:inline-flex cursor-pointer"
                                title="编辑"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                            )}
                            {onDeleteEntry && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeleteEntry(entry);
                                }}
                                className="hidden rounded p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 group-hover:inline-flex cursor-pointer"
                                title="删除"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {firstImg && (
                          <div className="relative mb-2.5 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/80">
                            <img
                              src={resolveImageSrc(
                                firstImg.thumbPath || firstImg.imagePath
                              )}
                              alt={entry.title || lane.label}
                              loading="lazy"
                              className={`mx-auto block max-h-56 w-auto max-w-full object-contain transition duration-300 ${
                                isMasked ? "blur-lg scale-105" : ""
                              }`}
                            />
                            {entry.images.length > 1 && (
                              <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] text-white">
                                <Layers className="h-2.5 w-2.5" />+
                                {entry.images.length - 1}
                              </span>
                            )}
                            {isMasked && (
                              <span className="absolute inset-0 flex items-center justify-center bg-black/40 text-[11px] font-medium text-white">
                                <EyeOff className="mr-1 h-3.5 w-3.5 text-amber-300" />
                                点击灯箱查看
                              </span>
                            )}
                          </div>
                        )}

                        {entry.title && (
                          <h4 className="mb-1 text-xs font-semibold text-zinc-100">
                            {entry.title}
                          </h4>
                        )}

                        {entry.content && (
                          <p
                            className={`line-clamp-3 whitespace-pre-line text-xs leading-relaxed text-zinc-400 ${
                              entry.spoiler ? "blur-[3px]" : ""
                            }`}
                          >
                            {entry.content}
                          </p>
                        )}

                        {entry.sessionDurationSeconds > 0 && (
                          <div className="mt-2 inline-flex items-center gap-1 text-[10px] text-indigo-400">
                            <Clock className="h-3 w-3" />
                            {formatPlayTime(entry.sessionDurationSeconds)}
                          </div>
                        )}
                      </motion.article>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
