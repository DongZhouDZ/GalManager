import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Award,
  BookOpenText,
  Calendar,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Film,
  Gamepad2,
  GitBranch,
  Image as ImageIcon,
  LayoutGrid,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { formatDateTime, formatPlayTime, resolveImageSrc } from "../api";
import {
  classifyJournalCard,
  computeGalleryColumns,
  distributeToMasonryColumns,
  groupJournalByGameTrack,
  groupJournalByMonth,
  normalizeJournalViewMode,
  segmentMonthEntries,
  type JournalGameTrack,
} from "../journalLayout";
import { ensureJournalThumbnail, getCachedThumbPath } from "../journalThumb";
import { EASE_OUT } from "../motion";
import { resolveRouteColorPreset, useRouteColors } from "../routeColors";
import {
  JOURNAL_TYPE_META,
  STATUS_META,
  type Game,
  type JournalEntry,
  type JournalEntryType,
  type JournalImage,
  type JournalViewMode,
} from "../types";
import { CustomSelect } from "./CustomSelect";
import { GameSearchSelect } from "./GameSearchSelect";
import { RippleButton } from "./RippleButton";
import { RouteSwimlanesView } from "./RouteSwimlanesView";

interface JournalViewProps {
  entries: JournalEntry[];
  games: Game[];
  nsfwBlur: boolean;
  initialGameFilter?: string | null;
  onClearInitialGameFilter?: () => void;
  pendingScreenshotsCount?: number;
  onOpenPendingScreenshots?: (gameId?: string) => void;
  onCreateEntry: (gameId?: string) => void;
  onOpenEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onEditEntry: (entry: JournalEntry) => void;
  onDeleteEntry: (entry: JournalEntry) => void;
  onSelectGame: (gameId: string) => void;
}

const VIEW_MODE_KEY = "galmanager.journalViewMode";
const GALLERY_SCALE_KEY = "galmanager.journalGalleryScale";
const TRACK_CARD_WIDTH_KEY = "galmanager.journalTrackCardWidth";

const GALLERY_MIN = 70;
const GALLERY_MAX = 130;
const GALLERY_DEFAULT = 100;

const TRACK_MIN = 200;
const TRACK_MAX = 360;
const TRACK_DEFAULT = 256;

const PAGE_BATCH_SIZE = 36;

function loadViewMode(): JournalViewMode {
  try {
    return normalizeJournalViewMode(localStorage.getItem(VIEW_MODE_KEY));
  } catch {
    return "gallery";
  }
}

