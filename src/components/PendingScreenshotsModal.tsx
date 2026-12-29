import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  Camera,
  Check,
  CheckSquare,
  Download,
  PenLine,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  formatDateTime,
  pickImageSavePath,
  resolveImageSrc,
} from "../api";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import type { Game, PendingScreenshot } from "../types";

interface PendingScreenshotsModalProps {
  games: Game[];
  screenshots: PendingScreenshot[];
  initialGameId?: string | null;
  defaultDurationSeconds?: number;
  onStartCompose: (params: {
    gameId: string;
    selectedShots: PendingScreenshot[];
    sessionDurationSeconds?: number;
  }) => void;
  onDeleted: () => Promise<void> | void;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function PendingScreenshotsModal({
  games,
  screenshots,
  initialGameId,
  defaultDurationSeconds,
  onStartCompose,
  onDeleted,
  onClose,
  onNotify,
}: PendingScreenshotsModalProps) {
  const gameMap = useMemo(() => {
    const map = new Map<string, Game>();
    for (const g of games) map.set(g.id, g);
    return map;
  }, [games]);

  const gameIdsWithShots = useMemo(() => {
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const s of screenshots) {
      if (!seen.has(s.gameId)) {
        seen.add(s.gameId);
        ids.push(s.gameId);
      }
    }
    return ids;
  }, [screenshots]);

  const [activeGameId, setActiveGameId] = useState<string>(() => {
    if (initialGameId && screenshots.some((s) => s.gameId === initialGameId)) {
      return initialGameId;
    }
    return gameIdsWithShots[0] ?? "";
  });

  useEffect(() => {
    if (
      activeGameId &&
      screenshots.some((s) => s.gameId === activeGameId)
    ) {
      return;
    }
    setActiveGameId(gameIdsWithShots[0] ?? "");
  }, [activeGameId, gameIdsWithShots, screenshots]);

