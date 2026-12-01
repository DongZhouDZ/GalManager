import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Award,
  BookOpenText,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FolderOpen,
  Gamepad2,
  GitBranch,
  Maximize2,
  Pencil,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  api,
  formatDateTime,
  formatPlayTime,
  pickImageSavePath,
  resolveImageSrc,
} from "../api";
import { EASE_OUT, POPOVER_TRANSITION, SPRING_GENTLE } from "../motion";
import { resolveRouteColorPreset, useRouteColors } from "../routeColors";
import { RouteColorPicker } from "./RouteColorPicker";
import {
  JOURNAL_TYPE_META,
  type Game,
  type JournalEntry,
} from "../types";

interface JournalLightboxModalProps {
  entry: JournalEntry;
  game?: Game | null;
  initialImageIndex?: number;
  nsfwBlur: boolean;
  onClose: () => void;
  onEdit: (entry: JournalEntry) => void;
  onDelete: (entry: JournalEntry) => void;
  onOpenGame: (gameId: string) => void;
  onNotify?: (msg: string, isError?: boolean) => void;
}

async function copyImageElementToClipboard(imgSrc: string): Promise<void> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("图片加载失败"));
    img.src = imgSrc;
  });

  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建画布上下文");
  ctx.drawImage(img, 0, 0);

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png")
  );
  if (!blob) throw new Error("转换 PNG 数据失败");

  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

