import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpenText,
  Camera,
  Clock,
  Eye,
  EyeOff,
  FileText,
  GitBranch,
  ImagePlus,
  Loader2,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  formatPlayTime,
  pickImageFiles,
  resolveImageSrc,
} from "../api";
import { ensureJournalThumbnail } from "../journalThumb";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import {
  JOURNAL_PRESET_TAGS,
  type Game,
  type JournalEntry,
  type JournalEntryType,
  type JournalImageInput,
} from "../types";
import { GameSearchSelect } from "./GameSearchSelect";
import { RippleButton } from "./RippleButton";
import { RouteColorPicker } from "./RouteColorPicker";

interface JournalEditorModalProps {
  games: Game[];
  existingEntries?: JournalEntry[];
  initialEntry?: JournalEntry | null;
  defaultGameId?: string | null;
  defaultSessionDurationSeconds?: number;
  defaultImages?: JournalImageInput[];
  onSaved: (entry: JournalEntry) => void;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function toDatetimeLocalValue(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return toDatetimeLocalValue();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function extractImageExt(fileName: string, mimeType: string): string {
  const fromName = fileName.split(".").pop()?.toLowerCase();
  if (
    fromName &&
    ["png", "jpg", "jpeg", "webp", "gif", "bmp"].includes(fromName)
  ) {
    return fromName;
  }
  if (mimeType.includes("jpeg") || mimeType.includes("jpg")) return "jpg";
  if (mimeType.includes("webp")) return "webp";
  if (mimeType.includes("gif")) return "gif";
  if (mimeType.includes("bmp")) return "bmp";
  return "png";
}

export function JournalEditorModal({
  games,
  existingEntries = [],
  initialEntry,
  defaultGameId,
  defaultSessionDurationSeconds,
  defaultImages,
  onSaved,
  onClose,
  onNotify,
}: JournalEditorModalProps) {
  const isEditing = Boolean(initialEntry);

  const fallbackGameId = useMemo(() => {
    if (initialEntry?.gameId) return initialEntry.gameId;
    if (defaultGameId && games.some((g) => g.id === defaultGameId)) {
      return defaultGameId;
    }
    return games[0]?.id ?? "";
  }, [initialEntry, defaultGameId, games]);

  const [gameId, setGameId] = useState(fallbackGameId);
  const [entryType, setEntryType] = useState<JournalEntryType>(
    initialEntry?.entryType ?? "note"
  );
  const [route, setRoute] = useState(initialEntry?.route ?? "");
  const [title, setTitle] = useState(initialEntry?.title ?? "");

  const historyRoutesForGame = useMemo(() => {
    const set = new Set<string>();
    for (const e of existingEntries) {
      if (e.gameId === gameId && e.route.trim()) {
        set.add(e.route.trim());
      }
    }
    return Array.from(set);
  }, [existingEntries, gameId]);
  const [content, setContent] = useState(initialEntry?.content ?? "");
  const [tags, setTags] = useState<string[]>(initialEntry?.tags ?? []);
  const [customTag, setCustomTag] = useState("");
  const [spoiler, setSpoiler] = useState(initialEntry?.spoiler ?? false);
  const [createdAtLocal, setCreatedAtLocal] = useState(() =>
    toDatetimeLocalValue(initialEntry?.createdAt)
  );
  const [images, setImages] = useState<JournalImageInput[]>(() => {
    if (initialEntry?.images) {
      return initialEntry.images.map((img) => ({
        id: img.id,
        imagePath: img.imagePath,
        caption: img.caption,
        spoiler: img.spoiler,
      }));
    }
    return (defaultImages ?? []).map((img) => ({
      imagePath: img.imagePath,
      caption: img.caption || "",
      spoiler: Boolean(img.spoiler),
    }));
  });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const tempUploadedPathsRef = useRef<string[]>([]);
  const formRef = useRef<HTMLFormElement>(null);

  const sessionDuration =
    initialEntry?.sessionDurationSeconds ?? defaultSessionDurationSeconds ?? 0;

  function handleDismissWithoutSaving() {
    if (saving) return;
    if (tempUploadedPathsRef.current.length > 0) {
      void api
        .cleanupUnusedJournalImages(tempUploadedPathsRef.current)
        .catch(() => {});
    }
    onClose();
  }

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleDismissWithoutSaving();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saving]);

  async function ingestBrowserImageFiles(files: File[]) {
    const valid = files.filter(
      (f) =>
        f.type.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)
    );
    if (valid.length === 0) return;

