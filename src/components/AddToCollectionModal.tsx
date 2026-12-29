import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowLeftRight,
  Check,
  CheckSquare,
  FolderHeart,
  Gamepad2,
  Loader2,
  Search,
  Square,
  X,
} from "lucide-react";
import { resolveImageSrc } from "../api";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import { STATUS_META, type Collection, type Game } from "../types";

interface AddToCollectionModalProps {
  collection: Collection;
  games: Game[];
  nsfwBlur: boolean;
  onClose: () => void;
  onConfirmAdd: (gameIds: string[]) => Promise<void>;
}

export function AddToCollectionModal({
  collection,
  games,
  nsfwBlur,
  onClose,
  onConfirmAdd,
}: AddToCollectionModalProps) {
  const [query, setQuery] = useState("");
  const [hideAlreadyIn, setHideAlreadyIn] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);

  const alreadyInSet = useMemo(
    () => new Set(collection.gameIds),
    [collection.gameIds]
  );

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose, submitting]);

  const visibleGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    return games.filter((g) => {
      if (hideAlreadyIn && alreadyInSet.has(g.id)) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.originalTitle.toLowerCase().includes(q) ||
        g.developer.toLowerCase().includes(q) ||
        g.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [games, query, hideAlreadyIn, alreadyInSet]);

  const selectableVisible = useMemo(
    () => visibleGames.filter((g) => !alreadyInSet.has(g.id)),
    [visibleGames, alreadyInSet]
  );

  const allVisibleSelected =
    selectableVisible.length > 0 &&
    selectableVisible.every((g) => selectedIds.has(g.id));

  function toggleOne(id: string) {
    if (alreadyInSet.has(id)) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const g of selectableVisible) next.delete(g.id);
      } else {
        for (const g of selectableVisible) next.add(g.id);
      }
      return next;
    });
  }

  function invertVisible() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const g of selectableVisible) {
        if (next.has(g.id)) next.delete(g.id);
        else next.add(g.id);
      }
      return next;
    });
  }

  async function handleSubmit() {
    if (selectedIds.size === 0 || submitting) return;
    setSubmitting(true);
    try {
      await onConfirmAdd(Array.from(selectedIds));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: EASE_OUT }}
      onClick={() => !submitting && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.98, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: 6 }}
        transition={SPRING_GENTLE}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-dialog border border-line bg-canvas shadow-dialog"
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-line/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <FolderHeart className="h-5 w-5 text-link" />
            <div>
              <h2 className="text-base font-semibold text-ink">
                向「{collection.name}」添加游戏
              </h2>
              <p className="text-[11px] text-muted">
                从当前游戏库中批量勾选想要收入该收藏夹的作品
              </p>
            </div>
          </div>
          <button
            onClick={() => !submitting && onClose()}
            className="rounded-lg p-1.5 text-secondary hover:bg-line hover:text-heading transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 搜索与批量控制条 */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line/80 bg-surface/40 px-6 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleAllVisible}
              disabled={selectableVisible.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs text-body hover:bg-line transition disabled:opacity-40 cursor-pointer"
            >
              {allVisibleSelected ? (
                <>
                  <Square className="h-3.5 w-3.5 text-secondary" />
                  取消全选
                </>
              ) : (
                <>
                  <CheckSquare className="h-3.5 w-3.5 text-link" />
                  全选
                </>
              )}
            </button>

            <button
              type="button"
              onClick={invertVisible}
              disabled={selectableVisible.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs text-body hover:bg-line transition disabled:opacity-40 cursor-pointer"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-companion-ink" />
              反选
            </button>

            <label className="ml-1 inline-flex items-center gap-1.5 text-xs text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={hideAlreadyIn}
                onChange={(e) => setHideAlreadyIn(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-accent"
              />
              隐藏已在收藏夹中
            </label>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索库内游戏名 / 社团..."
              className="w-48 rounded-lg border border-line bg-canvas py-1 pr-2.5 pl-8 text-xs text-ink placeholder-muted outline-none focus:border-accent/60 transition"
            />
          </div>
        </div>

        {/* 游戏库列表 */}
        <div className="flex-1 overflow-y-auto p-5">
          {games.length === 0 ? (
            <div className="py-14 text-center text-xs text-muted">
              当前游戏库里还没有作品，请先在「全部游戏」中添加或扫描导入作品。
            </div>
          ) : visibleGames.length === 0 ? (
            <div className="py-14 text-center text-xs text-muted">
              {hideAlreadyIn && !query.trim()
                ? "游戏库里的作品都已经全部收入这个收藏夹啦！"
                : "没有找到匹配的库内作品"}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {visibleGames.map((game) => {
                const already = alreadyInSet.has(game.id);
                const checked = selectedIds.has(game.id);
                const cover = resolveImageSrc(game.coverPath);
                const shouldBlur = nsfwBlur && game.nsfw;
                const meta = STATUS_META[game.status] || STATUS_META.none;

                return (
                  <div
                    key={game.id}
                    onClick={() => toggleOne(game.id)}
                    className={`flex items-center gap-3 rounded-panel border p-2.5 transition select-none ${
                      already
                        ? "border-line/50 bg-surface/30 opacity-55"
                        : checked
                          ? "border-accent/50 bg-accent/12 cursor-pointer"
                          : "border-line/80 bg-surface/50 hover:border-edge cursor-pointer"
                    }`}
                  >
                    <div
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                        already
                          ? "border-edge bg-line text-muted"
                          : checked
                            ? "border-link bg-action text-white"
                            : "border-edge bg-canvas"
                      }`}
                    >
                      {(checked || already) && (
                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                      )}
                    </div>

                    <div className="h-14 w-10 shrink-0 overflow-hidden rounded-lg bg-surface border border-line/80">
                      {cover ? (
                        <img
                          src={cover}
                          alt=""
                          className={`h-full w-full object-cover ${
                            shouldBlur ? "blur-md scale-110" : ""
                          }`}
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-muted">
                          <Gamepad2 className="h-4 w-4" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-ink">
                        {game.title}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                        <span className="truncate">
                          {game.developer || "未知开发商"}
                        </span>
                        {game.status !== "none" && (
                          <span className="shrink-0 inline-flex items-center gap-1 text-[10px] text-secondary">
                            ·
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`}
                            />
                            {meta.label}
                          </span>
                        )}
                      </div>
                    </div>

                    {already && (
                      <span className="shrink-0 rounded-full border border-edge bg-line px-2 py-0.5 text-[10px] text-secondary">
                        已收录
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 底栏 */}
        <div className="flex items-center justify-between border-t border-line/80 bg-canvas px-6 py-4">
          <span className="text-xs text-secondary">
            已勾选{" "}
            <span className="font-semibold text-highlight">
              {selectedIds.size}
            </span>{" "}
            部作品
          </span>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="rounded-control border border-line px-4 py-2 text-xs text-body hover:bg-surface transition cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={submitting || selectedIds.size === 0}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 rounded-control bg-action px-5 py-2 text-xs font-medium text-white hover:brightness-105 active:scale-[0.98] transition disabled:opacity-40 cursor-pointer"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              加入收藏夹 ({selectedIds.size} 部)
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