export function JournalLightboxModal({
  entry,
  game,
  initialImageIndex = 0,
  nsfwBlur,
  onClose,
  onEdit,
  onDelete,
  onOpenGame,
  onNotify,
}: JournalLightboxModalProps) {
  const [imageIndex, setImageIndex] = useState(() =>
    Math.min(Math.max(0, initialImageIndex), Math.max(0, entry.images.length - 1))
  );
  const [revealedSpoiler, setRevealedSpoiler] = useState(false);

  // 全屏查看大图状态
  const routeColors = useRouteColors();
  const [fullViewerOpen, setFullViewerOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const draggingRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // 图片右键菜单状态
  const [imgMenu, setImgMenu] = useState<{ x: number; y: number } | null>(null);
  const imgMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setImageIndex(
      Math.min(
        Math.max(0, initialImageIndex),
        Math.max(0, entry.images.length - 1)
      )
    );
    setRevealedSpoiler(false);
    setFullViewerOpen(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setImgMenu(null);
  }, [entry.id, entry.images.length, initialImageIndex]);

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [imageIndex, fullViewerOpen]);

  useEffect(() => {
    if (!imgMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (imgMenuRef.current && !imgMenuRef.current.contains(e.target as Node)) {
        setImgMenu(null);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    return () => window.removeEventListener("mousedown", handleOutside);
  }, [imgMenu]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (imgMenu) {
          setImgMenu(null);
          return;
        }
        if (fullViewerOpen) {
          setFullViewerOpen(false);
          return;
        }
        onClose();
        return;
      }
      if (entry.images.length > 1) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          setImageIndex((prev) =>
            prev <= 0 ? entry.images.length - 1 : prev - 1
          );
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          setImageIndex((prev) =>
            prev >= entry.images.length - 1 ? 0 : prev + 1
          );
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [entry.images.length, fullViewerOpen, imgMenu, onClose]);

  const currentImage = entry.images[imageIndex];
  const currentImageSrc = currentImage
    ? resolveImageSrc(currentImage.imagePath)
    : "";
  const isImageProtected = Boolean(
    currentImage &&
      (entry.spoiler || currentImage.spoiler || (nsfwBlur && game?.nsfw)) &&
      !revealedSpoiler
  );
  const typeMeta = JOURNAL_TYPE_META[entry.entryType] ?? JOURNAL_TYPE_META.note;
  const coverSrc = resolveImageSrc(game?.coverPath);

  function openImageContextMenu(e: React.MouseEvent) {
    if (!currentImage || isImageProtected) return;
    e.preventDefault();
    e.stopPropagation();
    const menuW = 168;
    const menuH = 132;
    const pad = 10;
    const x = Math.min(
      Math.max(pad, e.clientX),
      Math.max(pad, window.innerWidth - menuW - pad)
    );
    const y = Math.min(
      Math.max(pad, e.clientY),
      Math.max(pad, window.innerHeight - menuH - pad)
    );
    setImgMenu({ x, y });
  }

  async function handleCopyImage() {
    if (!currentImageSrc) return;
    setImgMenu(null);
    try {
      await copyImageElementToClipboard(currentImageSrc);
      onNotify?.("已复制图片到剪贴板");
    } catch (err) {
      onNotify?.(`复制图片失败：${String(err)}`, true);
    }
  }

  async function handleSaveImageAs() {
    if (!currentImage) return;
    setImgMenu(null);
    const fileName =
      currentImage.imagePath.replace(/\\/g, "/").split("/").pop() ||
      "screenshot.png";
    try {
      const dest = await pickImageSavePath(fileName);
      if (!dest) return;
      await api.saveFileCopy(currentImage.imagePath, dest);
      onNotify?.("图片已另存为");
    } catch (err) {
      onNotify?.(`另存为失败：${String(err)}`, true);
    }
  }

  async function handleRevealOriginalPath() {
    if (!currentImage) return;
    setImgMenu(null);
    try {
      await api.revealInExplorer(currentImage.imagePath);
    } catch (err) {
      onNotify?.(`打开原路径失败：${String(err)}`, true);
    }
  }

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16, ease: EASE_OUT }}
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (imgMenu) {
            setImgMenu(null);
            return;
          }
          onClose();
        }}
        className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 8 }}
          transition={SPRING_GENTLE}
          onClick={(e) => e.stopPropagation()}
          className="flex max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/90 lg:flex-row"
        >
          {/* 左侧看图 / 无图引文展示区 */}
          <div className="relative flex min-h-[260px] flex-1 flex-col items-center justify-center bg-zinc-900/60 p-5 lg:min-h-[520px]">
            {entry.images.length > 0 && currentImage ? (
              <>
                <div className="group relative flex h-full max-h-[64vh] w-full items-center justify-center overflow-hidden rounded-2xl bg-black/40">
                  <img
                    src={currentImageSrc}
                    alt={entry.title || game?.title || "游玩截图"}
                    onClick={() => {
                      if (!isImageProtected) setFullViewerOpen(true);
                    }}
                    onContextMenu={openImageContextMenu}
                    title={
                      isImageProtected
                        ? undefined
                        : "左键查看大图 · 右键复制 / 另存为 / 打开原路径"
                    }
                    className={`max-h-[64vh] w-auto max-w-full rounded-xl object-contain transition duration-300 ${
                      isImageProtected
                        ? "blur-xl scale-105 opacity-75"
                        : "cursor-zoom-in"
                    }`}
                  />

                  {!isImageProtected && (
                    <div className="absolute top-3 right-3 flex items-center gap-1 rounded-full border border-white/15 bg-black/60 p-1 text-[11px] text-white opacity-0 backdrop-blur-md transition duration-200 group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCopyImage();
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-white/90 transition hover:bg-white/15 hover:text-white cursor-pointer"
                        title="复制图片"
                      >
                        <Copy className="h-3 w-3" />
                        复制
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleSaveImageAs();
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-white/90 transition hover:bg-white/15 hover:text-white cursor-pointer"
                        title="另存为"
                      >
                        <Download className="h-3 w-3" />
                        另存为
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRevealOriginalPath();
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-white/90 transition hover:bg-white/15 hover:text-white cursor-pointer"
                        title="打开原路径"
                      >
                        <FolderOpen className="h-3 w-3" />
                        原路径
                      </button>
                      <span className="mx-0.5 h-3 w-px bg-white/20" />
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setFullViewerOpen(true);
                        }}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-white/90 transition hover:bg-white/15 hover:text-white cursor-pointer"
                        title="全屏查看大图"
                      >
                        <Maximize2 className="h-3 w-3" />
                        查看大图
                      </button>
                    </div>
                  )}

                  {isImageProtected && (
                    <button
                      type="button"
                      onClick={() => setRevealedSpoiler(true)}
                      className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/45 text-white transition hover:bg-black/35 cursor-pointer"
                    >
                      <EyeOff className="h-7 w-7 text-amber-300" />
                      <span className="rounded-full border border-white/20 bg-black/50 px-4 py-1.5 text-xs font-medium backdrop-blur-sm">
                        {entry.spoiler || currentImage.spoiler
                          ? "含剧透内容 · 点击查看原图"
                          : "NSFW 模糊保护 · 点击查看原图"}
                      </span>
                    </button>
                  )}

                  {entry.images.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setImageIndex((prev) =>
                            prev <= 0 ? entry.images.length - 1 : prev - 1
                          )
                        }
                        className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full border border-white/15 bg-black/55 p-2 text-white backdrop-blur-md transition hover:bg-black/80 cursor-pointer"
                        title="上一张 (←)"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setImageIndex((prev) =>
                            prev >= entry.images.length - 1 ? 0 : prev + 1
                          )
                        }
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full border border-white/15 bg-black/55 p-2 text-white backdrop-blur-md transition hover:bg-black/80 cursor-pointer"
                        title="下一张 (→)"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                      <span className="absolute right-3 bottom-3 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                        {imageIndex + 1} / {entry.images.length}
                      </span>
                    </>
                  )}
                </div>

                {entry.images.length > 1 && (
                  <div className="mt-3 flex max-w-full gap-2 overflow-x-auto pb-1">
                    {entry.images.map((img, idx) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => setImageIndex(idx)}
                        className={`h-12 w-16 shrink-0 overflow-hidden rounded-lg border transition cursor-pointer ${
                          idx === imageIndex
                            ? "border-fuchsia-400 ring-2 ring-fuchsia-500/35"
                            : "border-zinc-800 opacity-60 hover:opacity-100"
                        }`}
                      >
                        <img
                          src={resolveImageSrc(img.thumbPath || img.imagePath)}
                          alt=""
                          className={`h-full w-full object-cover ${
                            (entry.spoiler ||
                              img.spoiler ||
                              (nsfwBlur && game?.nsfw)) &&
                            !revealedSpoiler
                              ? "blur-sm"
                              : ""
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="flex max-w-md flex-col items-center text-center p-6">
                <div
                  className={`mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border ${
                    entry.entryType === "milestone"
                      ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
                      : entry.entryType === "review"
                        ? "border-indigo-500/30 bg-indigo-500/15 text-indigo-400"
                        : "border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-400"
                  }`}
                >
                  {entry.entryType === "milestone" ? (
                    <Award className="h-7 w-7" />
                  ) : entry.entryType === "review" ? (
                    <BookOpenText className="h-7 w-7" />
                  ) : (
                    <Sparkles className="h-7 w-7" />
                  )}
                </div>
                <p className="text-sm font-medium text-zinc-200">
                  {entry.title || typeMeta.label}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-zinc-400">
                  {entry.content || "无附带截图的文字记忆"}
                </p>
              </div>
            )}
          </div>

          {/* 右侧档案详情区 */}
          <div className="flex w-full shrink-0 flex-col border-t border-zinc-800/80 lg:w-96 lg:border-t-0 lg:border-l">
            <div className="flex items-center justify-between gap-3 border-b border-zinc-800/80 px-5 py-4">
              {game ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenGame(game.id);
                  }}
                  className="group flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                  title="点击前往该作品详情页"
                >
                  <div className="h-11 w-8 shrink-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900">
                    {coverSrc ? (
                      <img
                        src={coverSrc}
                        alt=""
                        className={`h-full w-full object-cover ${
                          nsfwBlur && game.nsfw ? "blur-sm" : ""
                        }`}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-zinc-600">
                        <Gamepad2 className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-zinc-100 group-hover:text-fuchsia-300 transition">
                      <span className="truncate">{game.title}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
                    </div>
                    <div className="truncate text-[11px] text-zinc-500">
                      {game.developer || "点击查看作品详情"}
                    </div>
                  </div>
                </button>
              ) : (
                <div className="text-sm font-semibold text-zinc-300">
                  游玩履历详情
                </div>
              )}

              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${typeMeta.badgeClass}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${typeMeta.dotClass}`}
                  />
                  {typeMeta.label}
                </span>
                {entry.route && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                      resolveRouteColorPreset(
                        routeColors,
                        entry.gameId,
                        entry.route
                      ).badgeClass
                    }`}
                  >
                    <RouteColorPicker
                      gameId={entry.gameId}
                      route={entry.route}
                      align="left"
                      size="sm"
                    />
                    <GitBranch className="h-3 w-3" />
                    {entry.route}
                  </span>
                )}
                <span className="inline-flex items-center gap-1 text-[11px] text-zinc-400">
                  <Calendar className="h-3 w-3" />
                  {formatDateTime(entry.createdAt)}
                </span>
                {entry.sessionDurationSeconds > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300">
                    <Clock className="h-3 w-3 text-indigo-400" />
                    {formatPlayTime(entry.sessionDurationSeconds)}
                  </span>
                )}
              </div>

              {entry.title && (
                <h4 className="text-base font-semibold text-zinc-100">
                  {entry.title}
                </h4>
              )}

              {entry.spoiler && !revealedSpoiler ? (
                <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 text-center">
                  <p className="text-xs text-amber-200">
                    这条记忆包含剧透内容，已自动折叠
                  </p>
                  <button
                    type="button"
                    onClick={() => setRevealedSpoiler(true)}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25 transition cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    展开查看全部内容
                  </button>
                </div>
              ) : (
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">
                  {entry.content || (
                    <span className="text-zinc-500 italic">暂无文字感想</span>
                  )}
                </div>
              )}

              {entry.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {entry.tags.map((t) => (
                    <span
                      key={t}
                      className="rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-0.5 text-[11px] text-zinc-400"
                    >
                      #{t}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-zinc-800/80 px-5 py-3.5">
              <button
                type="button"
                onClick={() => onDelete(entry)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-600 hover:text-white transition cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                删除
              </button>
              <button
                type="button"
                onClick={() => onEdit(entry)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-200 hover:border-fuchsia-500/40 hover:bg-zinc-800 transition cursor-pointer"
              >
                <Pencil className="h-3.5 w-3.5 text-fuchsia-400" />
                编辑履历
              </button>
            </div>
          </div>
        </motion.div>
      </motion.div>

      {/* 全屏沉浸式大图查看器 */}
      <AnimatePresence>
        {fullViewerOpen && currentImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            onClick={() => setFullViewerOpen(false)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (imgMenu) {
                setImgMenu(null);
              } else {
                setFullViewerOpen(false);
              }
            }}
            onWheel={(e) => {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.2 : -0.2;
              setZoom((prev) => {
                const next = Math.min(4, Math.max(0.5, Number((prev + delta).toFixed(2))));
                if (next <= 1) setPan({ x: 0, y: 0 });
                return next;
              });
            }}
            onPointerMove={(e) => {
              const d = draggingRef.current;
              if (!d) return;
              setPan({
                x: d.origX + (e.clientX - d.startX),
                y: d.origY + (e.clientY - d.startY),
              });
            }}
            onPointerUp={() => {
              draggingRef.current = null;
            }}
            className="fixed inset-0 z-[130] flex items-center justify-center bg-black/92 backdrop-blur-lg select-none"
          >
            {/* 顶栏缩放控制 */}
            <div
              onClick={(e) => e.stopPropagation()}
              className="fixed top-5 right-6 z-20 flex items-center gap-1.5 rounded-2xl border border-white/15 bg-black/65 px-2.5 py-1.5 text-xs text-white backdrop-blur-md"
            >
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => {
                    const next = Math.max(0.5, Number((z - 0.25).toFixed(2)));
                    if (next <= 1) setPan({ x: 0, y: 0 });
                    return next;
                  })
                }
                className="rounded-lg p-1.5 hover:bg-white/15 cursor-pointer"
                title="缩小"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="min-w-[46px] text-center font-mono text-[11px]">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))
                }
                className="rounded-lg p-1.5 hover:bg-white/15 cursor-pointer"
                title="放大"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="rounded-lg p-1.5 hover:bg-white/15 cursor-pointer"
                title="还原 100%"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
              <div className="mx-1 h-4 w-px bg-white/15" />
              <button
                type="button"
                onClick={() => setFullViewerOpen(false)}
                className="rounded-lg p-1.5 hover:bg-white/15 cursor-pointer"
                title="关闭 (Esc)"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {entry.images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setImageIndex((prev) =>
                      prev <= 0 ? entry.images.length - 1 : prev - 1
                    );
                  }}
                  className="fixed left-6 top-1/2 z-20 -translate-y-1/2 rounded-full border border-white/15 bg-black/60 p-3 text-white backdrop-blur-md hover:bg-black/85 cursor-pointer"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setImageIndex((prev) =>
                      prev >= entry.images.length - 1 ? 0 : prev + 1
                    );
                  }}
                  className="fixed right-6 top-1/2 z-20 -translate-y-1/2 rounded-full border border-white/15 bg-black/60 p-3 text-white backdrop-blur-md hover:bg-black/85 cursor-pointer"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </>
            )}

            <img
              src={currentImageSrc}
              alt={entry.title || game?.title || "大图"}
              draggable={false}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (zoom > 1) {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                } else {
                  setZoom(2);
                }
              }}
              onPointerDown={(e) => {
                if (e.button !== 0 || zoom <= 1) return;
                e.stopPropagation();
                draggingRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: pan.x,
                  origY: pan.y,
                };
              }}
              onContextMenu={openImageContextMenu}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              }}
              className={`max-h-[92vh] max-w-[94vw] object-contain transition-transform duration-100 ${
                zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
              }`}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* 图片右键暗黑毛玻璃菜单（复制 / 另存为 / 打开原路径） */}
      <AnimatePresence>
        {imgMenu && (
          <motion.div
            ref={imgMenuRef}
            initial={{ opacity: 0, scale: 0.94, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: -2 }}
            transition={POPOVER_TRANSITION}
            style={{ left: imgMenu.x, top: imgMenu.y }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="fixed z-[160] w-44 rounded-2xl border border-zinc-700/80 bg-zinc-900/95 p-1.5 shadow-2xl shadow-black/80 backdrop-blur-xl select-none"
          >
            <button
              type="button"
              onClick={() => void handleCopyImage()}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs text-zinc-200 transition hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5 text-fuchsia-400" />
              复制图片
            </button>
            <button
              type="button"
              onClick={() => void handleSaveImageAs()}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs text-zinc-200 transition hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-indigo-400" />
              另存为...
            </button>
            <div className="my-1 h-px bg-zinc-800/80" />
            <button
              type="button"
              onClick={() => void handleRevealOriginalPath()}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs text-zinc-200 transition hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5 text-emerald-400" />
              打开原路径
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
