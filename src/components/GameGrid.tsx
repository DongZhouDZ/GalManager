import type React from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  Clock,
  FolderSearch,
  Gamepad2,
  Library,
  MoreHorizontal,
  Play,
  Plus,
  SearchX,
  Square,
  Star,
} from "lucide-react";
import { formatPlayTime, resolveImageSrc } from "../api";
import { EASE_OUT } from "../motion";
import { STATUS_META, type Game, type ViewMode } from "../types";
import { FadeImage } from "./FadeImage";
import { TiltCard } from "./TiltCard";

interface GameGridProps {
  games: Game[];
  totalGameCount: number;
  activeNavLabel: string;
  isCollectionView?: boolean;
  reorderable?: boolean;
  searchQuery: string;
  hasActiveFilters?: boolean;
  viewMode: ViewMode;
  nsfwBlur: boolean;
  runningIds: Set<string>;
  selectedIds: Set<string>;
  contextMenuGameId?: string | null;
  initialScrollTop?: number;
  onScrollTopChange?: (scrollTop: number) => void;
  onSelectGame: (game: Game, e: React.MouseEvent) => void;
  onLaunchGame: (game: Game) => void;
  onStopGame: (gameId: string) => void;
  onAddGame: () => void;
  onBatchImport: () => void;
  onClearSearch: () => void;
  onClearFilters?: () => void;
  onGoAllGames: () => void;
  onContextMenuGame: (game: Game, x: number, y: number) => void;
  onCloseContextMenu?: () => void;
  onReorderGames?: (orderedIds: string[]) => void;
}

interface PosterCardProps {
  game: Game;
  nsfwBlur: boolean;
  isRunning: boolean;
  isSelected: boolean;
  isMenuOpen?: boolean;
  reorderable?: boolean;
  isDragging?: boolean;
  tiltDisabled?: boolean;
  onStartReorder?: (game: Game, e: React.PointerEvent) => void;
  onSelectGame: (game: Game, e: React.MouseEvent) => void;
  onLaunchGame: (game: Game) => void;
  onStopGame: (gameId: string) => void;
  onContextMenuGame: (game: Game, x: number, y: number) => void;
  onCloseContextMenu?: () => void;
}

/**
 * 海报卡片：克制的 ±3° 微 3D 视差倾角 + 鼠标跟随柔和微光，
 * 外层由 motion.div layout="position" 负责排序/筛选时的平滑重排。
 */