function loadNumberPref(key: string, min: number, max: number, fallback: number) {
  try {
    const raw = Number(localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) return raw;
  } catch {
    // ignore
  }
  return fallback;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${m}-${day}`;
}

/**
 * 履历缩略图懒渲染组件：优先用 WebP 轻量缩略图，不存在则后台异步生成
 */
const JournalThumbImage = memo(function JournalThumbImage({
  image,
  className,
  blurred,
  alt = "",
}: {
  image: JournalImage;
  className?: string;
  blurred?: boolean;
  alt?: string;
}) {
  const [thumbPath, setThumbPath] = useState<string>(
    () => image.thumbPath || getCachedThumbPath(image.imagePath) || ""
  );

  useEffect(() => {
    const known = image.thumbPath || getCachedThumbPath(image.imagePath) || "";
    setThumbPath(known);
    if (known) {
      return;
    }
    let cancelled = false;
    void ensureJournalThumbnail(image.imagePath).then((p) => {
      if (!cancelled && p) setThumbPath(p);
    });
    return () => {
      cancelled = true;
    };
  }, [image.imagePath, image.thumbPath]);

  const src = resolveImageSrc(thumbPath || image.imagePath);

  return (
    <img
      src={src}
      alt={alt}
      draggable={false}
      loading="lazy"
      decoding="async"
      className={`${className ?? ""} ${
        blurred ? "blur-xl scale-110 brightness-75" : ""
      }`}
    />
  );
});

/**
 * 顶部紧凑缩放滑条
 */
function ScaleSliderControl({
  value,
  min,
  max,
  step,
  defaultValue,
  label,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  label: string;
  onChange: (next: number) => void;
}) {
  return (
    <div
      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/85 px-2.5 py-1 text-[11px] text-zinc-400"
      title="按住 Ctrl + 滚轮也可快速缩放，点击百分比重置"
    >
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - step))}
        className="rounded p-0.5 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
        title="缩小"
      >
        <ZoomOut className="h-3.5 w-3.5" />
      </button>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1 w-20 accent-fuchsia-500 cursor-pointer"
      />
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + step))}
        className="rounded p-0.5 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
        title="放大"
      >
        <ZoomIn className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onChange(defaultValue)}
        className="ml-0.5 min-w-[36px] text-center font-mono text-[10px] text-zinc-400 hover:text-fuchsia-300 transition cursor-pointer"
        title="点击重置默认尺寸"
      >
        {label}
      </button>
    </div>
  );
}

/**
 * 手账画廊单张卡片（支持 4 种自动形态：通关横幅 / 多图拼图 / 单图 CG / 名台词便签）
 */
const GalleryEntryCard = memo(function GalleryEntryCard({
  entry,
  game,
  nsfwBlur,
  revealed,
  routeColors,
  onToggleReveal,
  onOpenEntry,
  onEditEntry,
  onDeleteEntry,
  onSelectGame,
}: {
  entry: JournalEntry;
  game?: Game;
  nsfwBlur: boolean;
  revealed: boolean;
  routeColors: Record<string, string>;
  onToggleReveal: (id: string) => void;
  onOpenEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onEditEntry: (entry: JournalEntry) => void;
  onDeleteEntry: (entry: JournalEntry) => void;
  onSelectGame: (gameId: string) => void;
}) {
  const variant = classifyJournalCard(entry);
  const hasRoute = entry.route.trim().length > 0;
  const routePreset = hasRoute
    ? resolveRouteColorPreset(routeColors, entry.gameId, entry.route)
    : null;
  const typeMeta = JOURNAL_TYPE_META[entry.entryType] ?? JOURNAL_TYPE_META.note;
  const isNsfwBlurred = Boolean(nsfwBlur && game?.nsfw && !revealed);
  const isEntrySpoilerBlurred = Boolean(entry.spoiler && !revealed);
  const anyMasked = isEntrySpoilerBlurred || isNsfwBlurred;

  const actionButtons = (
    <div
      className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100"
      onClick={(e) => e.stopPropagation()}
    >
      {entry.spoiler && (
        <button
          type="button"
          onClick={() => onToggleReveal(entry.id)}
          className="rounded-lg bg-zinc-900/90 p-1.5 text-zinc-300 hover:bg-amber-500/20 hover:text-amber-300 transition cursor-pointer"
          title={revealed ? "重新遮罩剧透" : "临时展开剧透"}
        >
          {revealed ? (
            <EyeOff className="h-3.5 w-3.5" />
          ) : (
            <Eye className="h-3.5 w-3.5" />
          )}
        </button>
      )}
      <button
        type="button"
        onClick={() => onEditEntry(entry)}
        className="rounded-lg bg-zinc-900/90 p-1.5 text-zinc-300 hover:bg-fuchsia-500/20 hover:text-fuchsia-300 transition cursor-pointer"
        title="编辑履历"
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onDeleteEntry(entry)}
        className="rounded-lg bg-zinc-900/90 p-1.5 text-zinc-300 hover:bg-rose-500/20 hover:text-rose-400 transition cursor-pointer"
        title="删除履历"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  // 1) 通关里程碑纪念横幅（多列下横跨 2 列，成为月份内的视觉高潮）
  if (variant === "milestone-banner") {
    const coverSrc = game?.coverPath ? resolveImageSrc(game.coverPath) : "";
    const leadImage = entry.images[0];
    const leadImageMasked = Boolean(
      leadImage && (isEntrySpoilerBlurred || isNsfwBlurred || (leadImage.spoiler && !revealed))
    );
    return (
      <article
        onClick={() =>
          isEntrySpoilerBlurred ? onToggleReveal(entry.id) : onOpenEntry(entry, 0)
        }
        className="group relative w-full overflow-hidden rounded-2xl border border-emerald-500/35 bg-zinc-900/80 transition duration-200 hover:border-emerald-400/55 journal-card-shadow cursor-pointer"
      >
        {coverSrc && (
          <img
            src={coverSrc}
            alt=""
            loading="lazy"
            className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-15 blur-2xl"
          />
        )}
        <div className="relative flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            {leadImage ? (
              <div
                onClick={(e) => {
                  if (!leadImageMasked) return;
                  e.stopPropagation();
                  onToggleReveal(entry.id);
                }}
                className="relative h-22 w-36 shrink-0 overflow-hidden rounded-xl border border-emerald-500/30 bg-zinc-950/60"
              >
                <JournalThumbImage
                  image={leadImage}
                  blurred={leadImageMasked}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                />
                {leadImageMasked && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                      <EyeOff className="h-3 w-3 text-amber-300" />
                      点击查看
                    </span>
                  </div>
                )}
                {entry.images.length > 1 && (
                  <span className="absolute right-1.5 bottom-1.5 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white">
                    {entry.images.length} 图
                  </span>
                )}
              </div>
            ) : coverSrc ? (
              <div className="h-22 w-16 shrink-0 overflow-hidden rounded-xl border border-emerald-500/30 bg-zinc-950/60 shadow-md">
                <img
                  src={coverSrc}
                  alt=""
                  loading="lazy"
                  className={`h-full w-full object-cover ${
                    isNsfwBlurred ? "blur-md scale-110" : ""
                  }`}
                />
              </div>
            ) : (
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-emerald-500/35 bg-emerald-500/15 text-emerald-400">
                <Award className="h-7 w-7" />
              </div>
            )}

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-500">
                  <Award className="h-3 w-3" />
                  里程碑
                </span>
                {game && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectGame(game.id);
                    }}
                    className="truncate text-xs font-medium text-zinc-300 hover:text-fuchsia-300 transition cursor-pointer"
                  >
                    《{game.title}》
                  </button>
                )}
                {routePreset && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${routePreset.badgeClass}`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: routePreset.dotColor }}
                    />
                    {entry.route}
                  </span>
                )}
                <span className="text-[11px] text-zinc-500">
                  {formatDateTime(entry.createdAt)}
                </span>
              </div>

              <h3 className="text-base font-semibold text-zinc-100">
                {entry.title || (game ? `达成《${game.title}》里程碑` : "通关里程碑")}
              </h3>

              {entry.content && (
                <p
                  className={`line-clamp-2 text-xs leading-relaxed text-zinc-400 ${
                    isEntrySpoilerBlurred ? "blur-sm select-none" : ""
                  }`}
                >
                  {entry.content}
                </p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center justify-between gap-3 sm:flex-col sm:items-end">
            {actionButtons}
            <div className="flex items-center gap-3 text-xs">
              {game && game.playTimeSeconds > 0 && (
                <span className="inline-flex items-center gap-1 text-zinc-400">
                  <Clock className="h-3.5 w-3.5 text-emerald-400" />
                  {formatPlayTime(game.playTimeSeconds)}
                </span>
              )}
              {game && game.rating > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-400">
                  <Star className="h-3.5 w-3.5 fill-amber-400" />
                  {game.rating}/10
                </span>
              )}
            </div>
          </div>
        </div>
      </article>
    );
  }

  // 2) 纯文字 / 名台词随笔便签卡（无截图时也有精致呼吸感）
  if (variant === "quote-note") {
    return (
      <article
        onClick={() =>
          isEntrySpoilerBlurred
            ? onToggleReveal(entry.id)
            : onOpenEntry(entry, 0)
        }
        className="group relative flex flex-col justify-between rounded-2xl border border-zinc-800/90 bg-zinc-900/75 p-4 transition duration-200 hover:-translate-y-0.5 hover:border-fuchsia-500/40 journal-card-shadow cursor-pointer"
        style={
          routePreset
            ? { borderColor: routePreset.lineColor }
            : undefined
        }
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {game && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectGame(game.id);
                }}
                className="max-w-[160px] truncate rounded-full border border-zinc-800 bg-zinc-950/70 px-2.5 py-0.5 text-[11px] font-medium text-zinc-300 hover:border-fuchsia-500/40 hover:text-fuchsia-300 transition cursor-pointer"
              >
                {game.title}
              </button>
            )}
            {routePreset && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${routePreset.badgeClass}`}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: routePreset.dotColor }}
                />
                {entry.route}
              </span>
            )}
          </div>
          {actionButtons}
        </div>

        <div className="my-3.5 space-y-1.5">
          <div
            className="font-serif text-2xl leading-none opacity-55"
            style={{
              color: routePreset
                ? routePreset.dotColor
                : "var(--color-fuchsia-400)",
            }}
          >
            “
          </div>
          {entry.title && (
            <h3 className="text-sm font-semibold text-zinc-100">
              {entry.title}
            </h3>
          )}
          {isEntrySpoilerBlurred ? (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/12 px-3 py-2 text-xs font-medium text-amber-500">
              <EyeOff className="h-3.5 w-3.5 shrink-0" />
              <span>含剧透文字，点击临时查看</span>
            </div>
          ) : (
            <p className="line-clamp-5 whitespace-pre-wrap text-xs leading-relaxed text-zinc-200">
              {entry.content || "（空白记录）"}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/70 pt-2.5 text-[11px] text-zinc-500">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] ${typeMeta.badgeClass}`}
            >
              {typeMeta.label}
            </span>
            {entry.tags.slice(0, 2).map((tag) => (
              <span key={tag} className="text-[10px] text-zinc-400">
                #{tag}
              </span>
            ))}
          </div>
          <span>{formatDateTime(entry.createdAt)}</span>
        </div>
      </article>
    );
  }

  // 3) 多图拼图卡（1 大 + 2 小） & 4) 单图 CG 卡
  const isCollage = variant === "collage";
  const extraCount = Math.max(0, entry.images.length - 3);

  return (
    <article
      onClick={() =>
        anyMasked ? onToggleReveal(entry.id) : onOpenEntry(entry, 0)
      }
      className="group relative flex flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/75 transition duration-200 hover:-translate-y-0.5 hover:border-fuchsia-500/40 journal-card-shadow cursor-pointer"
    >
      {/* 图片区域 */}
      <div className="relative bg-zinc-950/70">
        {isCollage ? (
          entry.images.length === 2 ? (
            /* 2 张图改为左右并排紧凑双格，避免上下堆叠拉出过高卡片 */
            <div className="grid grid-cols-2 gap-1 p-1.5">
              {entry.images.slice(0, 2).map((img, idx) => (
                <div
                  key={img.id || idx}
                  onClick={(e) => {
                    if (anyMasked) return;
                    e.stopPropagation();
                    onOpenEntry(entry, idx);
                  }}
                  className="relative aspect-[4/3] overflow-hidden rounded-xl bg-zinc-900"
                >
                  <JournalThumbImage
                    image={img}
                    blurred={anyMasked || (img.spoiler && !revealed)}
                    className="h-full w-full object-cover transition duration-300 hover:scale-105"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1 p-1.5">
              {/* 主图 */}
              <div
                onClick={(e) => {
                  if (anyMasked) return;
                  e.stopPropagation();
                  onOpenEntry(entry, 0);
                }}
                className="relative col-span-2 aspect-[16/9] overflow-hidden rounded-xl bg-zinc-900"
              >
                <JournalThumbImage
                  image={entry.images[0]}
                  blurred={
                    anyMasked || (entry.images[0].spoiler && !revealed)
                  }
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                />
              </div>
              {/* 副图 1 */}
              <div
                onClick={(e) => {
                  if (anyMasked) return;
                  e.stopPropagation();
                  onOpenEntry(entry, 1);
                }}
                className="relative aspect-[16/10] overflow-hidden rounded-lg bg-zinc-900"
              >
                <JournalThumbImage
                  image={entry.images[1]}
                  blurred={
                    anyMasked || (entry.images[1].spoiler && !revealed)
                  }
                  className="h-full w-full object-cover transition duration-300 hover:scale-105"
                />
              </div>
              {/* 副图 2（若有 ≥3 张） */}
              {entry.images[2] && (
                <div
                  onClick={(e) => {
                    if (anyMasked) return;
                    e.stopPropagation();
                    onOpenEntry(entry, 2);
                  }}
                  className="relative aspect-[16/10] overflow-hidden rounded-lg bg-zinc-900"
                >
                  <JournalThumbImage
                    image={entry.images[2]}
                    blurred={
                      anyMasked || (entry.images[2].spoiler && !revealed)
                    }
                    className="h-full w-full object-cover transition duration-300 hover:scale-105"
                  />
                  {extraCount > 0 && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-xs font-semibold text-white backdrop-blur-[1px]">
                      +{extraCount} 张
                    </div>
                  )}
                </div>
              )}
            </div>
          )
        ) : (
          <div className="relative aspect-[16/10] w-full overflow-hidden bg-zinc-900">
            <JournalThumbImage
              image={entry.images[0]}
              blurred={
                anyMasked || (entry.images[0].spoiler && !revealed)
              }
              className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
            />
          </div>
        )}

        {/* 左上游戏名胶囊 */}
        {game && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectGame(game.id);
            }}
            className="absolute top-2.5 left-2.5 max-w-[60%] truncate rounded-full bg-black/65 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm hover:bg-fuchsia-500 transition cursor-pointer"
          >
            {game.title}
          </button>
        )}

        {/* 右上快捷操作 */}
        <div className="absolute top-2 right-2">{actionButtons}</div>

        {/* 剧透 / NSFW 中心提示徽章 */}
        {anyMasked && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-white backdrop-blur-md">
              <EyeOff className="h-3.5 w-3.5 text-amber-300" />
              {isEntrySpoilerBlurred ? "含剧透 · 点击查看" : "NSFW · 点击查看"}
            </span>
          </div>
        )}
      </div>

      {/* 卡片正文区 */}
      <div className="flex flex-1 flex-col justify-between gap-2 p-3.5">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-1.5">
              {routePreset && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${routePreset.badgeClass}`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: routePreset.dotColor }}
                  />
                  {entry.route}
                </span>
              )}
              {entry.entryType !== "note" && (
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] ${typeMeta.badgeClass}`}
                >
                  {typeMeta.label}
                </span>
              )}
            </div>
            <span className="text-zinc-500">
              {formatDateTime(entry.createdAt)}
            </span>
          </div>

          {entry.title && (
            <h3 className="line-clamp-1 text-sm font-semibold text-zinc-100">
              {entry.title}
            </h3>
          )}

          {entry.content && (
            <p
              className={`line-clamp-3 text-xs leading-relaxed text-zinc-400 ${
                isEntrySpoilerBlurred ? "blur-sm select-none" : ""
              }`}
            >
              {entry.content}
            </p>
          )}
        </div>

        {(entry.tags.length > 0 || entry.sessionDurationSeconds > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-zinc-800/60 pt-2 text-[10px] text-zinc-500">
            <div className="flex flex-wrap gap-1.5">
              {entry.tags.slice(0, 3).map((tag) => (
                <span key={tag} className="text-zinc-400">
                  #{tag}
                </span>
              ))}
            </div>
            {entry.sessionDurationSeconds > 0 && (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />
                {formatPlayTime(entry.sessionDurationSeconds)}
              </span>
            )}
          </div>
        )}
      </div>
    </article>
  );
});