    setUploading(true);
    let added = 0;
    try {
      for (const file of valid) {
        const buf = await file.arrayBuffer();
        const bytes = Array.from(new Uint8Array(buf));
        const ext = extractImageExt(file.name, file.type);
        const savedPath = await api.saveJournalImageBytes(bytes, ext);
        tempUploadedPathsRef.current.push(savedPath);
        void ensureJournalThumbnail(savedPath);
        setImages((prev) => [
          ...prev,
          { imagePath: savedPath, caption: "", spoiler: false },
        ]);
        added += 1;
      }
      if (added > 0) {
        onNotify(`已添加 ${added} 张截图`);
      }
    } catch (err) {
      onNotify(`导入截图失败：${String(err)}`, true);
    } finally {
      setUploading(false);
    }
  }

  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) imageFiles.push(file);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void ingestBrowserImageFiles(imageFiles);
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handlePickFiles() {
    try {
      const paths = await pickImageFiles("选择游玩截图（可多选）");
      if (paths.length === 0) return;
      setUploading(true);
      let added = 0;
      for (const src of paths) {
        const imported = await api.importJournalImageFile(src);
        tempUploadedPathsRef.current.push(imported);
        void ensureJournalThumbnail(imported);
        setImages((prev) => [
          ...prev,
          { imagePath: imported, caption: "", spoiler: false },
        ]);
        added += 1;
      }
      if (added > 0) {
        onNotify(`已导入 ${added} 张截图`);
      }
    } catch (err) {
      onNotify(`导入截图失败：${String(err)}`, true);
    } finally {
      setUploading(false);
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) {
      void ingestBrowserImageFiles(files);
    }
  }

  function toggleTag(tag: string) {
    setTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  }

  function addCustomTag() {
    const clean = customTag.trim();
    if (!clean) return;
    if (!tags.includes(clean)) {
      setTags((prev) => [...prev, clean]);
    }
    setCustomTag("");
  }

  function moveImage(index: number, delta: -1 | 1) {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= images.length) return;
    setImages((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!gameId) {
      onNotify("请先选择关联的作品", true);
      return;
    }
    if (!title.trim() && !content.trim() && images.length === 0) {
      onNotify("请填写感想内容、标题或至少添加一张截图", true);
      return;
    }

    let createdAtIso: string | undefined;
    if (createdAtLocal) {
      const parsed = new Date(createdAtLocal);
      if (!Number.isNaN(parsed.getTime())) {
        createdAtIso = parsed.toISOString();
      }
    }

    setSaving(true);
    try {
      const saved = await api.saveJournalEntry({
        id: initialEntry?.id,
        gameId,
        entryType,
        route: route.trim(),
        title: title.trim(),
        content: content.trim(),
        tags,
        spoiler,
        sessionDurationSeconds: sessionDuration,
        createdAt: createdAtIso,
        images,
      });

      const keptSet = new Set(saved.images.map((i) => i.imagePath));
      const orphans = tempUploadedPathsRef.current.filter(
        (p) => !keptSet.has(p)
      );
      if (orphans.length > 0) {
        void api.cleanupUnusedJournalImages(orphans).catch(() => {});
      }
      tempUploadedPathsRef.current = [];

      onSaved(saved);
    } catch (err) {
      onNotify(`保存履历失败：${String(err)}`, true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: EASE_OUT }}
      onClick={handleDismissWithoutSaving}
      onContextMenu={(e) => {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        handleDismissWithoutSaving();
      }}
      className="fixed inset-0 z-[115] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 6 }}
        transition={SPRING_GENTLE}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/80"
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-400">
              <Camera className="h-4.5 w-4.5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-100">
                {isEditing ? "编辑游玩履历" : "记一笔游玩履历"}
              </h3>
              <p className="text-[11px] text-zinc-500">
                支持直接 Ctrl+V 粘贴剪贴板截图、拖拽图片或选择本地文件
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleDismissWithoutSaving}
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
        >
          {/* 关联作品 & 记录时间 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                关联作品
              </label>
              <GameSearchSelect
                value={gameId}
                games={games}
                onChange={setGameId}
                placeholder="选择作品"
                className="w-full"
                buttonClassName="py-2.5"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                记录时间
              </label>
              <input
                type="datetime-local"
                value={createdAtLocal}
                onChange={(e) => setCreatedAtLocal(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900/90 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-fuchsia-500/60"
              />
            </div>
          </div>

          {/* 记录类型 + 关联游玩时长徽章 */}
          <div className="flex flex-wrap items-center justify-between gap-3">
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

            {sessionDuration > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs text-indigo-300">
                <Clock className="h-3.5 w-3.5" />
                关联时长：{formatPlayTime(sessionDuration)}
              </span>
            )}
          </div>

          {/* 攻略路线（可选）& 章节小标题（可选） */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <GitBranch className="h-3.5 w-3.5 text-sky-400" />
                攻略路线（可选）
              </label>
              <div className="flex items-center gap-2">
                <input
                  value={route}
                  onChange={(e) => setRoute(e.target.value)}
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900/80 px-3.5 py-2 text-sm text-zinc-100 outline-none focus:border-fuchsia-500/60"
                />
                {gameId && route.trim() && (
                  <RouteColorPicker
                    gameId={gameId}
                    route={route}
                    align="right"
                    size="md"
                  />
                )}
              </div>
              {historyRoutesForGame.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {historyRoutesForGame.map((r) => {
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
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900/80 px-3.5 py-2 text-sm text-zinc-100 outline-none focus:border-fuchsia-500/60"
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
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  formRef.current?.requestSubmit();
                }
              }}
              rows={4}
              className="w-full resize-y rounded-2xl border border-zinc-800 bg-zinc-900/70 p-3.5 text-sm leading-relaxed text-zinc-100 outline-none focus:border-fuchsia-500/60"
            />
          </div>

          {/* 截图上传与列表 */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <ImagePlus className="h-3.5 w-3.5 text-fuchsia-400" />
                截图画廊（{images.length} 张）
              </label>
              <button
                type="button"
                disabled={uploading}
                onClick={handlePickFiles}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 hover:border-fuchsia-500/40 hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50"
              >
                {uploading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-fuchsia-400" />
                ) : (
                  <Plus className="h-3.5 w-3.5 text-fuchsia-400" />
                )}
                选择本地图片
              </button>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
              className={`rounded-2xl border border-dashed p-3 transition ${
                dragOver
                  ? "border-fuchsia-400 bg-fuchsia-500/10"
                  : "border-zinc-800 bg-zinc-900/40"
              }`}
            >
              {images.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-5 text-center">
                  <ImagePlus className="mb-2 h-6 w-6 text-zinc-500" />
                  <p className="text-xs text-zinc-400">
                    把截图拖到这里，或直接按{" "}
                    <kbd className="rounded border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300">
                      Ctrl + V
                    </kbd>{" "}
                    粘贴剪贴板截图
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {images.map((img, idx) => (
                    <div
                      key={`${img.imagePath}-${idx}`}
                      className="group relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950"
                    >
                      <div className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-zinc-900/80">
                        <img
                          src={resolveImageSrc(img.imagePath)}
                          alt=""
                          className={`max-h-full max-w-full object-contain transition duration-200 ${
                            img.spoiler ? "blur-md scale-105" : ""
                          }`}
                        />
                        {img.spoiler && (
                          <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 text-[11px] font-medium text-white">
                            已设剧透遮罩
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            setImages((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, spoiler: !item.spoiler }
                                  : item
                              )
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition cursor-pointer ${
                            img.spoiler
                              ? "bg-amber-500/20 text-amber-300"
                              : "text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
                          }`}
                          title="切换单图剧透遮罩"
                        >
                          {img.spoiler ? (
                            <EyeOff className="h-3 w-3" />
                          ) : (
                            <Eye className="h-3 w-3" />
                          )}
                          剧透
                        </button>

                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveImage(idx, -1)}
                            className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-30 cursor-pointer"
                            title="前移"
                          >
                            <ArrowLeft className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === images.length - 1}
                            onClick={() => moveImage(idx, 1)}
                            className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 disabled:opacity-30 cursor-pointer"
                            title="后移"
                          >
                            <ArrowRight className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setImages((prev) =>
                                prev.filter((_, i) => i !== idx)
                              )
                            }
                            className="rounded p-0.5 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                            title="移除此图"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 标签 */}
          <div className="space-y-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Tag className="h-3.5 w-3.5 text-indigo-400" />
              标签
            </label>
            <div className="flex flex-wrap gap-1.5">
              {JOURNAL_PRESET_TAGS.map((tag) => {
                const active = tags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] transition cursor-pointer ${
                      active
                        ? "border-fuchsia-500/45 bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                        : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                    }`}
                  >
                    #{tag}
                  </button>
                );
              })}
              {tags
                .filter((t) => !JOURNAL_PRESET_TAGS.includes(t))
                .map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className="inline-flex items-center gap-1 rounded-full border border-indigo-500/45 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-medium text-indigo-200 cursor-pointer"
                  >
                    #{tag}
                    <X className="h-3 w-3" />
                  </button>
                ))}
            </div>

            <div className="flex gap-2">
              <input
                value={customTag}
                onChange={(e) => setCustomTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustomTag();
                  }
                }}
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-1.5 text-xs text-zinc-100 outline-none focus:border-fuchsia-500/60"
              />
              <button
                type="button"
                onClick={addCustomTag}
                className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
              >
                添加标签
              </button>
            </div>
          </div>

          {/* 整条剧透折叠开关 */}
          <label className="flex items-center justify-between rounded-2xl border border-zinc-800/80 bg-zinc-900/50 px-4 py-3 cursor-pointer">
            <div className="flex items-center gap-2.5">
              <EyeOff className="h-4 w-4 text-amber-400" />
              <div>
                <div className="text-xs font-medium text-zinc-200">
                  含剧透内容（默认模糊 / 折叠保护）
                </div>
                <div className="text-[11px] text-zinc-500">
                  在照片墙浏览时默认遮罩图片和正文，点击后展开
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              checked={spoiler}
              onChange={(e) => setSpoiler(e.target.checked)}
              className="h-4 w-4 accent-fuchsia-500 cursor-pointer"
            />
          </label>
        </form>

        {/* 底栏 */}
        <div className="flex items-center justify-between border-t border-zinc-800/80 px-6 py-4">
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
            <FileText className="h-3.5 w-3.5" />
            截图保存于便携目录 <code className="text-zinc-400">data/journal/</code>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleDismissWithoutSaving}
              className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2 text-xs text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving || uploading || !gameId}
              onClick={() => formRef.current?.requestSubmit()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition disabled:opacity-50 cursor-pointer"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {saving ? "保存中..." : isEditing ? "保存修改" : "保存履历"}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
