import { useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Camera,
  Check,
  Download,
  EyeOff,
  GitBranch,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import "../App.css";
import { api, pickImageSavePath, resolveImageSrc } from "../api";
import { ensureJournalThumbnail } from "../journalThumb";
import {
  JOURNAL_TYPE_META,
  type Game,
  type JournalEntry,
  type JournalEntryType,
  type QuickNotePayload,
} from "../types";
import { GameSearchSelect } from "./GameSearchSelect";
import {
  InputContextMenu,
  type InputContextMenuState,
} from "./InputContextMenu";

function applyOverlayTheme(theme: string) {
  let effective = theme;
  if (effective === "system") {
    effective = window.matchMedia("(prefers-color-scheme: light)").matches
      ? "sakura"
      : "slate";
  }
  document.documentElement.dataset.theme = effective;
}

export function QuickNoteWindow() {
  const [games, setGames] = useState<Game[]>([]);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [gameId, setGameId] = useState("");
  const [entryType, setEntryType] = useState<JournalEntryType>("note");
  const [route, setRoute] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [spoiler, setSpoiler] = useState(false);
  const [imagePath, setImagePath] = useState("");
  const [imageMeta, setImageMeta] = useState<{
    width: number;
    height: number;
    usedMagpie: boolean;
  } | null>(null);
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

  async function refreshBaseData() {
    try {
      const [gList, jList] = await Promise.all([
        api.listGames(),
        api.listJournalEntries(),
      ]);
      setGames(gList);
      setEntries(jList);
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
    setImagePath(p.imagePath || "");
    setImageMeta(
      p.width > 0 && p.height > 0
        ? { width: p.width, height: p.height, usedMagpie: p.usedMagpie }
        : null
    );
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
      window.setTimeout(() => textareaRef.current?.focus(), 60);
    });

    return () => {
      void unlistenPromise.then((fn) => fn());
      void unlistenResumePromise.then((fn) => fn());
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

  async function handleCancel() {
    const tempPath = imagePath;
    setImagePath("");
    await api.hideQuickNoteWindow(tempPath || undefined);
  }

  async function handleSave() {
    if (!gameId) {
      setError("请选择关联作品");
      return;
    }
    if (!imagePath && !title.trim() && !content.trim()) {
      setError("请至少保留截图或填写一点感想");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const savedPath = imagePath;
      await api.saveJournalEntry({
        gameId,
        entryType,
        route: route.trim(),
        title: title.trim(),
        content: content.trim(),
        tags: [],
        spoiler,
        sessionDurationSeconds: 0,
        images: savedPath
          ? [
              {
                imagePath: savedPath,
                caption: "",
                spoiler,
              },
            ]
          : [],
      });
      if (savedPath) {
        void ensureJournalThumbnail(savedPath);
      }
      setImagePath("");
      await api.hideQuickNoteWindow();
    } catch (err) {
      setError(String(err));
    } finally {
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
      <div className="flex h-full w-full flex-col overflow-hidden border border-fuchsia-500/40 bg-zinc-950 text-zinc-100">
        {/* 可拖动顶栏 */}
        <div
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).closest("button")) return;
            startDragging();
          }}
          className="flex shrink-0 items-center justify-between border-b border-zinc-800/80 px-4 py-2.5 cursor-move"
        >
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-fuchsia-500/20 text-fuchsia-400">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <span className="text-xs font-semibold text-zinc-100">
              悬浮速记
            </span>
            {imageMeta && (
              <span className="rounded-full border border-zinc-800 bg-zinc-900/90 px-2 py-0.5 text-[10px] text-zinc-400">
                {imageMeta.width}×{imageMeta.height}
                {imageMeta.usedMagpie ? " · Magpie" : ""}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleCancel()}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition cursor-pointer"
            title="取消并关闭 (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 主表单内容 */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {/* 截图预览 */}
          {imagePath && (
            <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/80">
              <img
                src={resolveImageSrc(imagePath)}
                alt=""
                className="mx-auto max-h-40 w-auto object-contain"
              />
              <div className="absolute top-2 right-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const gameTitle =
                        games.find((g) => g.id === gameId)?.title || "screenshot";
                      const safeName = gameTitle.replace(/[\\/:*?"<>|]/g, "_");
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
                      const ext =
                        imagePath.toLowerCase().endsWith(".png") ? "png" : "jpg";
                      const dest = await pickImageSavePath(
                        `${safeName}_${stamp}.${ext}`
                      );
                      if (!dest) return;
                      await api.saveFileCopy(imagePath, dest);
                      setSavedImageNotice(true);
                      window.setTimeout(() => setSavedImageNotice(false), 1800);
                    } catch (err) {
                      setError(`另存为失败：${String(err)}`);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-black/65 px-2 py-1 text-[11px] text-white/90 hover:bg-fuchsia-600 transition cursor-pointer"
                  title="将原图另存为到指定位置"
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
                  onClick={async () => {
                    const p = imagePath;
                    setImagePath("");
                    setImageMeta(null);
                    await api.cleanupUnusedJournalImages([p]);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-black/65 px-2 py-1 text-[11px] text-white/90 hover:bg-rose-600 transition cursor-pointer"
                  title="移除本次截图"
                >
                  <Trash2 className="h-3 w-3" />
                  移除截图
                </button>
              </div>
              <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] text-white/90">
                <Camera className="h-3 w-3 text-fuchsia-300" />
                已自动抓拍
              </span>
            </div>
          )}

          {/* 关联作品 + 记录类型 */}
          <div className="grid grid-cols-[1fr_auto] gap-2.5">
            <div className="min-w-0">
              <label className="mb-1 block text-[11px] text-zinc-400">
                关联作品
              </label>
              <GameSearchSelect
                games={games}
                value={gameId}
                onChange={setGameId}
                placeholder="搜索并选择作品..."
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                类型
              </label>
              <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900/80 p-0.5">
                {(["note", "review", "milestone"] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setEntryType(t)}
                    className={`rounded-lg px-2.5 py-1.5 text-[11px] transition cursor-pointer ${
                      entryType === t
                        ? "bg-fuchsia-500/20 text-fuchsia-300 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {JOURNAL_TYPE_META[t].label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 攻略路线（可选） */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                <GitBranch className="h-3 w-3 text-sky-400" />
                攻略路线（可选）
              </label>
              {existingRoutesForGame.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {existingRoutesForGame.slice(0, 4).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRoute(r)}
                      className={`rounded-full border px-2 py-0.5 text-[10px] transition cursor-pointer ${
                        route === r
                          ? "border-sky-500/45 bg-sky-500/20 text-sky-300"
                          : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <input
              type="text"
              value={route}
              onChange={(e) => setRoute(e.target.value)}
              className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-sky-500/50 transition"
            />
          </div>

          {/* 标题 + 感想 */}
          <div className="space-y-2">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                标题（可选）
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-fuchsia-500/50 transition"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                随手记一笔
              </label>
              <textarea
                ref={textareaRef}
                rows={4}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                className="w-full resize-none rounded-xl border border-zinc-800 bg-zinc-900/90 px-3 py-2 text-xs leading-relaxed text-zinc-100 outline-none focus:border-fuchsia-500/50 transition"
              />
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300">
              {error}
            </p>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="flex shrink-0 items-center justify-between border-t border-zinc-800/80 px-4 py-2.5">
          <button
            type="button"
            onClick={() => setSpoiler((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition cursor-pointer ${
              spoiler
                ? "border-amber-500/45 bg-amber-500/15 text-amber-300"
                : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" />
            标记剧透
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCancel()}
              className="rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
            >
              取消 (Esc)
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-600 to-indigo-600 px-4 py-1.5 text-xs font-medium text-white shadow-md hover:brightness-110 disabled:opacity-50 transition cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "保存中..." : "保存 (Ctrl+Enter)"}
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