function PosterCard({
  game,
  nsfwBlur,
  isRunning,
  isSelected,
  isMenuOpen = false,
  reorderable = false,
  isDragging = false,
  tiltDisabled = false,
  onStartReorder,
  onSelectGame,
  onLaunchGame,
  onStopGame,
  onContextMenuGame,
  onCloseContextMenu,
}: PosterCardProps) {
  const cover = resolveImageSrc(game.coverPath);
  const showStatus = game.status !== "none";
  const meta = STATUS_META[game.status] || STATUS_META.none;
  const shouldBlur = nsfwBlur && game.nsfw;

  return (
    <motion.div
      layout="position"
      transition={{ duration: 0.22, ease: EASE_OUT }}
      data-reorder-id={reorderable ? game.id : undefined}
    >
      <TiltCard
        disabled={tiltDisabled}
        onPointerDown={(e) => {
          if (reorderable && e.button === 0) {
            onStartReorder?.(game, e);
          }
        }}
        onClick={(e) => onSelectGame(game, e)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onContextMenuGame(game, e.clientX, e.clientY);
        }}
        className={`group relative flex h-full flex-col overflow-hidden rounded-2xl border bg-zinc-900 shadow-lg cursor-pointer select-none ${
          isDragging
            ? "opacity-35 scale-[0.97] border-fuchsia-400/60 ring-2 ring-fuchsia-500/40"
            : isSelected
              ? "border-fuchsia-400 ring-2 ring-fuchsia-500/70 shadow-2xl shadow-fuchsia-500/25 -translate-y-1"
              : "border-zinc-800/80 hover:border-fuchsia-500/50 hover:shadow-2xl hover:shadow-fuchsia-500/15"
        }`}
      >
        {/* 封面比例 3:4 */}
        <div className="relative isolate aspect-[3/4] w-full overflow-hidden bg-zinc-900">
          {cover ? (
            <FadeImage
              src={cover}
              alt={game.title}
              draggable={false}
              className={`block h-full w-full object-cover transform-gpu transition-transform duration-500 group-hover:scale-105 ${
                shouldBlur ? "blur-xl scale-110 group-hover:blur-md" : ""
              }`}
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-zinc-800 to-zinc-950 p-4 text-center">
              <Gamepad2 className="h-10 w-10 text-zinc-600 mb-2" />
              <span className="text-xs text-zinc-500 line-clamp-2">
                {game.title}
              </span>
            </div>
          )}

          {/* 顶部状态胶囊 + 评分 / 选中角标 / 更多操作按钮 */}
          <div className="absolute top-2.5 left-2.5 right-2.5 z-20 flex min-h-7 items-center justify-between gap-1">
            {showStatus ? (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium backdrop-blur-md ${meta.badgeClass}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                {meta.label}
              </span>
            ) : (
              <span />
            )}

            <div className="relative flex items-center gap-1.5">
              {isSelected ? (
                <>
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-fuchsia-500 text-white shadow-lg shadow-fuchsia-500/40">
                    <Check className="h-3.5 w-3.5 stroke-[3]" />
                  </span>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isMenuOpen) {
                        onCloseContextMenu?.();
                        return;
                      }
                      const rect = e.currentTarget.getBoundingClientRect();
                      onContextMenuGame(game, rect.left, rect.bottom + 6);
                    }}
                    className={`flex h-7 w-7 items-center justify-center rounded-full border backdrop-blur-md shadow-md transition-all duration-200 active:scale-95 cursor-pointer ${
                      isMenuOpen
                        ? "border-fuchsia-400/70 bg-fuchsia-500 text-white"
                        : "border-white/15 bg-black/65 text-white hover:border-fuchsia-400/60 hover:bg-fuchsia-500"
                    }`}
                    title="更多操作"
                    aria-label="更多操作"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </>
              ) : (
                <>
                  {game.rating > 0 && (
                    <span
                      className={`inline-flex items-center gap-0.5 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-amber-300 backdrop-blur-md transition-opacity duration-200 ${
                        isMenuOpen ? "opacity-0" : "group-hover:opacity-0"
                      }`}
                    >
                      <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
                      {game.rating}
                    </span>
                  )}
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isMenuOpen) {
                        onCloseContextMenu?.();
                        return;
                      }
                      const rect = e.currentTarget.getBoundingClientRect();
                      onContextMenuGame(game, rect.left, rect.bottom + 6);
                    }}
                    className={`absolute top-1/2 right-0 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full border backdrop-blur-md shadow-md transition-all duration-200 active:scale-95 cursor-pointer ${
                      isMenuOpen
                        ? "opacity-100 scale-100 border-fuchsia-400/70 bg-fuchsia-500 text-white"
                        : "opacity-0 scale-95 pointer-events-none group-hover:opacity-100 group-hover:scale-100 group-hover:pointer-events-auto border-white/15 bg-black/65 text-white hover:border-fuchsia-400/60 hover:bg-fuchsia-500"
                    }`}
                    title="更多操作"
                    aria-label="更多操作"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* 底部渐变向下多覆盖 4px 并与卡片底栏 bg-zinc-900 无缝衔接 */}
          <div className="pointer-events-none absolute inset-x-0 -bottom-1 z-10 h-28 bg-gradient-to-t from-zinc-900 via-zinc-900/55 to-transparent" />

          <button
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              if (isRunning) onStopGame(game.id);
              else onLaunchGame(game);
            }}
            className={`absolute right-3 bottom-3 z-20 flex h-10 w-10 items-center justify-center rounded-full text-white shadow-lg transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer ${
              isRunning
                ? "bg-rose-600 shadow-rose-600/40 opacity-100 translate-y-0 hover:bg-rose-500"
                : "bg-gradient-to-br from-fuchsia-500 to-indigo-500 shadow-fuchsia-500/40 translate-y-2 opacity-0 group-hover:translate-y-0 group-hover:opacity-100"
            }`}
            title={isRunning ? "停止游戏" : "快速启动"}
          >
            {isRunning ? (
              <Square className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 fill-current ml-0.5" />
            )}
          </button>

          {isRunning && (
            <div className="absolute left-3 bottom-3 z-20 flex items-center gap-1.5 rounded-full bg-emerald-500/90 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-950 shadow">
              <span className="h-1.5 w-1.5 rounded-full bg-zinc-950 animate-ping" />
              运行中
            </div>
          )}
        </div>

        {/* 卡片文字信息：-mt-px 物理压住封面底边 1px，彻底杜绝合成层动画细缝 */}
        <div className="relative z-20 -mt-px flex flex-1 flex-col justify-between bg-zinc-900 p-3.5">
          <div>
            <h3 className="line-clamp-1 text-sm font-semibold text-zinc-100 group-hover:text-fuchsia-200 transition">
              {game.title}
            </h3>
            <p className="mt-0.5 line-clamp-1 text-xs text-zinc-500">
              {game.developer || "未知开发商"}
            </p>
          </div>

          <div className="mt-2.5 flex items-center justify-between text-[11px] text-zinc-400">
            <span className="flex items-center gap-1">
              <Clock className="h-3 w-3 text-zinc-500" />
              {formatPlayTime(game.playTimeSeconds)}
            </span>
            <div className="flex items-center gap-1">
              {game.launchType === "steam" && (
                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-300 border border-sky-500/20">
                  Steam
                </span>
              )}
              {game.useLocaleEmulator && (
                <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300 border border-indigo-500/20">
                  LE
                </span>
              )}
              {game.useMagpie && (
                <span className="rounded bg-fuchsia-500/15 px-1.5 py-0.5 text-[10px] text-fuchsia-300 border border-fuchsia-500/20">
                  Magpie
                </span>
              )}
            </div>
          </div>
        </div>
      </TiltCard>
    </motion.div>
  );
}