/**
 * 视图 1：CG 手账瀑布流画廊
 */
function HandcraftGalleryView({
  entries,
  totalFilteredCount,
  gameMap,
  nsfwBlur,
  galleryScale,
  onChangeGalleryScale,
  canShowRoutes,
  showRoutes,
  onToggleShowRoutes,
  revealedIds,
  onToggleReveal,
  onOpenEntry,
  onEditEntry,
  onDeleteEntry,
  onSelectGame,
}: {
  entries: JournalEntry[];
  totalFilteredCount: number;
  gameMap: Map<string, Game>;
  nsfwBlur: boolean;
  galleryScale: number;
  onChangeGalleryScale: (next: number) => void;
  canShowRoutes: boolean;
  showRoutes: boolean;
  onToggleShowRoutes: () => void;
  revealedIds: Set<string>;
  onToggleReveal: (id: string) => void;
  onOpenEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onEditEntry: (entry: JournalEntry) => void;
  onDeleteEntry: (entry: JournalEntry) => void;
  onSelectGame: (gameId: string) => void;
}) {
  const routeColors = useRouteColors();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(1200);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    setContainerWidth(el.clientWidth || 1200);
    const ro = new ResizeObserver((list) => {
      const w = list[0]?.contentRect.width;
      if (w && w > 0) setContainerWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const deferredScale = useDeferredValue(galleryScale);
  const columns = computeGalleryColumns(deferredScale, containerWidth);
  const monthGroups = useMemo(() => groupJournalByMonth(entries), [entries]);

  const gridColsClass =
    columns === 4
      ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      : columns === 3
        ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
        : columns === 2
          ? "grid-cols-1 sm:grid-cols-2"
          : "grid-cols-1 max-w-2xl mx-auto";

  return (
    <div ref={wrapperRef} className="mx-auto w-full max-w-[1600px] space-y-6 pb-4">
      {/* 顶部子工具栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <span className="text-xs text-zinc-500">
          手账画廊 · 显示 {entries.length} / {totalFilteredCount} 条记忆
        </span>
        <div className="flex flex-wrap items-center gap-2.5">
          {canShowRoutes && (
            <button
              type="button"
              onClick={onToggleShowRoutes}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                showRoutes
                  ? "border-sky-500/45 bg-sky-500/20 text-sky-200"
                  : "border-zinc-800 bg-zinc-900/85 text-zinc-300 hover:border-sky-500/35 hover:text-sky-200"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5 text-sky-400" />
              平行路线轨
            </button>
          )}
          <ScaleSliderControl
            value={galleryScale}
            min={GALLERY_MIN}
            max={GALLERY_MAX}
            step={5}
            defaultValue={GALLERY_DEFAULT}
            label={`${galleryScale}%`}
            onChange={onChangeGalleryScale}
          />
        </div>
      </div>

      {/* 按月份分区的真瀑布流手账（里程碑全宽独立行 + 普通卡片最短列自动填缝 + 流动浮现动画） */}
      {monthGroups.map((group) => {
        const segments = segmentMonthEntries(group.entries);
        return (
          <section key={group.key} className="space-y-4">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-800 bg-zinc-900/90 px-3.5 py-1 text-xs font-semibold text-zinc-200">
                <Calendar className="h-3.5 w-3.5 text-fuchsia-400" />
                {group.label}
              </span>
              <div className="h-px flex-1 bg-zinc-800/70" />
              <span className="text-[11px] text-zinc-500">
                {group.entryCount} 条记忆
                {group.imageCount > 0 ? ` · ${group.imageCount} 张截图` : ""}
              </span>
            </div>

            {segments.map((seg, segIdx) => {
              if (seg.kind === "milestone") {
                return (
                  <motion.div
                    key={seg.entry.id}
                    initial={{ opacity: 0, y: 28, scale: 0.96 }}
                    whileInView={{ opacity: 1, y: 0, scale: 1 }}
                    viewport={{
                      once: false,
                      amount: 0.08,
                      margin: "0px 0px -24px 0px",
                    }}
                    transition={{ duration: 0.36, ease: EASE_OUT }}
                  >
                    <GalleryEntryCard
                      entry={seg.entry}
                      game={gameMap.get(seg.entry.gameId)}
                      nsfwBlur={nsfwBlur}
                      revealed={revealedIds.has(seg.entry.id)}
                      routeColors={routeColors}
                      onToggleReveal={onToggleReveal}
                      onOpenEntry={onOpenEntry}
                      onEditEntry={onEditEntry}
                      onDeleteEntry={onDeleteEntry}
                      onSelectGame={onSelectGame}
                    />
                  </motion.div>
                );
              }

              const masonryCols = distributeToMasonryColumns(
                seg.entries,
                columns
              );
              return (
                <div
                  key={`${group.key}-grid-${segIdx}`}
                  className={`grid gap-4 items-start ${gridColsClass}`}
                >
                  {masonryCols.map((colItems, colIdx) => (
                    <div key={colIdx} className="flex min-w-0 flex-col gap-4">
                      {colItems.map(({ entry }) => (
                        <motion.div
                          key={entry.id}
                          initial={{ opacity: 0, y: 28, scale: 0.96 }}
                          whileInView={{ opacity: 1, y: 0, scale: 1 }}
                          viewport={{
                            once: false,
                            amount: 0.08,
                            margin: "0px 0px -24px 0px",
                          }}
                          transition={{
                            duration: 0.36,
                            delay: colIdx * 0.04,
                            ease: EASE_OUT,
                          }}
                        >
                          <GalleryEntryCard
                            entry={entry}
                            game={gameMap.get(entry.gameId)}
                            nsfwBlur={nsfwBlur}
                            revealed={revealedIds.has(entry.id)}
                            routeColors={routeColors}
                            onToggleReveal={onToggleReveal}
                            onOpenEntry={onOpenEntry}
                            onEditEntry={onEditEntry}
                            onDeleteEntry={onDeleteEntry}
                            onSelectGame={onSelectGame}
                          />
                        </motion.div>
                      ))}
                    </div>
                  ))}
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}

/**
 * 单条作品横向胶片轨
 */
const GameTrackRow = memo(function GameTrackRow({
  track,
  cardWidth,
  collapsed,
  onToggleCollapse,
  nsfwBlur,
  revealedIds,
  routeColors,
  onToggleReveal,
  onOpenEntry,
  onEditEntry,
  onDeleteEntry,
  onSelectGame,
  onOpenGameRoutes,
}: {
  track: JournalGameTrack;
  cardWidth: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  nsfwBlur: boolean;
  revealedIds: Set<string>;
  routeColors: Record<string, string>;
  onToggleReveal: (id: string) => void;
  onOpenEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onEditEntry: (entry: JournalEntry) => void;
  onDeleteEntry: (entry: JournalEntry) => void;
  onSelectGame: (gameId: string) => void;
  onOpenGameRoutes: (gameId: string) => void;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    lastX: number;
    lastTime: number;
    velocity: number; // px / ms（scrollLeft 方向）
    moved: boolean;
  }>({
    active: false,
    startX: 0,
    startScrollLeft: 0,
    lastX: 0,
    lastTime: 0,
    velocity: 0,
    moved: false,
  });
  const inertiaRafRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const stopInertia = useCallback(() => {
    if (inertiaRafRef.current !== null) {
      window.cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
  }, []);

  const game = track.game;
  const statusMeta = game ? STATUS_META[game.status] : null;
  const coverSrc = game?.coverPath ? resolveImageSrc(game.coverPath) : "";
  const coverNsfw = Boolean(nsfwBlur && game?.nsfw);

  const updateScrollArrows = useCallback(() => {
    const el = railRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 8);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, []);

  useEffect(() => {
    if (collapsed) return;
    updateScrollArrows();
    const el = railRef.current;
    if (!el) return;
    const ro = new ResizeObserver(updateScrollArrows);
    ro.observe(el);
    return () => ro.disconnect();
  }, [collapsed, cardWidth, track.entries.length, updateScrollArrows]);

  useEffect(() => {
    const startInertia = (initialVelocity: number) => {
      stopInertia();
      const el = railRef.current;
      if (!el || Math.abs(initialVelocity) < 0.08) return;
      let v = Math.max(-3.6, Math.min(3.6, initialVelocity));
      let prevTime = performance.now();

      const step = (now: number) => {
        const dt = Math.min(32, Math.max(1, now - prevTime));
        prevTime = now;
        const target = railRef.current;
        if (!target) {
          inertiaRafRef.current = null;
          return;
        }
        const before = target.scrollLeft;
        target.scrollLeft = before + v * dt;
        // 帧率无关阻尼（60Hz/144Hz/240Hz 手感一致）
        v *= Math.pow(0.92, dt / 16.67);
        const hitEdge = Math.abs(target.scrollLeft - before) < 0.1;
        if (Math.abs(v) < 0.02 || hitEdge) {
          inertiaRafRef.current = null;
          return;
        }
        inertiaRafRef.current = window.requestAnimationFrame(step);
      };
      inertiaRafRef.current = window.requestAnimationFrame(step);
    };

    const endDrag = () => {
      const st = dragStateRef.current;
      if (!st.active) return;
      st.active = false;
      setDragging(false);
      // 若松手前鼠标已静止超过 70ms，不触发惯性
      const stale = performance.now() - st.lastTime > 70;
      const releaseVelocity = stale ? 0 : st.velocity;
      st.velocity = 0;
      if (st.moved && Math.abs(releaseVelocity) >= 0.08) {
        startInertia(releaseVelocity);
      }
      // 稍后复位 moved，确保紧随其后的 click 回调能识别刚才是否发生了拖拽
      window.setTimeout(() => {
        dragStateRef.current.moved = false;
      }, 0);
    };
    const onMouseMove = (e: MouseEvent) => {
      const st = dragStateRef.current;
      const el = railRef.current;
      if (!st.active || !el) return;
      if ((e.buttons & 1) === 0) {
        endDrag();
        return;
      }
      const now = performance.now();
      const dxTotal = e.clientX - st.startX;
      if (Math.abs(dxTotal) > 5) st.moved = true;
      const dt = Math.max(1, now - st.lastTime);
      const instantV = -(e.clientX - st.lastX) / dt;
      // 指数平滑采样速度，消除偶发跳帧抖动
      st.velocity = st.velocity * 0.45 + instantV * 0.55;
      st.lastX = e.clientX;
      st.lastTime = now;
      el.scrollLeft = st.startScrollLeft - dxTotal;
    };
    const cancelDrag = () => {
      stopInertia();
      const st = dragStateRef.current;
      st.velocity = 0;
      st.moved = false;
      if (!st.active) return;
      st.active = false;
      setDragging(false);
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", endDrag);
    window.addEventListener("blur", cancelDrag);
    return () => {
      stopInertia();
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", endDrag);
      window.removeEventListener("blur", cancelDrag);
    };
  }, [stopInertia]);

  const handleRailMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    const el = railRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 4) return;
    stopInertia();
    const now = performance.now();
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      lastX: e.clientX,
      lastTime: now,
      velocity: 0,
      moved: false,
    };
    setDragging(true);
  };

  const scrollRailBy = (direction: -1 | 1) => {
    stopInertia();
    const el = railRef.current;
    if (!el) return;
    const step = Math.max(cardWidth * 1.4, el.clientWidth * 0.72);
    el.scrollBy({ left: direction * step, behavior: "smooth" });
  };

  return (
    <section className="rounded-2xl border border-zinc-800/85 bg-zinc-900/55 p-4 journal-card-shadow">
      <div className="flex flex-col gap-4 md:flex-row md:items-stretch">
        {/* 左侧作品封面锚点卡 */}
        <div className="flex shrink-0 flex-row gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/65 p-3 md:w-48 md:flex-col">
          <button
            type="button"
            onClick={() => onSelectGame(track.gameId)}
            className="group/cover relative h-24 w-18 shrink-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 md:h-44 md:w-full cursor-pointer"
            title="打开作品详情页"
          >
            {coverSrc ? (
              <img
                src={coverSrc}
                alt={game?.title ?? ""}
                loading="lazy"
                className={`h-full w-full object-cover transition duration-300 group-hover/cover:scale-105 ${
                  coverNsfw ? "blur-lg scale-110" : ""
                }`}
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-zinc-600">
                <Gamepad2 className="h-8 w-8" />
              </div>
            )}
            {statusMeta && game?.status !== "none" && (
              <span
                className={`absolute top-2 left-2 rounded-full border px-2 py-0.5 text-[10px] font-medium backdrop-blur-md ${statusMeta.badgeClass}`}
              >
                {statusMeta.label}
              </span>
            )}
          </button>

          <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
            <div>
              <button
                type="button"
                onClick={() => onSelectGame(track.gameId)}
                className="line-clamp-2 text-left text-sm font-semibold text-zinc-100 hover:text-fuchsia-300 transition cursor-pointer"
              >
                {game?.title ?? "未知作品"}
              </button>
              <div className="mt-1 text-[11px] text-zinc-500">
                {track.entryCount} 条回忆
                {track.imageCount > 0 ? ` · ${track.imageCount} 图` : ""}
              </div>
              {game && game.playTimeSeconds > 0 && (
                <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-zinc-400">
                  <Clock className="h-3 w-3 text-fuchsia-400" />
                  {formatPlayTime(game.playTimeSeconds)}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {track.routeCount >= 2 && (
                <button
                  type="button"
                  onClick={() => onOpenGameRoutes(track.gameId)}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/12 px-2 py-1 text-[11px] font-medium text-sky-300 hover:bg-sky-500/20 transition cursor-pointer"
                  title="展开该作多条路线平行泳道"
                >
                  <GitBranch className="h-3 w-3" />
                  路线轨 ({track.routeCount})
                </button>
              )}
              <button
                type="button"
                onClick={onToggleCollapse}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
              >
                {collapsed ? (
                  <>
                    <ChevronRight className="h-3 w-3" />
                    展开
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3 w-3" />
                    收起
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* 右侧横向发光胶片轨 */}
        {collapsed ? (
          <div className="flex flex-1 items-center justify-between rounded-xl border border-dashed border-zinc-800/80 px-4 py-3 text-xs text-zinc-500">
            <span>
              已折叠 {track.entryCount} 条记忆（最近记录：
              {formatDateTime(track.latestAt)}）
            </span>
            <button
              type="button"
              onClick={onToggleCollapse}
              className="text-fuchsia-400 hover:text-fuchsia-300 cursor-pointer"
            >
              点击展开
            </button>
          </div>
        ) : (
          <div className="group/rail relative flex-1 min-w-0">
            {canScrollLeft && (
              <button
                type="button"
                onClick={() => scrollRailBy(-1)}
                className="absolute top-1/2 left-1.5 z-20 -translate-y-1/2 rounded-full border border-zinc-700/80 bg-zinc-950/85 p-2 text-zinc-200 shadow-lg backdrop-blur-md transition hover:border-fuchsia-500/50 hover:text-fuchsia-300 cursor-pointer"
                title="向左滚动"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
            {canScrollRight && (
              <button
                type="button"
                onClick={() => scrollRailBy(1)}
                className="absolute top-1/2 right-1.5 z-20 -translate-y-1/2 rounded-full border border-zinc-700/80 bg-zinc-950/85 p-2 text-zinc-200 shadow-lg backdrop-blur-md transition hover:border-fuchsia-500/50 hover:text-fuchsia-300 cursor-pointer"
                title="向右滚动"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
            <div
              ref={railRef}
              onMouseDown={handleRailMouseDown}
              onDragStart={(e) => e.preventDefault()}
              onScroll={updateScrollArrows}
              className={`overflow-x-auto pb-2 select-none ${
                dragging
                  ? "cursor-grabbing"
                  : canScrollLeft || canScrollRight
                    ? "cursor-grab"
                    : ""
              }`}
            >
              <div className="relative inline-flex min-w-full items-stretch gap-3.5 pt-6 pr-2">
              {/* 顶部横向发光轨道 */}
              <div
                className="pointer-events-none absolute top-3 left-3 right-3 h-1 rounded-full opacity-75"
                style={{ background: track.gradientCss }}
              />

              {track.entries.map((entry) => {
                const hasRoute = entry.route.trim().length > 0;
                const routePreset = hasRoute
                  ? resolveRouteColorPreset(
                      routeColors,
                      entry.gameId,
                      entry.route
                    )
                  : null;
                const isMilestone = entry.entryType === "milestone";
                const revealed = revealedIds.has(entry.id);
                const isEntrySpoilerBlurred = Boolean(
                  entry.spoiler && !revealed
                );
                const isNsfwBlurred = Boolean(
                  nsfwBlur && game?.nsfw && !revealed
                );
                const anyMasked = isEntrySpoilerBlurred || isNsfwBlurred;
                const leadImage = entry.images[0];

                return (
                  <div
                    key={entry.id}
                    style={{ width: `${cardWidth}px` }}
                    className="relative flex shrink-0 flex-col"
                  >
                    {/* 轨道节点 + 日期/路线标记 */}
                    <div className="mb-2.5 flex items-center gap-2 pl-1">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full ring-4 ring-zinc-900"
                        style={{
                          backgroundColor: isMilestone
                            ? "#34d399"
                            : routePreset
                              ? routePreset.dotColor
                              : "var(--color-fuchsia-400)",
                        }}
                      />
                      <span className="truncate text-[11px] text-zinc-400">
                        {formatShortDate(entry.createdAt)}
                      </span>
                      {routePreset && (
                        <span
                          className={`truncate rounded-full border px-1.5 py-0.2 text-[10px] font-medium ${routePreset.badgeClass}`}
                        >
                          {entry.route}
                        </span>
                      )}
                    </div>

                    {/* 轨道卡片主体 */}
                    <article
                      onClick={() => {
                        if (dragStateRef.current.moved) return;
                        const shouldReveal =
                          isEntrySpoilerBlurred ||
                          Boolean(leadImage && isNsfwBlurred);
                        if (shouldReveal) onToggleReveal(entry.id);
                        else onOpenEntry(entry, 0);
                      }}
                      className={`group relative flex flex-1 flex-col overflow-hidden rounded-xl border transition duration-200 hover:-translate-y-0.5 cursor-pointer ${
                        isMilestone
                          ? "border-emerald-500/40 bg-emerald-500/10"
                          : "border-zinc-800/90 bg-zinc-950/75 hover:border-fuchsia-500/45"
                      }`}
                    >
                      {leadImage ? (
                        <div className="relative aspect-[16/10] w-full overflow-hidden bg-zinc-900">
                          <JournalThumbImage
                            image={leadImage}
                            blurred={
                              anyMasked || (leadImage.spoiler && !revealed)
                            }
                            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                          />
                          {entry.images.length > 1 && (
                            <span className="absolute right-2 bottom-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                              {entry.images.length} 图
                            </span>
                          )}
                          {anyMasked && (
                            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                              <span className="inline-flex items-center gap-1 rounded-full bg-black/70 px-2.5 py-0.5 text-[10px] text-white">
                                <EyeOff className="h-3 w-3 text-amber-300" />
                                点击查看
                              </span>
                            </div>
                          )}
                        </div>
                      ) : null}

                      {/* 右上角悬停操作 */}
                      <div
                        className="absolute top-1.5 right-1.5 flex items-center gap-1 opacity-0 transition group-hover:opacity-100"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => onEditEntry(entry)}
                          className="rounded-md bg-zinc-900/90 p-1 text-zinc-300 hover:text-fuchsia-300 transition cursor-pointer"
                          title="编辑"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteEntry(entry)}
                          className="rounded-md bg-zinc-900/90 p-1 text-zinc-300 hover:text-rose-400 transition cursor-pointer"
                          title="删除"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>

                      <div className="flex flex-1 flex-col justify-between gap-1.5 p-3">
                        <div className="space-y-1">
                          {isMilestone && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                              <Award className="h-3 w-3" />
                              里程碑
                            </span>
                          )}
                          {entry.title && (
                            <h4 className="line-clamp-1 text-xs font-semibold text-zinc-100">
                              {entry.title}
                            </h4>
                          )}
                          {entry.content ? (
                            <p
                              className={`text-xs leading-relaxed text-zinc-400 ${
                                leadImage ? "line-clamp-2" : "line-clamp-5"
                              } ${
                                isEntrySpoilerBlurred
                                  ? "blur-sm select-none"
                                  : ""
                              }`}
                            >
                              {entry.content}
                            </p>
                          ) : !leadImage && !entry.title ? (
                            <p className="text-xs text-zinc-500">（空白记录）</p>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  </div>
                );
              })}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
});

/**
 * 视图 2：作品胶片轨视图（按作品横向展开，不依赖分线；有路线可直接点开平行路线轨）
 */
function GameTracksView({
  entries,
  totalFilteredCount,
  gameMap,
  trackCardWidth,
  onChangeTrackCardWidth,
  canShowRoutes,
  showRoutes,
  onToggleShowRoutes,
  nsfwBlur,
  revealedIds,
  onToggleReveal,
  onOpenEntry,
  onEditEntry,
  onDeleteEntry,
  onSelectGame,
  onOpenGameRoutes,
}: {
  entries: JournalEntry[];
  totalFilteredCount: number;
  gameMap: Map<string, Game>;
  trackCardWidth: number;
  onChangeTrackCardWidth: (next: number) => void;
  canShowRoutes: boolean;
  showRoutes: boolean;
  onToggleShowRoutes: () => void;
  nsfwBlur: boolean;
  revealedIds: Set<string>;
  onToggleReveal: (id: string) => void;
  onOpenEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onEditEntry: (entry: JournalEntry) => void;
  onDeleteEntry: (entry: JournalEntry) => void;
  onSelectGame: (gameId: string) => void;
  onOpenGameRoutes: (gameId: string) => void;
}) {
  const routeColors = useRouteColors();
  const [collapsedGames, setCollapsedGames] = useState<Set<string>>(new Set());
  const deferredWidth = useDeferredValue(trackCardWidth);

  const tracks = useMemo(
    () => groupJournalByGameTrack(entries, gameMap, routeColors),
    [entries, gameMap, routeColors]
  );

  const toggleCollapse = useCallback((gameId: string) => {
    setCollapsedGames((prev) => {
      const next = new Set(prev);
      if (next.has(gameId)) next.delete(gameId);
      else next.add(gameId);
      return next;
    });
  }, []);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-0.5">
        <span className="text-xs text-zinc-500">
          作品胶片轨 · {tracks.length} 部作品 · 显示 {entries.length} /{" "}
          {totalFilteredCount} 条记忆（左键按住拖拽或点两侧箭头可横滑）
        </span>
        <div className="flex flex-wrap items-center gap-2.5">
          {canShowRoutes && (
            <button
              type="button"
              onClick={onToggleShowRoutes}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                showRoutes
                  ? "border-sky-500/45 bg-sky-500/20 text-sky-200"
                  : "border-zinc-800 bg-zinc-900/85 text-zinc-300 hover:border-sky-500/35 hover:text-sky-200"
              }`}
            >
              <GitBranch className="h-3.5 w-3.5 text-sky-400" />
              平行路线轨
            </button>
          )}
          <ScaleSliderControl
            value={trackCardWidth}
            min={TRACK_MIN}
            max={TRACK_MAX}
            step={16}
            defaultValue={TRACK_DEFAULT}
            label={`${trackCardWidth}px`}
            onChange={onChangeTrackCardWidth}
          />
        </div>
      </div>

      <div className="space-y-4">
        {tracks.map((track) => (
          <GameTrackRow
            key={track.gameId}
            track={track}
            cardWidth={deferredWidth}
            collapsed={collapsedGames.has(track.gameId)}
            onToggleCollapse={() => toggleCollapse(track.gameId)}
            nsfwBlur={nsfwBlur}
            revealedIds={revealedIds}
            routeColors={routeColors}
            onToggleReveal={onToggleReveal}
            onOpenEntry={onOpenEntry}
            onEditEntry={onEditEntry}
            onDeleteEntry={onDeleteEntry}
            onSelectGame={onSelectGame}
            onOpenGameRoutes={onOpenGameRoutes}
          />
        ))}
      </div>
    </div>
  );
}

export function JournalView({
  entries,
  games,
  nsfwBlur,
  initialGameFilter,
  onClearInitialGameFilter,
  pendingScreenshotsCount = 0,
  onOpenPendingScreenshots,
  onCreateEntry,
  onOpenEntry,
  onEditEntry,
  onDeleteEntry,
  onSelectGame,
}: JournalViewProps) {
  const [viewMode, setViewMode] = useState<JournalViewMode>(loadViewMode);
  const [galleryScale, setGalleryScale] = useState<number>(() =>
    loadNumberPref(
      GALLERY_SCALE_KEY,
      GALLERY_MIN,
      GALLERY_MAX,
      GALLERY_DEFAULT
    )
  );
  const [trackCardWidth, setTrackCardWidth] = useState<number>(() =>
    loadNumberPref(
      TRACK_CARD_WIDTH_KEY,
      TRACK_MIN,
      TRACK_MAX,
      TRACK_DEFAULT
    )
  );
  const [zoomToast, setZoomToast] = useState<string | null>(null);
  const zoomTimerRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [loadMoreEl, setLoadMoreEl] = useState<HTMLDivElement | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [gameFilter, setGameFilter] = useState<string>(
    initialGameFilter || "all"
  );
  const [typeFilter, setTypeFilter] = useState<"all" | JournalEntryType>("all");
  const [onlyWithImages, setOnlyWithImages] = useState(false);
  const [showRouteSwimlanes, setShowRouteSwimlanes] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_BATCH_SIZE);
  const [revealedIds, setRevealedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (initialGameFilter) {
      setGameFilter(initialGameFilter);
    }
  }, [initialGameFilter]);

  useEffect(() => {
    setVisibleCount(PAGE_BATCH_SIZE);
    if (gameFilter === "all") {
      setShowRouteSwimlanes(false);
    }
  }, [gameFilter, typeFilter, onlyWithImages, searchQuery, viewMode]);

  function showZoomHint(label: string) {
    setZoomToast(label);
    if (zoomTimerRef.current) window.clearTimeout(zoomTimerRef.current);
    zoomTimerRef.current = window.setTimeout(() => setZoomToast(null), 1100);
  }

  function handleChangeGalleryScale(next: number) {
    const clamped = Math.min(GALLERY_MAX, Math.max(GALLERY_MIN, next));
    setGalleryScale(clamped);
    try {
      localStorage.setItem(GALLERY_SCALE_KEY, String(clamped));
    } catch {
      // ignore
    }
  }

  function handleChangeTrackCardWidth(next: number) {
    const clamped = Math.min(TRACK_MAX, Math.max(TRACK_MIN, next));
    setTrackCardWidth(clamped);
    try {
      localStorage.setItem(TRACK_CARD_WIDTH_KEY, String(clamped));
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (viewMode === "gallery") {
        const delta = e.deltaY < 0 ? 5 : -5;
        setGalleryScale((prev) => {
          const next = Math.min(
            GALLERY_MAX,
            Math.max(GALLERY_MIN, prev + delta)
          );
          try {
            localStorage.setItem(GALLERY_SCALE_KEY, String(next));
          } catch {
            // ignore
          }
          showZoomHint(`手账画廊尺寸：${next}%`);
          return next;
        });
      } else {
        const delta = e.deltaY < 0 ? 16 : -16;
        setTrackCardWidth((prev) => {
          const next = Math.min(TRACK_MAX, Math.max(TRACK_MIN, prev + delta));
          try {
            localStorage.setItem(TRACK_CARD_WIDTH_KEY, String(next));
          } catch {
            // ignore
          }
          showZoomHint(`胶片卡片宽度：${next}px`);
          return next;
        });
      }
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", handleWheel);
      if (zoomTimerRef.current) window.clearTimeout(zoomTimerRef.current);
    };
  }, [viewMode]);

  function handleChangeViewMode(mode: JournalViewMode) {
    setViewMode(mode);
    setShowRouteSwimlanes(false);
    try {
      localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // ignore
    }
  }

  const handleToggleReveal = useCallback((entryId: string) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
  }, []);

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const gameMap = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);

  const stats = useMemo(() => {
    const totalImages = entries.reduce((sum, e) => sum + e.images.length, 0);
    const milestones = entries.filter(
      (e) => e.entryType === "milestone"
    ).length;
    return {
      totalEntries: entries.length,
      totalImages,
      milestones,
    };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return entries.filter((e) => {
      if (gameFilter !== "all" && e.gameId !== gameFilter) return false;
      if (typeFilter !== "all" && e.entryType !== typeFilter) return false;
      if (onlyWithImages && e.images.length === 0) return false;
      if (!q) return true;
      const game = gameMap.get(e.gameId);
      return (
        e.route.toLowerCase().includes(q) ||
        e.title.toLowerCase().includes(q) ||
        e.content.toLowerCase().includes(q) ||
        e.tags.some((t) => t.toLowerCase().includes(q)) ||
        Boolean(game?.title.toLowerCase().includes(q))
      );
    });
  }, [entries, gameFilter, typeFilter, onlyWithImages, deferredSearchQuery, gameMap]);

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount]
  );

  const hasMore = visibleCount < filteredEntries.length;

  useEffect(() => {
    if (!hasMore || !loadMoreEl) return;
    const root = scrollContainerRef.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (obs) => {
        if (obs[0]?.isIntersecting) {
          setVisibleCount((prev) =>
            Math.min(filteredEntries.length, prev + PAGE_BATCH_SIZE)
          );
        }
      },
      { root, rootMargin: "280px" }
    );
    io.observe(loadMoreEl);
    return () => io.disconnect();
  }, [hasMore, filteredEntries.length, loadMoreEl]);

  const canShowRoutes = useMemo(() => {
    if (gameFilter === "all") return false;
    const routes = new Set<string>();
    for (const e of filteredEntries) {
      if (e.route.trim()) routes.add(e.route.trim());
    }
    return routes.size >= 1;
  }, [gameFilter, filteredEntries]);

  const handleOpenGameRoutes = useCallback((gid: string) => {
    setGameFilter(gid);
    setShowRouteSwimlanes(true);
  }, []);

  const hasFilters =
    gameFilter !== "all" ||
    typeFilter !== "all" ||
    onlyWithImages ||
    searchQuery.trim().length > 0;

  function resetFilters() {
    setGameFilter("all");
    setTypeFilter("all");
    setOnlyWithImages(false);
    setSearchQuery("");
    setShowRouteSwimlanes(false);
    onClearInitialGameFilter?.();
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* 顶部栏（z-30 确保下拉菜单浮于下方卡片之上） */}
      <header className="relative z-30 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 bg-zinc-950/80 px-6 py-4 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-semibold text-zinc-100">
              <Sparkles className="h-5 w-5 text-fuchsia-400" />
              游玩履历
            </h1>
            <p className="text-xs text-zinc-500">
              {stats.totalEntries} 条记忆 · {stats.totalImages} 张截图
              {stats.milestones > 0 ? ` · ${stats.milestones} 个里程碑` : ""}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 搜索 */}
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜标题、感想、路线、标签..."
              className="w-44 rounded-xl border border-zinc-800 bg-zinc-900/80 py-1.5 pr-7 pl-8 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-fuchsia-500/50 sm:w-52"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* 作品筛选 */}
          <div className="w-44">
            <GameSearchSelect
              games={games}
              value={gameFilter}
              onChange={(val) => {
                setGameFilter(val || "all");
                if (!val || val === "all") onClearInitialGameFilter?.();
              }}
              allowAll
              allLabel="全部作品"
              placeholder="筛选作品..."
            />
          </div>

          {/* 类型筛选 */}
          <CustomSelect
            value={typeFilter}
            onChange={(val) => setTypeFilter(val as "all" | JournalEntryType)}
            options={[
              { value: "all", label: "全部类型" },
              { value: "note", label: "图文日记" },
              { value: "review", label: "长篇感想" },
              { value: "milestone", label: "里程碑" },
            ]}
            className="w-28"
          />

          {/* 仅看有图 */}
          <button
            type="button"
            onClick={() => setOnlyWithImages((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs transition cursor-pointer ${
              onlyWithImages
                ? "border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-300"
                : "border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:text-zinc-200"
            }`}
            title="仅显示包含截图的履历"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            有图
          </button>

          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-xl border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
            >
              重置
            </button>
          )}

          {/* 双视图切换器：手账画廊 / 作品胶片轨 */}
          <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900/80 p-0.5">
            <RippleButton
              onClick={() => handleChangeViewMode("gallery")}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-all duration-200 cursor-pointer ${
                viewMode === "gallery"
                  ? "border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-300 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                  : "border-transparent text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
              }`}
              title="CG 手账瀑布流画廊"
            >
              <LayoutGrid className="relative z-10 h-3.5 w-3.5" />
              <span className="relative z-10">手账画廊</span>
            </RippleButton>
            <RippleButton
              onClick={() => handleChangeViewMode("tracks")}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-all duration-200 cursor-pointer ${
                viewMode === "tracks"
                  ? "border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-300 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                  : "border-transparent text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
              }`}
              title="按作品横向展开的回忆胶片轨"
            >
              <Film className="relative z-10 h-3.5 w-3.5" />
              <span className="relative z-10">作品胶片轨</span>
            </RippleButton>
          </div>

          {pendingScreenshotsCount > 0 && onOpenPendingScreenshots && (
            <button
              type="button"
              onClick={() =>
                onOpenPendingScreenshots(
                  gameFilter !== "all" ? gameFilter : undefined
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-500/35 bg-fuchsia-500/12 px-3.5 py-2 text-xs font-medium text-fuchsia-200 hover:bg-fuchsia-500/20 transition cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" />
              待整理截图
              <span className="rounded-full bg-fuchsia-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-fuchsia-100">
                {pendingScreenshotsCount}
              </span>
            </button>
          )}

          <button
            type="button"
            disabled={games.length === 0}
            onClick={() =>
              onCreateEntry(gameFilter !== "all" ? gameFilter : undefined)
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition disabled:opacity-45 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            记一笔
          </button>
        </div>
      </header>

      {/* 内容区 */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto px-6 py-5"
      >
        {entries.length === 0 ? (
          <div className="mx-auto mt-14 flex max-w-md flex-col items-center rounded-3xl border border-zinc-800/80 bg-zinc-900/50 p-8 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-400">
              <Camera className="h-7 w-7" />
            </div>
            <h3 className="text-base font-semibold text-zinc-100">
              还没有游玩履历
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-zinc-400">
              在这里用 CG 手账画廊与作品胶片轨留住推图时的名场面、台词与破防瞬间。每次把作品标记为「已通关」，也会自动为你生成一条通关纪念里程碑。
            </p>
            <button
              type="button"
              disabled={games.length === 0}
              onClick={() => onCreateEntry()}
              className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2.5 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 transition disabled:opacity-45 cursor-pointer"
            >
              <BookOpenText className="h-4 w-4" />
              {games.length === 0 ? "请先添加游戏后再记录" : "写下第一条履历"}
            </button>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="mx-auto mt-14 flex max-w-md flex-col items-center rounded-3xl border border-zinc-800/80 bg-zinc-900/50 p-8 text-center">
            <p className="text-sm font-medium text-zinc-200">
              没有符合当前筛选条件的履历记录
            </p>
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs text-zinc-200 hover:bg-zinc-800 transition cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                清空筛选
              </button>
            )}
          </div>
        ) : (
          <AnimatePresence mode="wait">
            {showRouteSwimlanes && canShowRoutes ? (
              <motion.div
                key="routes"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
                className="w-full pb-8"
              >
                <div className="mb-4 flex items-center justify-between gap-3 px-1">
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <GitBranch className="h-4 w-4 text-sky-400" />
                    <span className="font-semibold text-zinc-100">
                      {gameMap.get(gameFilter)?.title}
                    </span>
                    <span>· 多路线平行轨迹</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRouteSwimlanes(false)}
                    className="rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
                  >
                    返回{viewMode === "gallery" ? "手账画廊" : "作品胶片轨"}
                  </button>
                </div>
                <RouteSwimlanesView
                  entries={filteredEntries}
                  game={gameMap.get(gameFilter)}
                  nsfwBlur={nsfwBlur}
                  onOpenEntry={onOpenEntry}
                  onEditEntry={onEditEntry}
                  onDeleteEntry={onDeleteEntry}
                />
              </motion.div>
            ) : (
              <motion.div
                key={viewMode}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: EASE_OUT }}
              >
                {viewMode === "gallery" ? (
                  <HandcraftGalleryView
                    entries={visibleEntries}
                    totalFilteredCount={filteredEntries.length}
                    gameMap={gameMap}
                    nsfwBlur={nsfwBlur}
                    galleryScale={galleryScale}
                    onChangeGalleryScale={handleChangeGalleryScale}
                    canShowRoutes={canShowRoutes}
                    showRoutes={showRouteSwimlanes}
                    onToggleShowRoutes={() => setShowRouteSwimlanes((v) => !v)}
                    revealedIds={revealedIds}
                    onToggleReveal={handleToggleReveal}
                    onOpenEntry={onOpenEntry}
                    onEditEntry={onEditEntry}
                    onDeleteEntry={onDeleteEntry}
                    onSelectGame={onSelectGame}
                  />
                ) : (
                  <GameTracksView
                    entries={visibleEntries}
                    totalFilteredCount={filteredEntries.length}
                    gameMap={gameMap}
                    trackCardWidth={trackCardWidth}
                    onChangeTrackCardWidth={handleChangeTrackCardWidth}
                    canShowRoutes={canShowRoutes}
                    showRoutes={showRouteSwimlanes}
                    onToggleShowRoutes={() => setShowRouteSwimlanes((v) => !v)}
                    nsfwBlur={nsfwBlur}
                    revealedIds={revealedIds}
                    onToggleReveal={handleToggleReveal}
                    onOpenEntry={onOpenEntry}
                    onEditEntry={onEditEntry}
                    onDeleteEntry={onDeleteEntry}
                    onSelectGame={onSelectGame}
                    onOpenGameRoutes={handleOpenGameRoutes}
                  />
                )}

                {/* 分批增量加载哨兵与手动按钮 */}
                {hasMore && (
                  <div ref={setLoadMoreEl} className="flex justify-center py-6">
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleCount((prev) =>
                          Math.min(
                            filteredEntries.length,
                            prev + PAGE_BATCH_SIZE
                          )
                        )
                      }
                      className="rounded-xl border border-zinc-800 bg-zinc-900/80 px-5 py-2 text-xs text-zinc-300 hover:border-fuchsia-500/40 hover:text-fuchsia-200 transition cursor-pointer"
                    >
                      加载更多履历（剩余 {filteredEntries.length - visibleCount}{" "}
                      条）
                    </button>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        )}
      </div>

      {/* Ctrl+滚轮缩放提示气泡 */}
      <AnimatePresence>
        {zoomToast && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            className="pointer-events-none fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-full border border-fuchsia-500/35 bg-zinc-900/95 px-4 py-1.5 text-xs font-medium text-fuchsia-200 shadow-xl backdrop-blur-xl"
          >
            {zoomToast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