  const visibleShots = useMemo(
    () => screenshots.filter((s) => !activeGameId || s.gameId === activeGameId),
    [screenshots, activeGameId]
  );

  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(visibleShots.map((s) => s.id))
  );
  const [busy, setBusy] = useState(false);

  // 仅切换作品分组时默认全选；列表增删刷新时保留用户现有勾选状态（只剔除已不存在的 ID）
  useEffect(() => {
    setSelectedIds(
      new Set(
        screenshots
          .filter((s) => !activeGameId || s.gameId === activeGameId)
          .map((s) => s.id)
      )
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGameId]);

  useEffect(() => {
    const validIds = new Set(visibleShots.map((s) => s.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [visibleShots]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const selectedVisibleShots = useMemo(
    () => visibleShots.filter((s) => selectedIds.has(s.id)),
    [visibleShots, selectedIds]
  );

  const allSelected =
    visibleShots.length > 0 && selectedVisibleShots.length === visibleShots.length;

  function toggleOne(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleShots.map((s) => s.id)));
    }
  }

  async function handleDeleteIds(ids: string[]) {
    if (ids.length === 0 || busy) return;
    setBusy(true);
    try {
      await api.deletePendingScreenshots(ids, true);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of ids) next.delete(id);
        return next;
      });
      await onDeleted();
      onNotify(`已清理 ${ids.length} 张暂存截图`);
    } catch (err) {
      onNotify(`清理截图失败：${String(err)}`, true);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAs(shot: PendingScreenshot) {
    try {
      const title = gameMap.get(shot.gameId)?.title || "screenshot";
      const safeName = title.replace(/[\\/:*?"<>|]/g, "_");
      const ext = shot.imagePath.toLowerCase().endsWith(".png") ? "png" : "jpg";
      const dest = await pickImageSavePath(`${safeName}_${shot.id.slice(0, 8)}.${ext}`);
      if (!dest) return;
      await api.saveFileCopy(shot.imagePath, dest);
      onNotify("截图已另存为");
    } catch (err) {
      onNotify(`另存为失败：${String(err)}`, true);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: EASE_OUT }}
      onClick={onClose}
      className="fixed inset-0 z-[114] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.98, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: 6 }}
        transition={SPRING_GENTLE}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-dialog border border-line bg-canvas shadow-dialog"
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-line/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-inset border border-accent/30 bg-accent/15 text-link">
              <Camera className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-ink">
                待整理游戏截图（{screenshots.length} 张）
              </h3>
              <p className="text-[11px] text-muted">
                勾选想要保留的截图汇总为一条游玩履历，可分批整理或直接清理废图
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-line hover:text-heading transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 多作品切换标签 */}
        {gameIdsWithShots.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-line/70 px-6 py-2.5">
            {gameIdsWithShots.map((gid) => {
              const count = screenshots.filter((s) => s.gameId === gid).length;
              const active = activeGameId === gid;
              return (
                <button
                  key={gid}
                  type="button"
                  onClick={() => setActiveGameId(gid)}
                  className={`shrink-0 rounded-control border px-3 py-1.5 text-xs transition cursor-pointer ${
                    active
                      ? "border-accent/40 bg-accent/15 text-selected font-medium"
                      : "border-line bg-surface/60 text-secondary hover:border-edge hover:text-heading"
                  }`}
                >
                  {gameMap.get(gid)?.title ?? "未知作品"} ({count})
                </button>
              );
            })}
          </div>
        )}

        {/* 主内容区 */}
        <div className="flex-1 overflow-y-auto px-6 py-4">
          {visibleShots.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-panel border border-line bg-surface/80 text-muted">
                <Camera className="h-6 w-6" />
              </div>
              <p className="mt-3 text-sm font-medium text-body">
                当前没有待整理的截图
              </p>
              <p className="mt-1 text-xs text-muted">
                在游戏内按静默截图快捷键抓拍后，截图会暂存在这里等你退出后挑选
              </p>
            </div>
          ) : (
            <>
              <div className="mb-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={toggleAll}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface/80 px-2.5 py-1 text-xs text-body hover:border-edge hover:text-ink transition cursor-pointer"
                >
                  {allSelected ? (
                    <CheckSquare className="h-3.5 w-3.5 text-link" />
                  ) : (
                    <Square className="h-3.5 w-3.5 text-muted" />
                  )}
                  {allSelected ? "取消全选" : "全选本作品"}
                </button>
                <span className="text-xs text-muted">
                  已选{" "}
                  <span className="font-medium text-heading">
                    {selectedVisibleShots.length}
                  </span>{" "}
                  / {visibleShots.length} 张
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {visibleShots.map((shot) => {
                  const selected = selectedIds.has(shot.id);
                  return (
                    <div
                      key={shot.id}
                      onClick={() => toggleOne(shot.id)}
                      className={`group relative overflow-hidden rounded-panel border transition cursor-pointer ${
                        selected
                          ? "border-accent/70 bg-accent/10 ring-2 ring-accent/25"
                          : "border-line bg-surface/70 hover:border-edge"
                      }`}
                    >
                      <div className="aspect-video w-full overflow-hidden bg-surface">
                        <img
                          src={resolveImageSrc(shot.imagePath)}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]"
                        />
                      </div>

                      {/* 左上勾选指示 */}
                      <div
                        className={`absolute top-2 left-2 flex h-5 w-5 items-center justify-center rounded-md border transition ${
                          selected
                            ? "border-link bg-action text-white shadow"
                            : "border-white/40 bg-black/50 text-transparent"
                        }`}
                      >
                        <Check className="h-3.5 w-3.5" />
                      </div>

                      {/* 右上快捷操作 */}
                      <div
                        className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition group-hover:opacity-100"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => void handleSaveAs(shot)}
                          className="rounded-lg bg-black/70 p-1.5 text-white/90 hover:bg-action transition cursor-pointer"
                          title="另存为"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteIds([shot.id])}
                          className="rounded-lg bg-black/70 p-1.5 text-white/90 hover:bg-rose-600 transition cursor-pointer"
                          title="删除这张废图"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>

                      {/* 底部元信息 */}
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[10px] text-secondary">
                        <span className="truncate">
                          {formatDateTime(shot.createdAt)}
                        </span>
                        {shot.width > 0 && shot.height > 0 && (
                          <span className="shrink-0 text-muted">
                            {shot.width}×{shot.height}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/80 px-6 py-4">
          <button
            type="button"
            disabled={busy || selectedVisibleShots.length === 0}
            onClick={() =>
              void handleDeleteIds(selectedVisibleShots.map((s) => s.id))
            }
            className="inline-flex items-center gap-1.5 rounded-control border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-danger hover:bg-rose-500/20 disabled:opacity-40 transition cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            删除所选废图 ({selectedVisibleShots.length})
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-control border border-line bg-surface px-4 py-2 text-xs text-body hover:bg-line transition cursor-pointer"
            >
              稍后再整理
            </button>
            <button
              type="button"
              disabled={busy || selectedVisibleShots.length === 0 || !activeGameId}
              onClick={() =>
                onStartCompose({
                  gameId: activeGameId,
                  selectedShots: selectedVisibleShots,
                  sessionDurationSeconds:
                    activeGameId === initialGameId
                      ? defaultDurationSeconds
                      : undefined,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-control bg-action px-5 py-2 text-xs font-medium text-white hover:brightness-105 active:scale-[0.98] disabled:opacity-50 transition cursor-pointer"
            >
              <PenLine className="h-3.5 w-3.5" />
              用这 {selectedVisibleShots.length} 张写履历
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