export function GameGrid({
  games,
  totalGameCount,
  activeNavLabel,
  isCollectionView = false,
  reorderable = false,
  searchQuery,
  hasActiveFilters = false,
  viewMode,
  nsfwBlur,
  runningIds,
  selectedIds,
  contextMenuGameId = null,
  initialScrollTop = 0,
  onScrollTopChange,
  onSelectGame,
  onLaunchGame,
  onStopGame,
  onAddGame,
  onBatchImport,
  onClearSearch,
  onClearFilters,
  onGoAllGames,
  onContextMenuGame,
  onCloseContextMenu,
  onReorderGames,
}: GameGridProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const zoomTimerRef = useRef<number | null>(null);
  const [draggingGame, setDraggingGame] = useState<Game | null>(null);
  const [dragPos, setDragPos] = useState({ x: 0, y: 0 });
  const [dropIndicator, setDropIndicator] = useState<{
    insertIndex: number;
    orientation: "vertical" | "horizontal";
    x: number;
    y: number;
    length: number;
  } | null>(null);
  const dropIndexRef = useRef<number | null>(null);
  const suppressNextClickRef = useRef(false);
  const [cardWidth, setCardWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("galmanager.cardWidth"));
    return Number.isFinite(saved) && saved >= 130 && saved <= 280 ? saved : 185;
  });
  const [zoomToast, setZoomToast] = useState<string | null>(null);

  // 从游戏详情页返回或重新挂载时恢复上次滚动位置
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || initialScrollTop <= 0) return;
    el.scrollTop = initialScrollTop;
    const rafId = window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = initialScrollTop;
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [initialScrollTop, viewMode]);

  function computeDropIndicator(clientX: number, clientY: number) {
    const nodes = Array.from(
      document.querySelectorAll<HTMLElement>("[data-reorder-id]")
    );
    if (nodes.length === 0) return null;

    const items = nodes.map((el, index) => ({
      id: el.dataset.reorderId!,
      index,
      rect: el.getBoundingClientRect(),
    }));

    if (viewMode === "list") {
      // 列表视图：按每行中线计算横向插入线
      let insertIndex = items.length;
      let lineY = items[items.length - 1].rect.bottom + 4;
      for (let i = 0; i < items.length; i++) {
        const { rect } = items[i];
        const midY = rect.top + rect.height / 2;
        if (clientY < midY) {
          insertIndex = i;
          lineY =
            i === 0
              ? rect.top - 4
              : (items[i - 1].rect.bottom + rect.top) / 2;
          break;
        }
      }
      const refRect = items[0].rect;
      return {
        insertIndex,
        orientation: "horizontal" as const,
        x: refRect.left + 8,
        y: lineY,
        length: Math.max(40, refRect.width - 16),
      };
    }

    // 海报墙视图：先按行分组，找到离鼠标最近的行，再定位该行内最近的缝隙
    const rows: (typeof items)[] = [];
    for (const it of items) {
      const lastRow = rows[rows.length - 1];
      if (!lastRow || Math.abs(lastRow[0].rect.top - it.rect.top) > 24) {
        rows.push([it]);
      } else {
        lastRow.push(it);
      }
    }

    let bestRow = rows[0];
    let bestRowDist = Infinity;
    for (const row of rows) {
      const rTop = row[0].rect.top;
      const rBottom = row[0].rect.bottom;
      const dist =
        clientY < rTop ? rTop - clientY : clientY > rBottom ? clientY - rBottom : 0;
      if (dist < bestRowDist) {
        bestRowDist = dist;
        bestRow = row;
      }
    }

    const rowTop = bestRow[0].rect.top;
    const rowHeight = bestRow[0].rect.height;
    let insertIndex = bestRow[bestRow.length - 1].index + 1;
    let lineX = bestRow[bestRow.length - 1].rect.right + 10;

    for (let i = 0; i < bestRow.length; i++) {
      const { rect, index } = bestRow[i];
      const midX = rect.left + rect.width / 2;
      if (clientX < midX) {
        insertIndex = index;
        lineX =
          i === 0
            ? rect.left - 10
            : (bestRow[i - 1].rect.right + rect.left) / 2;
        break;
      }
    }

    return {
      insertIndex,
      orientation: "vertical" as const,
      x: lineX,
      y: rowTop + 6,
      length: Math.max(40, rowHeight - 12),
    };
  }

  function handleStartPointerReorder(game: Game, e: React.PointerEvent) {
    if (!reorderable || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) {
      return;
    }
    const startX = e.clientX;
    const startY = e.clientY;
    const initialIds = games.map((g) => g.id);
    const fromIdx = initialIds.indexOf(game.id);
    let active = false;

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
        active = true;
        suppressNextClickRef.current = true;
        setDraggingGame(game);
        document.body.style.cursor = "grabbing";
      }

      setDragPos({ x: ev.clientX, y: ev.clientY });

      const indicator = computeDropIndicator(ev.clientX, ev.clientY);
      if (indicator) {
        dropIndexRef.current = indicator.insertIndex;
        setDropIndicator(indicator);
      }
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
    };

    const onUp = () => {
      cleanup();
      const targetInsertIdx = dropIndexRef.current;
      dropIndexRef.current = null;
      setDraggingGame(null);
      setDropIndicator(null);

      if (active) {
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 60);
        if (
          targetInsertIdx !== null &&
          fromIdx !== -1 &&
          targetInsertIdx !== fromIdx &&
          targetInsertIdx !== fromIdx + 1
        ) {
          const next = [...initialIds];
          const [moved] = next.splice(fromIdx, 1);
          const adjustedIdx =
            targetInsertIdx > fromIdx ? targetInsertIdx - 1 : targetInsertIdx;
          next.splice(adjustedIdx, 0, moved);
          onReorderGames?.(next);
        }
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function handleSafeSelectGame(game: Game, e: React.MouseEvent) {
    if (suppressNextClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    onSelectGame(game, e);
  }

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el || viewMode !== "grid") return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 16 : -16;
      setCardWidth((prev) => {
        const next = Math.min(280, Math.max(130, prev + delta));
        localStorage.setItem("galmanager.cardWidth", String(next));
        setZoomToast(`封面尺寸：${next}px`);
        if (zoomTimerRef.current) window.clearTimeout(zoomTimerRef.current);
        zoomTimerRef.current = window.setTimeout(() => setZoomToast(null), 1100);
        return next;
      });
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", handleWheel);
      if (zoomTimerRef.current) window.clearTimeout(zoomTimerRef.current);
    };
  }, [viewMode]);

  if (games.length === 0) {
    // 1. 搜索或筛选无结果
    const hasSearch = searchQuery.trim().length > 0;
    if (hasSearch || hasActiveFilters) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-900/80 shadow-2xl">
            <SearchX className="h-9 w-9 text-zinc-400" />
          </div>
          <h2 className="text-lg font-semibold text-zinc-100 mb-2">
            {hasSearch && hasActiveFilters
              ? `没有找到匹配「${searchQuery.trim()}」且符合筛选条件的作品`
              : hasSearch
                ? `没有找到匹配「${searchQuery.trim()}」的作品`
                : "没有找到符合当前筛选条件的作品"}
          </h2>
          <p className="max-w-md text-sm text-zinc-500 mb-6">
            可以尝试调整或清空{hasSearch && hasActiveFilters ? "搜索与筛选" : hasSearch ? "搜索" : "筛选"}条件，查看当前分类下的全部作品。
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {hasSearch && (
              <button
                onClick={onClearSearch}
                className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-5 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-zinc-800 cursor-pointer"
              >
                清空搜索
              </button>
            )}
            {hasActiveFilters && onClearFilters && (
              <button
                onClick={onClearFilters}
                className="inline-flex items-center gap-2 rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/15 px-5 py-2.5 text-sm font-medium text-fuchsia-200 transition hover:bg-fuchsia-500/25 cursor-pointer"
              >
                清空筛选
              </button>
            )}
          </div>
        </div>
      );
    }

    // 2. 分类标签 / 收藏夹下为空（库里其实有游戏）
    if (totalGameCount > 0) {
      if (isCollectionView) {
        return (
          <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
            <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-900/80 shadow-2xl">
              <Library className="h-9 w-9 text-fuchsia-400/80" />
            </div>
            <h2 className="text-lg font-semibold text-zinc-100 mb-2">
              收藏夹「{activeNavLabel}」还是空的
            </h2>
            <p className="max-w-md text-sm text-zinc-400 mb-6 leading-relaxed">
              可以从当前游戏库中批量挑选心仪的作品收入这里，并在收藏夹里自由拖动封面调整排序。
            </p>
            <button
              onClick={onAddGame}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-fuchsia-500/20 transition hover:brightness-110 active:scale-[0.98] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              从游戏库添加游戏
            </button>
          </div>
        );
      }

      return (
        <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
          <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-900/80 shadow-2xl">
            <Library className="h-9 w-9 text-fuchsia-400/80" />
          </div>
          <h2 className="text-lg font-semibold text-zinc-100 mb-2">
            暂无「{activeNavLabel}」的作品
          </h2>
          <p className="max-w-md text-sm text-zinc-400 mb-6 leading-relaxed">
            可在「全部游戏」中<span className="text-zinc-200">右键封面</span>快捷标记状态，或按住{" "}
            <kbd className="rounded-md border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-xs text-fuchsia-200">
              Ctrl
            </kbd>{" "}
            /{" "}
            <kbd className="rounded-md border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-xs text-fuchsia-200">
              Shift
            </kbd>{" "}
            多选封面进行批量标记。
          </p>
          <button
            onClick={onGoAllGames}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-fuchsia-500/20 transition hover:brightness-110 active:scale-[0.98] cursor-pointer"
          >
            <Library className="h-4 w-4" />
            前往全部游戏
          </button>
        </div>
      );
    }

    // 3. 真正空库
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
        <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-900/80 shadow-2xl">
          <Gamepad2 className="h-10 w-10 text-fuchsia-400/80" />
        </div>
        <h2 className="text-xl font-semibold text-zinc-100 mb-2">
          游戏库还是空的
        </h2>
        <p className="max-w-md text-sm text-zinc-400 mb-6 leading-relaxed">
          添加你的第一款 Galgame，支持一键从 VNDB / Bangumi 刮削高清封面与简介，自动统计游玩时长，并支持 Locale Emulator 转区与 Magpie 超分联动。
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={onBatchImport}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900 px-5 py-2.5 text-sm font-medium text-zinc-100 shadow-lg transition hover:border-fuchsia-500/50 hover:bg-zinc-800 active:scale-[0.98] cursor-pointer"
          >
            <FolderSearch className="h-4 w-4 text-fuchsia-400" />
            批量扫描导入
          </button>
          <button
            onClick={onAddGame}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2.5 text-sm font-medium text-white shadow-lg shadow-fuchsia-500/25 transition hover:brightness-110 active:scale-[0.98] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            添加第一款游戏
          </button>
        </div>
      </div>
    );
  }

  // 拖拽悬浮跟手预览卡 + 缝隙发光插入线
  const dragOverlay = draggingGame ? (
    <>
      {dropIndicator &&
        (dropIndicator.orientation === "vertical" ? (
          <div
            className="pointer-events-none fixed z-[190] -translate-x-1/2 rounded-full bg-fuchsia-400 shadow-[0_0_12px_2px_rgba(232,121,249,0.75)] transition-all duration-75"
            style={{
              left: dropIndicator.x,
              top: dropIndicator.y,
              width: 3,
              height: dropIndicator.length,
            }}
          >
            <span className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-fuchsia-300 shadow" />
            <span className="absolute -bottom-1 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-fuchsia-300 shadow" />
          </div>
        ) : (
          <div
            className="pointer-events-none fixed z-[190] -translate-y-1/2 rounded-full bg-fuchsia-400 shadow-[0_0_12px_2px_rgba(232,121,249,0.75)] transition-all duration-75"
            style={{
              left: dropIndicator.x,
              top: dropIndicator.y,
              width: dropIndicator.length,
              height: 3,
            }}
          >
            <span className="absolute top-1/2 -left-1 h-2 w-2 -translate-y-1/2 rounded-full bg-fuchsia-300 shadow" />
            <span className="absolute top-1/2 -right-1 h-2 w-2 -translate-y-1/2 rounded-full bg-fuchsia-300 shadow" />
          </div>
        ))}

      <div
        className="pointer-events-none fixed z-[200] flex items-center gap-2.5 rounded-2xl border border-fuchsia-400/70 bg-zinc-900/95 p-2 pr-3.5 shadow-2xl shadow-fuchsia-500/30 backdrop-blur-xl"
        style={{
          left: dragPos.x + 14,
          top: dragPos.y + 14,
          transform: "rotate(2deg)",
        }}
      >
        <div className="h-12 w-9 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
          {draggingGame.coverPath ? (
            <img
              src={resolveImageSrc(draggingGame.coverPath)}
              alt=""
              className={`h-full w-full object-cover ${
                nsfwBlur && draggingGame.nsfw ? "blur-md scale-110" : ""
              }`}
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-zinc-500">
              <Gamepad2 className="h-4 w-4" />
            </div>
          )}
        </div>
        <div className="max-w-44">
          <div className="truncate text-xs font-semibold text-zinc-100">
            {draggingGame.title}
          </div>
          <div className="text-[10px] text-fuchsia-300">拖到缝隙处松手插入</div>
        </div>
      </div>
    </>
  ) : null;

  if (viewMode === "list") {
    return (
      <div
        ref={scrollContainerRef}
        onScroll={(e) => onScrollTopChange?.(e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto px-6 pb-20"
      >
        {dragOverlay}
        <div className="space-y-2">
          {games.map((game) => {
            const cover = resolveImageSrc(game.coverPath);
            const showStatus = game.status !== "none";
            const meta = STATUS_META[game.status] || STATUS_META.none;
            const isRunning = runningIds.has(game.id);
            const isSelected = selectedIds.has(game.id);
            const shouldBlur = nsfwBlur && game.nsfw;

            return (
              <motion.div
                layout="position"
                transition={{ duration: 0.22, ease: EASE_OUT }}
                key={game.id}
                data-reorder-id={reorderable ? game.id : undefined}
                onPointerDown={(e) => {
                  if (reorderable && e.button === 0) {
                    handleStartPointerReorder(game, e);
                  }
                }}
                onClick={(e) => handleSafeSelectGame(game, e)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onContextMenuGame(game, e.clientX, e.clientY);
                }}
                className={`group flex items-center gap-4 rounded-2xl border p-3 transition cursor-pointer select-none ${
                  draggingGame?.id === game.id
                    ? "opacity-35 border-fuchsia-400/60 ring-2 ring-fuchsia-500/40"
                    : isSelected
                      ? "border-fuchsia-400 bg-fuchsia-500/15 ring-1 ring-fuchsia-500/60"
                      : "border-zinc-800/70 bg-zinc-900/50 hover:border-fuchsia-500/40 hover:bg-zinc-900/90"
                }`}
              >
                <div className="relative h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                  {cover ? (
                    <FadeImage
                      src={cover}
                      alt={game.title}
                      draggable={false}
                      className={`h-full w-full object-cover ${
                        shouldBlur ? "blur-md scale-110" : ""
                      }`}
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-600">
                      <Gamepad2 className="h-5 w-5" />
                    </div>
                  )}
                  {isSelected && (
                    <div className="absolute inset-0 flex items-center justify-center bg-fuchsia-600/45">
                      <Check className="h-5 w-5 text-white drop-shadow" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-zinc-100 group-hover:text-fuchsia-200 transition">
                      {game.title}
                    </h3>
                    {isRunning && (
                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-emerald-300 border border-emerald-500/30">
                        运行中
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-zinc-500 mt-0.5">
                    {game.developer || "未知开发商"}
                    {game.releaseDate ? ` · ${game.releaseDate}` : ""}
                  </p>
                </div>

                {showStatus && (
                  <span
                    className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${meta.badgeClass}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
                    {meta.label}
                  </span>
                )}

                <div className="hidden md:flex items-center gap-1.5 text-xs text-zinc-400 w-24 justify-end">
                  <Clock className="h-3.5 w-3.5 text-zinc-500" />
                  {formatPlayTime(game.playTimeSeconds)}
                </div>

                <div className="hidden sm:flex items-center gap-1 text-xs text-amber-400 w-14 justify-end">
                  <Star className="h-3.5 w-3.5 fill-amber-400" />
                  {game.rating > 0 ? game.rating : "-"}
                </div>

                <button
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isRunning) onStopGame(game.id);
                    else onLaunchGame(game);
                  }}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition active:scale-95 cursor-pointer ${
                    isRunning
                      ? "bg-rose-500/20 text-rose-300 border-rose-500/35 hover:bg-rose-600 hover:text-white"
                      : "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/25 hover:bg-fuchsia-500 hover:text-white"
                  }`}
                  title={isRunning ? "停止游戏" : "启动游戏"}
                >
                  {isRunning ? (
                    <Square className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="h-4 w-4 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (contextMenuGameId === game.id) {
                      onCloseContextMenu?.();
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    onContextMenuGame(game, rect.left, rect.bottom + 6);
                  }}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition active:scale-95 cursor-pointer ${
                    contextMenuGameId === game.id
                      ? "border-fuchsia-500/50 bg-fuchsia-500/20 text-fuchsia-200"
                      : "border-zinc-800/80 bg-zinc-900/80 text-zinc-400 hover:border-fuchsia-500/40 hover:bg-zinc-800 hover:text-zinc-100"
                  }`}
                  title="更多操作"
                  aria-label="更多操作"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>
              </motion.div>
            );
          })}
        </div>
      </div>
    );
  }

  // 海报墙视图（支持 Ctrl + 滚轮缩放封面尺寸）
  return (
    <div
      ref={scrollContainerRef}
      onScroll={(e) => onScrollTopChange?.(e.currentTarget.scrollTop)}
      className="relative flex-1 overflow-y-auto px-6 pb-20"
    >
      {dragOverlay}
      <AnimatePresence>
        {zoomToast && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={{ duration: 0.14, ease: EASE_OUT }}
            className="pointer-events-none fixed top-20 right-8 z-40 rounded-xl border border-fuchsia-500/35 bg-zinc-900/95 px-3.5 py-1.5 text-xs font-medium text-fuchsia-200 shadow-xl backdrop-blur-xl"
          >
            {zoomToast}
          </motion.div>
        )}
      </AnimatePresence>

      <div
        className="grid gap-5"
        style={{
          gridTemplateColumns: `repeat(auto-fill, minmax(${cardWidth}px, 1fr))`,
        }}
      >
        {games.map((game) => (
          <PosterCard
            key={game.id}
            game={game}
            nsfwBlur={nsfwBlur}
            isRunning={runningIds.has(game.id)}
            isSelected={selectedIds.has(game.id)}
            isMenuOpen={contextMenuGameId === game.id}
            reorderable={reorderable}
            isDragging={draggingGame?.id === game.id}
            tiltDisabled={Boolean(draggingGame)}
            onStartReorder={handleStartPointerReorder}
            onSelectGame={handleSafeSelectGame}
            onLaunchGame={onLaunchGame}
            onStopGame={onStopGame}
            onContextMenuGame={onContextMenuGame}
            onCloseContextMenu={onCloseContextMenu}
          />
        ))}
      </div>
    </div>
  );
}
