import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Award,
  BookOpenText,
  Camera,
  Check,
  Download,
  EyeOff,
  GitBranch,
  Images,
  Loader2,
  Minus,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import "../App.css";
import { api, pickImageSavePath, resolveImageSrc } from "../api";
import { ensureJournalThumbnail } from "../journalThumb";
import { resolveEffectiveTheme } from "../motion";
import {
  type Game,
  type JournalEntry,
  type JournalEntryType,
  type PendingScreenshot,
  type QuickNotePayload,
} from "../types";
import { GameSearchSelect } from "./GameSearchSelect";
import {
  InputContextMenu,
  type InputContextMenuState,
} from "./InputContextMenu";
import { RippleButton } from "./RippleButton";
import { RouteColorPicker } from "./RouteColorPicker";

interface QuickNoteShot {
  key: string;
  imagePath: string;
  width: number;
  height: number;
  usedMagpie: boolean;
  /** 若来自暂存池，记录其 pendingId（取消时不删磁盘文件，保存时从暂存池移出） */
  pendingId?: string;
}

function applyOverlayTheme(theme: string) {
  document.documentElement.dataset.theme = resolveEffectiveTheme(theme || "slate");
}

export function QuickNoteWindow() {
  const [games, setGames] = useState<Game[]>([]);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [pendingPool, setPendingPool] = useState<PendingScreenshot[]>([]);
  const [gameId, setGameId] = useState("");
  const [entryType, setEntryType] = useState<JournalEntryType>("note");
  const [route, setRoute] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [shots, setShots] = useState<QuickNoteShot[]>([]);
  const [activeShotIndex, setActiveShotIndex] = useState(0);
  const savingRef = useRef(false);
  const [capturingExtra, setCapturingExtra] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedImageNotice, setSavedImageNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inputMenu, setInputMenu] = useState<InputContextMenuState | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const target = e.target as HTMLElement | null;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement
      ) {
        setInputMenu({ target, x: e.clientX, y: e.clientY });
      } else {
        setInputMenu(null);
      }
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  async function syncThemeAndPending() {
    try {
      const [st, pending] = await Promise.all([
        api.getSettings(),
        api.listPendingScreenshots(),
      ]);
      applyOverlayTheme(st.theme || "slate");
      setPendingPool(pending);
    } catch {
      // ignore
    }
  }

  async function refreshBaseData() {
    try {
      const [gList, jList, st, pending] = await Promise.all([
        api.listGames(),
        api.listJournalEntries(),
        api.getSettings(),
        api.listPendingScreenshots(),
      ]);
      setGames(gList);
      setEntries(jList);
      setPendingPool(pending);
      applyOverlayTheme(st.theme || "slate");
    } catch {
      // ignore
    }
  }

  function applyPayload(p: QuickNotePayload) {
    applyOverlayTheme(p.theme || "slate");
    setGameId(p.gameId || "");
    setEntryType("note");
    setRoute("");
    setTitle("");
    setContent("");
    setSpoiler(false);
    setError(null);
    if (p.imagePath) {
      setShots([
        {
          key: `init-${Date.now()}`,
          imagePath: p.imagePath,
          width: p.width,
          height: p.height,
          usedMagpie: p.usedMagpie,
        },
      ]);
      setActiveShotIndex(0);
    } else {
      setShots([]);
      setActiveShotIndex(0);
    }
    void refreshBaseData();
    window.setTimeout(() => textareaRef.current?.focus(), 60);
  }

  useEffect(() => {
    void refreshBaseData();
    void api.getPendingQuickNote().then((p) => {
      if (p) applyPayload(p);
    });

    const unlistenPromise = listen<QuickNotePayload>("quick-note-open", (ev) => {
      applyPayload(ev.payload);
    });
    const unlistenResumePromise = listen("quick-note-resume", () => {
      void syncThemeAndPending();
      window.setTimeout(() => textareaRef.current?.focus(), 60);
    });
    const unlistenPendingPromise = listen("pending-screenshots-updated", () => {
      void api
        .listPendingScreenshots()
        .then((nextPool) => {
          setPendingPool(nextPool);
          const validPendingIds = new Set(nextPool.map((p) => p.id));
          setShots((prev) =>
            prev.filter((s) => !s.pendingId || validPendingIds.has(s.pendingId))
          );
        })
        .catch(() => {});
    });
    const unlistenThemePromise = listen<string>("theme-updated", (ev) => {
      if (ev.payload) applyOverlayTheme(ev.payload);
    });
    const onFocus = () => {
      void syncThemeAndPending();
    };
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const onSystemThemeChange = () => {
      void syncThemeAndPending();
    };
    window.addEventListener("focus", onFocus);
    media.addEventListener("change", onSystemThemeChange);

    return () => {
      void unlistenPromise.then((fn) => fn());
      void unlistenResumePromise.then((fn) => fn());
      void unlistenPendingPromise.then((fn) => fn());
      void unlistenThemePromise.then((fn) => fn());
      window.removeEventListener("focus", onFocus);
      media.removeEventListener("change", onSystemThemeChange);
    };
  }, []);

  const existingRoutesForGame = useMemo(() => {
    if (!gameId) return [];
    const set = new Set<string>();
    for (const e of entries) {
      if (e.gameId === gameId && e.route.trim()) {
        set.add(e.route.trim());
      }
    }
    return Array.from(set);
  }, [entries, gameId]);

  const unimportedPendingForGame = useMemo(() => {
    if (!gameId) return [];
    const importedPaths = new Set(shots.map((s) => s.imagePath));
    return pendingPool.filter(
      (p) => p.gameId === gameId && !importedPaths.has(p.imagePath)
    );
  }, [gameId, pendingPool, shots]);

  const safeActiveIndex =
    shots.length === 0 ? 0 : Math.min(activeShotIndex, shots.length - 1);
  const activeShot = shots[safeActiveIndex] ?? null;

  async function handleCaptureExtraShot() {
    if (capturingExtra || saving) return;
    setCapturingExtra(true);
    setError(null);
    try {
      const extra = await api.captureQuickNoteExtraShot();
      setShots((prev) => {
        const next = [
          ...prev,
          {
            key: extra.id || `extra-${Date.now()}`,
            imagePath: extra.imagePath,
            width: extra.width,
            height: extra.height,
            usedMagpie: extra.usedMagpie,
          },
        ];
        setActiveShotIndex(next.length - 1);
        return next;
      });
    } catch (err) {
      setError(`追加抓拍失败：${String(err)}`);
    } finally {
      setCapturingExtra(false);
    }
  }

  function handleImportPendingShots() {
    if (unimportedPendingForGame.length === 0) return;
    setShots((prev) => {
      const existing = new Set(prev.map((s) => s.imagePath));
      const additions: QuickNoteShot[] = [];
      for (const p of unimportedPendingForGame) {
        if (!existing.has(p.imagePath)) {
          additions.push({
            key: `pending-${p.id}`,
            imagePath: p.imagePath,
            width: p.width,
            height: p.height,
            usedMagpie: p.usedMagpie,
            pendingId: p.id,
          });
        }
      }
      const next = [...prev, ...additions];
      if (additions.length > 0) {
        setActiveShotIndex(next.length - 1);
      }
      return next;
    });
  }

  async function handleRemoveShot(index: number) {
    const target = shots[index];
    if (!target) return;
    setShots((prev) => prev.filter((_, i) => i !== index));
    setActiveShotIndex((prev) =>
      Math.max(0, Math.min(prev, shots.length - 2))
    );
    // 仅清理速记窗自己拍的临时图，来自暂存池的图保留在暂存池中
    if (!target.pendingId) {
      await api.cleanupUnusedJournalImages([target.imagePath]).catch(() => {});
    }
  }

  async function handleStash() {
    if (capturingExtra || saving) return;
    await api.stashQuickNoteWindow();
  }

  async function handleCancel() {
    const tempPaths = shots
      .filter((s) => !s.pendingId)
      .map((s) => s.imagePath);
    setShots([]);
    setActiveShotIndex(0);
    await api.hideQuickNoteWindow(tempPaths);
  }

  async function handleSave() {
    if (savingRef.current || saving || capturingExtra) return;
    if (!gameId) {
      setError("请选择关联作品");
      return;
    }
    if (shots.length === 0 && !title.trim() && !content.trim()) {
      setError("请至少保留一张截图或填写一点感想");
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const savedShots = [...shots];
      await api.saveJournalEntry({
        gameId,
        entryType,
        route: route.trim(),
        title: title.trim(),
        content: content.trim(),
        tags: [],
        spoiler,
        sessionDurationSeconds: 0,
        images: savedShots.map((s) => ({
          imagePath: s.imagePath,
          caption: "",
          spoiler,
        })),
      });
      for (const s of savedShots) {
        void ensureJournalThumbnail(s.imagePath);
      }
      const usedPendingIds = savedShots
        .map((s) => s.pendingId)
        .filter((id): id is string => Boolean(id));
      if (usedPendingIds.length > 0) {
        await api
          .deletePendingScreenshots(usedPendingIds, false)
          .catch(() => {});
      }
      setShots([]);
      setActiveShotIndex(0);
      await api.hideQuickNoteWindow();
    } catch (err) {
      setError(String(err));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        void handleCancel();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function startDragging() {
    void getCurrentWindow().startDragging();
  }

  return (
    <div className="h-screen w-screen select-none bg-zinc-950 text-zinc-100">
      <div className="flex h-full w-full flex-col overflow-hidden border border-zinc-800 bg-zinc-950 text-zinc-100">
        {/* 可拖动顶栏（对齐本体弹窗视觉） */}
        <div
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).closest("button")) return;
            startDragging();
          }}
          className="flex shrink-0 items-center justify-between border-b border-zinc-800/80 px-5 py-3 cursor-move"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-400">
              <Camera className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-zinc-100">
                  悬浮速记
                </h3>
                {shots.length > 0 && (
                  <span className="rounded-full border border-fuchsia-500/30 bg-fuchsia-500/15 px-2 py-0.5 text-[10px] font-medium text-fuchsia-300">
                    已汇总 {shots.length} 张截图
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-500">
                支持分次抓拍汇总为一条履历 · 按热键可暂存收起
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={capturingExtra || saving}
              onClick={() => void handleStash()}
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-50 transition cursor-pointer"
              title="暂存收起（保留草稿与截图，按速记热键可随时恢复继续追加）"
            >
              <Minus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
              title="放弃草稿并关闭 (Esc)"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 主表单内容 */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
          {/* 多图抓拍预览与缩略图条 */}
          <div className="space-y-2">
            {activeShot ? (
              <div className="relative overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/80">
                <img
                  src={resolveImageSrc(activeShot.imagePath)}
                  alt=""
                  className="mx-auto max-h-36 w-auto object-contain"
                />
                <div className="absolute top-2 right-2 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const gameTitle =
                          games.find((g) => g.id === gameId)?.title ||
                          "screenshot";
                        const safeName = gameTitle.replace(
                          /[\\/:*?"<>|]/g,
                          "_"
                        );
                        const now = new Date();
                        const stamp = `${now.getFullYear()}${String(
                          now.getMonth() + 1
                        ).padStart(2, "0")}${String(now.getDate()).padStart(
                          2,
                          "0"
                        )}_${String(now.getHours()).padStart(2, "0")}${String(
                          now.getMinutes()
                        ).padStart(2, "0")}${String(now.getSeconds()).padStart(
                          2,
                          "0"
                        )}`;
                        const ext = activeShot.imagePath
                          .toLowerCase()
                          .endsWith(".png")
                          ? "png"
                          : "jpg";
                        const dest = await pickImageSavePath(
                          `${safeName}_${stamp}.${ext}`
                        );
                        if (!dest) return;
                        await api.saveFileCopy(activeShot.imagePath, dest);
                        setSavedImageNotice(true);
                        window.setTimeout(
                          () => setSavedImageNotice(false),
                          1800
                        );
                      } catch (err) {
                        setError(`另存为失败：${String(err)}`);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-black/65 px-2.5 py-1 text-[11px] text-white/90 hover:bg-fuchsia-500 transition cursor-pointer backdrop-blur-sm"
                    title="将当前原图另存为到指定位置"
                  >
                    {savedImageNotice ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-300" />
                        已另存
                      </>
                    ) : (
                      <>
                        <Download className="h-3 w-3" />
                        另存为
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRemoveShot(safeActiveIndex)}
                    className="inline-flex items-center gap-1 rounded-lg bg-black/65 px-2.5 py-1 text-[11px] text-white/90 hover:bg-rose-600 transition cursor-pointer backdrop-blur-sm"
                    title="移除当前这张截图"
                  >
                    <Trash2 className="h-3 w-3" />
                    移除
                  </button>
                </div>
                <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-0.5 text-[10px] text-white/90 backdrop-blur-sm">
                  <Camera className="h-3 w-3 text-fuchsia-300" />
                  {shots.length > 1
                    ? `${safeActiveIndex + 1} / ${shots.length}`
                    : "已自动抓拍"}
                  {activeShot.width > 0 && activeShot.height > 0
                    ? ` · ${activeShot.width}×${activeShot.height}`
                    : ""}
                  {activeShot.usedMagpie ? " · Magpie" : ""}
                </span>
              </div>
            ) : null}

            {/* 缩略图条 + 追加抓拍 + 导入本局暂存截图 */}
            <div className="flex flex-wrap items-center gap-2">
              {shots.length > 1 && (
                <div className="flex max-w-full items-center gap-1.5 overflow-x-auto pb-0.5">
                  {shots.map((shot, idx) => (
                    <button
                      key={shot.key}
                      type="button"
                      onClick={() => setActiveShotIndex(idx)}
                      className={`relative h-10 w-16 shrink-0 overflow-hidden rounded-lg border transition cursor-pointer ${
                        idx === safeActiveIndex
                          ? "border-fuchsia-500 ring-2 ring-fuchsia-500/30"
                          : "border-zinc-800 opacity-75 hover:opacity-100"
                      }`}
                    >
                      <img
                        src={resolveImageSrc(shot.imagePath)}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                disabled={capturingExtra || saving}
                onClick={() => void handleCaptureExtraShot()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/80 px-2.5 py-1.5 text-[11px] text-zinc-200 hover:border-fuchsia-500/40 hover:bg-fuchsia-500/10 hover:text-fuchsia-200 disabled:opacity-50 transition cursor-pointer"
                title="暂时隐藏速记窗并追加抓拍一张画面"
              >
                {capturingExtra ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-fuchsia-400" />
                ) : (
                  <Plus className="h-3.5 w-3.5 text-fuchsia-400" />
                )}
                再拍一张
              </button>

              {unimportedPendingForGame.length > 0 && (
                <button
                  type="button"
                  onClick={handleImportPendingShots}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-500/35 bg-fuchsia-500/10 px-2.5 py-1.5 text-[11px] font-medium text-fuchsia-200 hover:bg-fuchsia-500/20 transition cursor-pointer"
                  title="把刚才静默抓拍的暂存截图一并加入本条速记"
                >
                  <Images className="h-3.5 w-3.5" />
                  带入暂存截图 (+{unimportedPendingForGame.length})
                </button>
              )}
            </div>
          </div>

          {/* 关联作品 */}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-zinc-400">
              关联作品
            </label>
            <GameSearchSelect
              games={games}
              value={gameId}
              onChange={setGameId}
              placeholder="搜索并选择作品..."
              className="w-full"
              buttonClassName="py-2"
            />
          </div>

          {/* 记录类型（对齐 JournalEditorModal 风格） */}
          <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900/70 p-1 text-xs font-medium">
            {(
              [
                { id: "note", label: "图文日记", icon: Sparkles },
                { id: "review", label: "长篇感想", icon: BookOpenText },
                { id: "milestone", label: "里程碑", icon: Award },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = entryType === item.id;
              return (
                <RippleButton
                  key={item.id}
                  type="button"
                  onClick={() => setEntryType(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 transition cursor-pointer ${
                    active
                      ? "border-fuchsia-500/35 bg-fuchsia-500/20 text-fuchsia-200"
                      : "border-transparent text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="relative z-10 h-3.5 w-3.5" />
                  <span className="relative z-10">{item.label}</span>
                </RippleButton>
              );
            })}
          </div>

          {/* 攻略路线（可选）& 章节小标题（可选） */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <GitBranch className="h-3.5 w-3.5 text-sky-400" />
                攻略路线（可选）
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={route}
                  onChange={(e) => setRoute(e.target.value)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-fuchsia-500/60 transition"
                />
                {gameId && route.trim() && (
                  <RouteColorPicker
                    gameId={gameId}
                    route={route}
                    align="right"
                    size="sm"
                  />
                )}
              </div>
              {existingRoutesForGame.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {existingRoutesForGame.slice(0, 4).map((r) => {
                    const active = route.trim() === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRoute(active ? "" : r)}
                        className={`rounded-full border px-2 py-0.5 text-[10px] transition cursor-pointer ${
                          active
                            ? "border-sky-500/45 bg-sky-500/20 text-sky-200 font-medium"
                            : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                        }`}
                      >
                        {r}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                章节小标题（可选）
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-fuchsia-500/60 transition"
              />
            </div>
          </div>

          {/* 感想正文 */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-zinc-400">
                感想 / 碎碎念 / 台词摘录
              </label>
              <span className="text-[11px] text-zinc-500">
                Ctrl + Enter 快捷保存
              </span>
            </div>
            <textarea
              ref={textareaRef}
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              className="w-full resize-none rounded-xl border border-zinc-800 bg-zinc-900/80 px-3.5 py-2.5 text-xs leading-relaxed text-zinc-100 outline-none focus:border-fuchsia-500/60 transition"
            />
          </div>

          {error && (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}
        </div>

        {/* 底部操作栏（对齐本体弹窗风格） */}
        <div className="flex shrink-0 items-center justify-between border-t border-zinc-800/80 px-5 py-3">
          <button
            type="button"
            onClick={() => setSpoiler((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition cursor-pointer ${
              spoiler
                ? "border-amber-500/45 bg-amber-500/15 text-amber-300"
                : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" />
            含剧透内容
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={capturingExtra || saving}
              onClick={() => void handleStash()}
              className="inline-flex items-center gap-1 rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2 text-xs text-zinc-300 hover:border-fuchsia-500/40 hover:text-fuchsia-200 transition disabled:opacity-50 cursor-pointer"
              title="保留草稿与截图并收起窗口，继续游玩后按热键可随时恢复"
            >
              <Minus className="h-3.5 w-3.5" />
              暂存收起
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleCancel()}
              className="rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs text-zinc-300 hover:bg-zinc-800 transition disabled:opacity-50 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] disabled:opacity-50 transition cursor-pointer"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving ? "保存中..." : "保存履历"}
            </button>
          </div>
        </div>
      </div>

      {inputMenu && (
        <InputContextMenu menu={inputMenu} onClose={() => setInputMenu(null)} />
      )}
    </div>
  );
}
