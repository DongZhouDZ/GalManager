import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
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
  Clock,
  Eye,
  EyeOff,
  Filter,
  Gamepad2,
  GitBranch,
  Image as ImageIcon,
  Layers,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Waves,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { formatDateTime, formatPlayTime, resolveImageSrc } from "../api";
import { ensureJournalThumbnail, getCachedThumbPath } from "../journalThumb";
import { EASE_OUT } from "../motion";
import { resolveRouteColorPreset, useRouteColors } from "../routeColors";
import {
  JOURNAL_TYPE_META,
  type Game,
  type JournalEntry,
  type JournalEntryType,
  type JournalViewMode,
  type JournalWaveGroupBy,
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
const GROUP_BY_KEY = "galmanager.journalWaveGroupBy";
const RIBBON_SCALE_KEY = "galmanager.journalRibbonScale";
const WAVE_SIZE_KEY = "galmanager.journalWaveCardSize";

const RIBBON_MIN = 70;
const RIBBON_MAX = 130;
const RIBBON_DEFAULT = 100;

const WAVE_MIN = 180;
const WAVE_MAX = 420;
const WAVE_DEFAULT = 260;

const PAGE_BATCH_SIZE = 30;

function loadViewMode(): JournalViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === "wave" ? "wave" : "ribbon";
  } catch {
    return "ribbon";
  }
}

function loadWaveGroupBy(): JournalWaveGroupBy {
  try {
    return localStorage.getItem(GROUP_BY_KEY) === "game" ? "game" : "month";
  } catch {
    return "month";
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

function formatMonthKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "未知时间";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(monthKey: string): string {
  const m = monthKey.match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthKey;
  return `${m[1]} 年 ${Number(m[2])} 月`;
}

/**
 * 识别横图 / 方图 / 竖图并展示完整画幅（绝不裁切边缘），
 * 优先渲染本地轻量缩略图，若尚未缓存则后台静默生成，加载完毕后触发曲线重测。
 */
function AdaptiveJournalImage({
  originalPath,
  thumbPath,
  alt,
  masked,
  maxPortraitHeight = 440,
  onImageLoaded,
}: {
  originalPath: string;
  thumbPath?: string;
  alt: string;
  masked: boolean;
  maxPortraitHeight?: number;
  onImageLoaded?: () => void;
}) {
  const [orientation, setOrientation] = useState<
    "landscape" | "portrait" | "square"
  >("landscape");
  const [loaded, setLoaded] = useState(false);

  const effectivePath =
    thumbPath || getCachedThumbPath(originalPath) || originalPath;
  const src = resolveImageSrc(effectivePath);

  useEffect(() => {
    if (!thumbPath && !getCachedThumbPath(originalPath) && originalPath) {
      const timer = window.setTimeout(() => {
        void ensureJournalThumbnail(originalPath);
      }, 250);
      return () => window.clearTimeout(timer);
    }
  }, [originalPath, thumbPath]);

  return (
    <div
      className={`relative flex w-full items-center justify-center overflow-hidden bg-zinc-950/75 ${
        orientation === "portrait" ? "px-1 py-1" : ""
      }`}
    >
      <img
        src={src}
        alt={alt}
        loading="lazy"
        onLoad={(e) => {
          const { naturalWidth, naturalHeight } = e.currentTarget;
          if (naturalWidth > 0 && naturalHeight > 0) {
            if (naturalHeight > naturalWidth * 1.08) {
              setOrientation("portrait");
            } else if (naturalWidth > naturalHeight * 1.08) {
              setOrientation("landscape");
            } else {
              setOrientation("square");
            }
          }
          setLoaded(true);
          onImageLoaded?.();
        }}
        style={
          orientation === "portrait"
            ? { maxHeight: `${maxPortraitHeight}px` }
            : undefined
        }
        className={`block transition duration-300 ${
          orientation === "portrait"
            ? "h-auto w-auto max-w-full rounded-lg object-contain"
            : "h-auto w-full object-contain"
        } ${loaded ? "opacity-100" : "opacity-0"} ${
          masked ? "blur-xl scale-105" : "group-hover:scale-[1.015]"
        }`}
      />
    </div>
  );
}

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
      className="inline-flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/85 px-2.5 py-1 text-xs text-zinc-400"
      title="拖动滑条或按住 Ctrl + 滚轮缩放，点击数字恢复默认"
    >
      <button
        type="button"
        onClick={() => onChange(Math.max(min, value - step))}
        className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition cursor-pointer"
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
        className="h-1.5 w-24 accent-fuchsia-500 cursor-pointer"
      />
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + step))}
        className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition cursor-pointer"
        title="放大"
      >
        <ZoomIn className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onChange(defaultValue)}
        className="min-w-[42px] text-right font-mono text-[11px] text-zinc-300 hover:text-fuchsia-300 transition cursor-pointer"
        title="点击恢复默认大小"
      >
        {label}
      </button>
    </div>
  );
}

function RibbonTimeline({
  entries,
  totalFilteredCount,
  gameMap,
  nsfwBlur,
  ribbonScale,
  onChangeRibbonScale,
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
  ribbonScale: number;
  onChangeRibbonScale: (next: number) => void;
  canShowRoutes: boolean;
  showRoutes: boolean;
  onToggleShowRoutes: () => void;
  revealedIds: Set<string>;
  onToggleReveal: (entryId: string) => void;
  onOpenEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onEditEntry: (entry: JournalEntry) => void;
  onDeleteEntry: (entry: JournalEntry) => void;
  onSelectGame: (gameId: string) => void;
}) {
  const gradId = useId().replace(/:/g, "");
  const routeColors = useRouteColors();
  const containerRef = useRef<HTMLDivElement>(null);
  const dotRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [svgSize, setSvgSize] = useState({ width: 0, height: 0 });
  const [curvePath, setCurvePath] = useState("");
  const [nodePoints, setNodePoints] = useState<
    { id: string; x: number; y: number; kind: "month" | "entry" }[]
  >([]);

  const items = useMemo(() => {
    const out: (
      | { kind: "month"; key: string; label: string }
      | { kind: "entry"; key: string; entry: JournalEntry; side: "left" | "right" }
    )[] = [];
    let lastMonth = "";
    let entryIndex = 0;
    for (const entry of entries) {
      const mKey = formatMonthKey(entry.createdAt);
      if (mKey !== lastMonth) {
        out.push({
          kind: "month",
          key: `month-${mKey}`,
          label: formatMonthLabel(mKey),
        });
        lastMonth = mKey;
      }
      out.push({
        kind: "entry",
        key: `entry-${entry.id}`,
        entry,
        side: entryIndex % 2 === 0 ? "left" : "right",
      });
      entryIndex += 1;
    }
    return out;
  }, [entries]);

  const measureCurve = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const pts: { id: string; x: number; y: number; kind: "month" | "entry" }[] =
      [];
    for (const item of items) {
      const el = dotRefs.current.get(item.key);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      pts.push({
        id: item.key,
        x: r.left - rect.left + r.width / 2,
        y: r.top - rect.top + r.height / 2,
        kind: item.kind,
      });
    }

    if (pts.length === 0) {
      setCurvePath("");
      setNodePoints([]);
      return;
    }

    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i += 1) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const dy = cur.y - prev.y;
      const c1y = prev.y + dy * 0.48;
      const c2y = cur.y - dy * 0.48;
      d += ` C ${prev.x.toFixed(1)} ${c1y.toFixed(1)}, ${cur.x.toFixed(
        1
      )} ${c2y.toFixed(1)}, ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`;
    }

    setSvgSize({ width: rect.width, height: rect.height });
    setCurvePath(d);
    setNodePoints(pts);
  }, [items]);

  const measureRafRef = useRef<number | null>(null);
  const scheduleMeasure = useCallback(() => {
    if (measureRafRef.current !== null) return;
    measureRafRef.current = window.requestAnimationFrame(() => {
      measureRafRef.current = null;
      measureCurve();
    });
  }, [measureCurve]);

  useLayoutEffect(() => {
    scheduleMeasure();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") {
      return () => {
        if (measureRafRef.current !== null) {
          window.cancelAnimationFrame(measureRafRef.current);
          measureRafRef.current = null;
        }
      };
    }
    const ro = new ResizeObserver(() => {
      scheduleMeasure();
    });
    ro.observe(container);
    return () => {
      if (measureRafRef.current !== null) {
        window.cancelAnimationFrame(measureRafRef.current);
        measureRafRef.current = null;
      }
      ro.disconnect();
    };
  }, [scheduleMeasure, ribbonScale]);

  const deferredScale = useDeferredValue(ribbonScale);
  const maxWidthPx = Math.round(980 * (deferredScale / 100));
  const maxPortraitHeight = Math.round(440 * (deferredScale / 100));

  return (
    <div
      className="mx-auto w-full pb-4"
      style={{ maxWidth: `${Math.max(maxWidthPx, 680)}px` }}
    >
      {/* 内容区顶部子栏（时光画廊专属缩放滑条 + 单作平行路线轨入口） */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 px-1">
        <span className="text-xs text-zinc-500">
          时光画廊 · 显示 {entries.length} / {totalFilteredCount} 条记忆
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
            value={ribbonScale}
            min={RIBBON_MIN}
            max={RIBBON_MAX}
            step={5}
            defaultValue={RIBBON_DEFAULT}
            label={`${ribbonScale}%`}
            onChange={onChangeRibbonScale}
          />
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative mx-auto py-4 transition-[max-width] duration-150"
        style={{ maxWidth: `${maxWidthPx}px` }}
      >
        {curvePath && svgSize.width > 0 && (
          <svg
            width={svgSize.width}
            height={svgSize.height}
            className="pointer-events-none absolute inset-0 z-0 overflow-visible"
          >
            <defs>
              <linearGradient
                id={`ribbon-grad-${gradId}`}
                x1="0%"
                y1="0%"
                x2="0%"
                y2="100%"
              >
                <stop
                  offset="0%"
                  style={{
                    stopColor: "var(--color-fuchsia-400)",
                    stopOpacity: 0.95,
                  }}
                />
                <stop
                  offset="50%"
                  style={{
                    stopColor: "var(--color-indigo-500)",
                    stopOpacity: 0.95,
                  }}
                />
                <stop
                  offset="100%"
                  style={{
                    stopColor: "var(--color-fuchsia-500)",
                    stopOpacity: 0.9,
                  }}
                />
              </linearGradient>
            </defs>

            <path
              d={curvePath}
              fill="none"
              stroke={`url(#ribbon-grad-${gradId})`}
              strokeWidth={9}
              strokeLinecap="round"
              opacity={0.14}
            />
            <path
              d={curvePath}
              fill="none"
              stroke={`url(#ribbon-grad-${gradId})`}
              strokeWidth={2.5}
              strokeLinecap="round"
              opacity={0.78}
            />

            {nodePoints.map((pt) =>
              pt.kind === "entry" ? (
                <g key={pt.id}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={7}
                    style={{ fill: "var(--color-fuchsia-500)" }}
                    opacity={0.18}
                  />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={4}
                    style={{
                      fill: "var(--color-fuchsia-400)",
                      stroke: "var(--color-zinc-950)",
                    }}
                    strokeWidth={2}
                  />
                </g>
              ) : null
            )}
          </svg>
        )}

        <div className="relative z-10 space-y-7">
          {items.map((item) => {
            if (item.kind === "month") {
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-start md:justify-center pl-4 md:pl-0"
                >
                  <div
                    ref={(el) => {
                      if (el) dotRefs.current.set(item.key, el);
                      else dotRefs.current.delete(item.key);
                    }}
                    className="inline-flex items-center gap-2 rounded-full border border-fuchsia-500/35 bg-zinc-900/95 px-4 py-1.5 text-xs font-semibold text-zinc-100 journal-pill-shadow backdrop-blur-md"
                  >
                    <Calendar className="h-3.5 w-3.5 text-fuchsia-400" />
                    <span>{item.label}</span>
                  </div>
                </div>
              );
            }

            const { entry, side } = item;
            const game = gameMap.get(entry.gameId);
            const typeMeta =
              JOURNAL_TYPE_META[entry.entryType] ?? JOURNAL_TYPE_META.note;
            const isMilestone = entry.entryType === "milestone";
            const firstImg = entry.images[0];
            const isRevealed = revealedIds.has(entry.id);
            const hasSpoiler =
              entry.spoiler ||
              Boolean(firstImg?.spoiler) ||
              Boolean(nsfwBlur && game?.nsfw);
            const shouldMask = hasSpoiler && !isRevealed;

            const cardEl = (
              <article
                onClick={() => onOpenEntry(entry, 0)}
                className={`group relative rounded-2xl border p-3.5 transition-all duration-200 hover:-translate-y-0.5 journal-card-shadow cursor-pointer ${
                  isMilestone
                    ? "border-emerald-500/35 bg-gradient-to-br from-emerald-500/10 via-zinc-900/90 to-zinc-900/90"
                    : "border-zinc-800/90 bg-zinc-900/80 hover:border-fuchsia-500/40"
                } backdrop-blur-md`}
              >
                <div className="mb-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {game ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectGame(game.id);
                          }}
                          className="truncate text-xs font-semibold text-fuchsia-300 hover:underline cursor-pointer"
                        >
                          {game.title}
                        </button>
                      ) : (
                        <span className="text-xs font-semibold text-zinc-400">
                          已移除的作品
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${typeMeta.badgeClass}`}
                      >
                        {isMilestone && <Award className="h-2.5 w-2.5" />}
                        {typeMeta.label}
                      </span>
                      {entry.route && (
                        <span
                          className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                            resolveRouteColorPreset(
                              routeColors,
                              entry.gameId,
                              entry.route
                            ).badgeClass
                          }`}
                        >
                          <GitBranch className="h-2.5 w-2.5" />
                          {entry.route}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                      <span>{formatDateTime(entry.createdAt)}</span>
                      {entry.sessionDurationSeconds > 0 && (
                        <span className="inline-flex items-center gap-1 text-indigo-400">
                          <Clock className="h-3 w-3" />
                          {formatPlayTime(entry.sessionDurationSeconds)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditEntry(entry);
                      }}
                      className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
                      title="编辑"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteEntry(entry);
                      }}
                      className="rounded-lg p-1.5 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                      title="删除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {firstImg && (
                  <div className="relative mb-3 pt-1">
                    {entry.images.length > 1 && (
                      <div className="pointer-events-none absolute inset-x-3 top-0 bottom-2 rounded-xl border border-zinc-700/60 bg-zinc-800/70 rotate-1.5" />
                    )}
                    <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                      <AdaptiveJournalImage
                        originalPath={firstImg.imagePath}
                        thumbPath={firstImg.thumbPath}
                        alt={entry.title || game?.title || "游玩截图"}
                        masked={shouldMask}
                        maxPortraitHeight={maxPortraitHeight}
                        onImageLoaded={scheduleMeasure}
                      />
                      {entry.images.length > 1 && (
                        <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                          <Layers className="h-3 w-3" />+{entry.images.length - 1} 图
                        </span>
                      )}
                      {shouldMask && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleReveal(entry.id);
                          }}
                          className="absolute inset-0 flex items-center justify-center bg-black/40 text-white transition hover:bg-black/30 cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-3 py-1 text-xs font-medium backdrop-blur-sm">
                            <Eye className="h-3.5 w-3.5 text-amber-300" />
                            {entry.spoiler || firstImg.spoiler
                              ? "含剧透 · 点击展开"
                              : "NSFW · 点击查看"}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {entry.title && (
                  <h4 className="mb-1 text-sm font-semibold text-zinc-100">
                    {entry.title}
                  </h4>
                )}

                {entry.spoiler && !isRevealed && !firstImg ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleReveal(entry.id);
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-500/25 bg-amber-500/10 py-3 text-xs text-amber-300 hover:bg-amber-500/20 transition cursor-pointer"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    剧透内容已折叠 · 点击展开
                  </button>
                ) : (
                  entry.content && (
                    <p
                      className={`whitespace-pre-line text-xs leading-relaxed text-zinc-300 line-clamp-4 ${
                        entry.spoiler && !isRevealed ? "blur-sm select-none" : ""
                      }`}
                    >
                      {entry.content}
                    </p>
                  )
                )}

                {entry.tags.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {entry.tags.slice(0, 5).map((t) => (
                      <span
                        key={t}
                        className="rounded-full border border-zinc-800 bg-zinc-950/70 px-2 py-0.5 text-[10px] text-zinc-400"
                      >
                        #{t}
                      </span>
                    ))}
                  </div>
                )}
              </article>
            );

            return (
              <div key={item.key} className="relative">
                <div className="flex items-start gap-4 md:hidden">
                  <div className="pt-6 pl-3">
                    <div className="h-3 w-3 rounded-full bg-fuchsia-400 ring-4 ring-fuchsia-500/20" />
                  </div>
                  <div className="min-w-0 flex-1">{cardEl}</div>
                </div>

                <div className="hidden md:grid md:grid-cols-[1fr_92px_1fr] md:items-center">
                  <div className={side === "left" ? "pr-2" : ""}>
                    {side === "left" ? cardEl : null}
                  </div>

                  <div className="relative flex h-full items-center justify-center">
                    <div
                      ref={(el) => {
                        if (el) dotRefs.current.set(item.key, el);
                        else dotRefs.current.delete(item.key);
                      }}
                      className={`h-3 w-3 rounded-full transition-transform ${
                        side === "left" ? "-translate-x-5" : "translate-x-5"
                      }`}
                    />
                  </div>

                  <div className={side === "right" ? "pl-2" : ""}>
                    {side === "right" ? cardEl : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * 单个画卷分组：
 * - 曲线严格走在每行卡片上方的专属轨道通道内，每张卡片顶部居中伸出小锚点挂在轨道上，绝不穿过图片/文字；
 * - 奇数行左→右、行尾右侧半圆弧 U 型弯向下折返，偶数行真正从右→左排布，往复形成标准 S 型；
 * - 哪怕只有 1 张卡片，顶部也有统一轨道与发光节点，上下视觉逻辑完全一致；
 * - 支持一键折叠/展开分组以优化长期堆积后的渲染性能。
 */
const WaveGroupSection = memo(function WaveGroupSection({
  group,
  groupBy,
  gameMap,
  waveCardSize,
  collapsed,
  onToggleCollapse,
  nsfwBlur,
  revealedIds,
  onToggleReveal,
  onOpenEntry,
  onEditEntry,
  onDeleteEntry,
  onSelectGame,
}: {
  group: { key: string; title: string; game?: Game; entries: JournalEntry[] };
  groupBy: JournalWaveGroupBy;
  gameMap: Map<string, Game>;
  waveCardSize: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  nsfwBlur: boolean;
  revealedIds: Set<string>;
  onToggleReveal: (entryId: string) => void;
  onOpenEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onEditEntry: (entry: JournalEntry) => void;
  onDeleteEntry: (entry: JournalEntry) => void;
  onSelectGame: (gameId: string) => void;
}) {
  const gradId = useId().replace(/:/g, "");
  const routeColors = useRouteColors();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const anchorRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [cols, setCols] = useState(4);
  const [svgSize, setSvgSize] = useState({ width: 0, height: 0 });
  const [trackPath, setTrackPath] = useState("");
  const [trackDots, setTrackDots] = useState<{ x: number; y: number }[]>([]);

  const totalImages = useMemo(
    () => group.entries.reduce((sum, e) => sum + e.images.length, 0),
    [group.entries]
  );

  // 根据容器可用宽度与用户设定的 waveCardSize 精确计算每行列数
  const computeCols = useCallback(() => {
    const el = wrapperRef.current;
    if (!el) return;
    // wrapper 左右各留 28px 外弧走廊
    const innerWidth = Math.max(220, el.clientWidth - 56);
    const gap = 16;
    const nextCols = Math.max(
      1,
      Math.floor((innerWidth + gap) / (waveCardSize + gap))
    );
    setCols((prev) => (prev === nextCols ? prev : nextCols));
  }, [waveCardSize]);

  // 将组内条目切成按 S 型排布的行
  const rows = useMemo(() => {
    const out: JournalEntry[][] = [];
    for (let i = 0; i < group.entries.length; i += cols) {
      out.push(group.entries.slice(i, i + cols));
    }
    return out;
  }, [group.entries, cols]);

  // 测量每行所有卡片顶部轨道锚点，生成零穿图的标准 S 型轨道曲线
  const measureSTrack = useCallback(() => {
    if (collapsed) return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const wRect = wrapper.getBoundingClientRect();
    if (wRect.width <= 0 || wRect.height <= 0) return;

    const rowPoints: { x: number; y: number }[][] = [];
    for (const rowEntries of rows) {
      const pts: { x: number; y: number }[] = [];
      for (const entry of rowEntries) {
        const el = anchorRefs.current.get(entry.id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        pts.push({
          x: r.left - wRect.left + r.width / 2,
          y: r.top - wRect.top + r.height / 2,
        });
      }
      if (pts.length > 0) rowPoints.push(pts);
    }

    if (rowPoints.length === 0) {
      setTrackPath("");
      setTrackDots([]);
      return;
    }

    const leftTrackX = 14;
    const rightTrackX = Math.max(leftTrackX + 60, wRect.width - 14);
    const allDots: { x: number; y: number }[] = [];
    let d = "";

    rowPoints.forEach((pts, rIdx) => {
      // pts 已经按逻辑顺序（第 0 行左→右，第 1 行右→左，第 2 行左→右）
      const isLTR = rIdx % 2 === 0;
      const y = pts.reduce((acc, p) => acc + p.y, 0) / pts.length;
      const firstPt = { x: pts[0].x, y };
      const lastPt = { x: pts[pts.length - 1].x, y };

      pts.forEach((p) => allDots.push({ x: p.x, y }));

      if (rIdx === 0) {
        // 第 1 行统一从左侧短引导线优雅切入，即使只有 1 张卡片也逻辑一致
        const leadX = Math.max(leftTrackX, firstPt.x - 42);
        d = `M ${leadX.toFixed(1)} ${y.toFixed(1)} L ${firstPt.x.toFixed(
          1
        )} ${y.toFixed(1)}`;
      }

      // 同行相邻节点之间用极其克制的柔和细波浪连接（完全在卡片上方轨道内）
      for (let i = 1; i < pts.length; i += 1) {
        const prev = { x: pts[i - 1].x, y };
        const cur = { x: pts[i].x, y };
        const dx = cur.x - prev.x;
        const amp = (i % 2 === 1 ? -1 : 1) * 4.5;
        d += ` C ${(prev.x + dx * 0.35).toFixed(1)} ${(y + amp).toFixed(
          1
        )}, ${(cur.x - dx * 0.35).toFixed(1)} ${(y - amp).toFixed(
          1
        )}, ${cur.x.toFixed(1)} ${y.toFixed(1)}`;
      }

      const hasNextRow = rIdx < rowPoints.length - 1;
      if (hasNextRow) {
        const nextRow = rowPoints[rIdx + 1];
        const nextY = nextRow.reduce((acc, p) => acc + p.y, 0) / nextRow.length;
        const nextFirstX = nextRow[0].x;
        const turnOuterX = isLTR ? rightTrackX : leftTrackX;
        const turnRadius = Math.min(28, Math.abs(nextY - y) * 0.38);
        const turnInnerX = isLTR
          ? Math.max(lastPt.x, nextFirstX, turnOuterX - turnRadius)
          : Math.min(lastPt.x, nextFirstX, turnOuterX + turnRadius);

        // 先平直延伸到外弧入口，再用标准半圆弧优雅 U 型折返到下一行轨道
        d += ` L ${turnInnerX.toFixed(1)} ${y.toFixed(1)}`;
        d += ` C ${turnOuterX.toFixed(1)} ${y.toFixed(
          1
        )}, ${turnOuterX.toFixed(1)} ${nextY.toFixed(
          1
        )}, ${turnInnerX.toFixed(1)} ${nextY.toFixed(1)}`;
        d += ` L ${nextFirstX.toFixed(1)} ${nextY.toFixed(1)}`;
      } else {
        // 末行尾端留一小段收尾短轨，视觉平衡对称
        const tailX = isLTR
          ? Math.min(rightTrackX, lastPt.x + 42)
          : Math.max(leftTrackX, lastPt.x - 42);
        d += ` L ${tailX.toFixed(1)} ${y.toFixed(1)}`;
      }
    });

    setSvgSize({ width: wRect.width, height: wRect.height });
    setTrackPath(d);
    setTrackDots(allDots);
  }, [collapsed, rows]);

  const measureRafRef = useRef<number | null>(null);
  const scheduleMeasure = useCallback(() => {
    if (measureRafRef.current !== null) return;
    measureRafRef.current = window.requestAnimationFrame(() => {
      measureRafRef.current = null;
      measureSTrack();
    });
  }, [measureSTrack]);

  useLayoutEffect(() => {
    if (collapsed) return;
    computeCols();
    scheduleMeasure();
    const wrapper = wrapperRef.current;
    if (!wrapper || typeof ResizeObserver === "undefined") {
      return () => {
        if (measureRafRef.current !== null) {
          window.cancelAnimationFrame(measureRafRef.current);
          measureRafRef.current = null;
        }
      };
    }
    const ro = new ResizeObserver(() => {
      computeCols();
      scheduleMeasure();
    });
    ro.observe(wrapper);
    return () => {
      if (measureRafRef.current !== null) {
        window.cancelAnimationFrame(measureRafRef.current);
        measureRafRef.current = null;
      }
      ro.disconnect();
    };
  }, [collapsed, computeCols, scheduleMeasure, waveCardSize]);

  const maxPortraitHeight = Math.round(waveCardSize * 1.4);
  const estimatedHeight = collapsed
    ? 72
    : Math.max(240, rows.length * Math.round(waveCardSize * 1.15) + 96);

  return (
    <section
      className="rounded-2xl border border-zinc-800/55 bg-zinc-900/25 p-4"
      style={{
        contentVisibility: "auto",
        containIntrinsicSize: `auto ${estimatedHeight}px`,
      }}
    >
      {/* 组头（支持点击折叠/展开） */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition cursor-pointer"
            title={collapsed ? "展开该组画卷" : "折叠该组画卷"}
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ${
                collapsed ? "-rotate-90" : ""
              }`}
            />
          </button>

          {groupBy === "game" && group.game ? (
            <button
              type="button"
              onClick={() => onSelectGame(group.game!.id)}
              className="group flex items-center gap-2.5 text-left cursor-pointer"
            >
              <div className="h-8 w-6 overflow-hidden rounded-md border border-zinc-800 bg-zinc-900">
                {group.game.coverPath ? (
                  <img
                    src={resolveImageSrc(group.game.coverPath)}
                    alt=""
                    className={`h-full w-full object-cover ${
                      nsfwBlur && group.game.nsfw ? "blur-sm" : ""
                    }`}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-zinc-600">
                    <Gamepad2 className="h-3.5 w-3.5" />
                  </div>
                )}
              </div>
              <h3 className="text-sm font-semibold text-zinc-100 group-hover:text-fuchsia-300 transition">
                {group.title}
              </h3>
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="flex items-center gap-2 text-left cursor-pointer"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-fuchsia-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                {group.title}
              </h3>
            </button>
          )}
        </div>

        <span className="text-xs text-zinc-500">
          {group.entries.length} 条记录
          {totalImages > 0 ? ` · ${totalImages} 张截图` : ""}
        </span>
      </div>

      {/* 组内标准 S 型顶部轨道 + 卡片行 */}
      {!collapsed && (
        <div ref={wrapperRef} className="relative mt-3 px-7 pt-1 pb-3">
          {trackPath && svgSize.width > 0 && (
            <svg
              width={svgSize.width}
              height={svgSize.height}
              className="pointer-events-none absolute inset-0 z-0 overflow-visible"
            >
              <defs>
                <linearGradient
                  id={`strack-grad-${gradId}`}
                  x1="0%"
                  y1="0%"
                  x2="100%"
                  y2="100%"
                >
                  <stop
                    offset="0%"
                    style={{
                      stopColor: "var(--color-fuchsia-400)",
                      stopOpacity: 0.92,
                    }}
                  />
                  <stop
                    offset="50%"
                    style={{
                      stopColor: "var(--color-indigo-500)",
                      stopOpacity: 0.92,
                    }}
                  />
                  <stop
                    offset="100%"
                    style={{
                      stopColor: "var(--color-fuchsia-400)",
                      stopOpacity: 0.92,
                    }}
                  />
                </linearGradient>
              </defs>

              <path
                d={trackPath}
                fill="none"
                stroke={`url(#strack-grad-${gradId})`}
                strokeWidth={7}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.14}
              />
              <path
                d={trackPath}
                fill="none"
                stroke={`url(#strack-grad-${gradId})`}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.78}
              />

              {trackDots.map((pt, idx) => (
                <g key={idx}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={6}
                    style={{ fill: "var(--color-fuchsia-500)" }}
                    opacity={0.18}
                  />
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={3.5}
                    style={{
                      fill: "var(--color-fuchsia-400)",
                      stroke: "var(--color-zinc-950)",
                    }}
                    strokeWidth={1.5}
                  />
                </g>
              ))}
            </svg>
          )}

          <div className="relative z-10 space-y-6">
            {rows.map((rowEntries, rIdx) => {
              const isLTR = rIdx % 2 === 0;
              // 偶数行从右往左排布，确保第 2 行第 1 张卡片就在第 1 行末张正下方，构成真正 S 型
              return (
                <div
                  key={`${group.key}-row-${rIdx}`}
                  className="grid items-start gap-4"
                  style={{
                    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                    direction: isLTR ? "ltr" : "rtl",
                  }}
                >
                  {rowEntries.map((entry) => {
                    const game = gameMap.get(entry.gameId);
                    const firstImg = entry.images[0];
                    const isRevealed = revealedIds.has(entry.id);
                    const hasSpoiler =
                      entry.spoiler ||
                      Boolean(firstImg?.spoiler) ||
                      Boolean(nsfwBlur && game?.nsfw);
                    const shouldMask = hasSpoiler && !isRevealed;
                    const typeMeta =
                      JOURNAL_TYPE_META[entry.entryType] ??
                      JOURNAL_TYPE_META.note;

                    return (
                      <div
                        key={entry.id}
                        style={{ direction: "ltr" }}
                        className="flex flex-col items-stretch"
                      >
                        {/* 卡片上方专属轨道挂点 + 短挂针（线在上方走，绝不穿图） */}
                        <div className="flex flex-col items-center">
                          <div
                            ref={(el) => {
                              if (el) anchorRefs.current.set(entry.id, el);
                              else anchorRefs.current.delete(entry.id);
                            }}
                            className="h-3 w-3"
                          />
                          <div className="h-3.5 w-px bg-gradient-to-b from-fuchsia-400/70 to-zinc-700/60" />
                        </div>

                        {firstImg ? (
                          <article
                            onClick={() => onOpenEntry(entry, 0)}
                            className="group relative flex flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-zinc-900/92 journal-card-shadow transition hover:-translate-y-0.5 hover:border-fuchsia-500/45 cursor-pointer"
                          >
                            <div className="relative overflow-hidden bg-zinc-950">
                              <AdaptiveJournalImage
                                originalPath={firstImg.imagePath}
                                thumbPath={firstImg.thumbPath}
                                alt={entry.title || game?.title || "截图"}
                                masked={shouldMask}
                                maxPortraitHeight={maxPortraitHeight}
                                onImageLoaded={scheduleMeasure}
                              />

                              {entry.images.length > 1 && (
                                <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur-sm">
                                  <Layers className="h-3 w-3" />+
                                  {entry.images.length - 1}
                                </span>
                              )}

                              <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onEditEntry(entry);
                                  }}
                                  className="rounded-lg bg-black/60 p-1.5 text-white/85 backdrop-blur-sm hover:bg-black/85 hover:text-white cursor-pointer"
                                  title="编辑"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteEntry(entry);
                                  }}
                                  className="rounded-lg bg-black/60 p-1.5 text-white/85 backdrop-blur-sm hover:bg-rose-600 hover:text-white cursor-pointer"
                                  title="删除"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>

                              {shouldMask && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleReveal(entry.id);
                                  }}
                                  className="absolute inset-0 flex items-center justify-center bg-black/45 text-white transition hover:bg-black/35 cursor-pointer"
                                >
                                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-3 py-1 text-xs font-medium backdrop-blur-sm">
                                    <Eye className="h-3.5 w-3.5 text-amber-300" />
                                    {entry.spoiler || firstImg.spoiler
                                      ? "含剧透 · 点击展开"
                                      : "NSFW · 点击查看"}
                                  </span>
                                </button>
                              )}
                            </div>

                            <div className="space-y-1 border-t border-zinc-800/80 bg-zinc-900/95 px-3 py-2.5">
                              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                                <span className="truncate font-medium text-fuchsia-300">
                                  {groupBy === "month"
                                    ? game?.title ?? "未知作品"
                                    : formatDateTime(entry.createdAt)}
                                </span>
                                {entry.route ? (
                                  <span
                                    className={`inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] ${
                                      resolveRouteColorPreset(
                                        routeColors,
                                        entry.gameId,
                                        entry.route
                                      ).badgeClass
                                    }`}
                                  >
                                    <GitBranch className="h-2.5 w-2.5" />
                                    {entry.route}
                                  </span>
                                ) : (
                                  <span className="shrink-0 text-[10px] text-zinc-500">
                                    {groupBy === "month"
                                      ? formatDateTime(entry.createdAt)
                                      : typeMeta.label}
                                  </span>
                                )}
                              </div>
                              {(entry.title || entry.content) && !shouldMask && (
                                <p className="truncate text-xs text-zinc-200">
                                  {entry.title || entry.content}
                                </p>
                              )}
                            </div>
                          </article>
                        ) : (
                          <article
                            onClick={() => onOpenEntry(entry, 0)}
                            className={`group flex flex-col justify-between rounded-2xl border p-3.5 journal-card-shadow transition hover:-translate-y-0.5 cursor-pointer ${
                              entry.entryType === "milestone"
                                ? "border-emerald-500/35 bg-gradient-to-br from-emerald-500/10 to-zinc-900/95"
                                : "border-zinc-800/90 bg-zinc-900/90 hover:border-fuchsia-500/40"
                            }`}
                          >
                            <div>
                              <div className="mb-2 flex items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${typeMeta.badgeClass}`}
                                  >
                                    {entry.entryType === "milestone" && (
                                      <Award className="h-2.5 w-2.5" />
                                    )}
                                    {typeMeta.label}
                                  </span>
                                  {entry.route && (
                                    <span
                                      className={`inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] ${
                                        resolveRouteColorPreset(
                                          routeColors,
                                          entry.gameId,
                                          entry.route
                                        ).badgeClass
                                      }`}
                                    >
                                      <GitBranch className="h-2.5 w-2.5" />
                                      {entry.route}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onEditEntry(entry);
                                    }}
                                    className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 cursor-pointer"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onDeleteEntry(entry);
                                    }}
                                    className="rounded p-1 text-zinc-400 hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              </div>

                              {entry.title && (
                                <h4 className="mb-1 truncate text-xs font-semibold text-zinc-100">
                                  {entry.title}
                                </h4>
                              )}

                              {shouldMask ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleReveal(entry.id);
                                  }}
                                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-300 cursor-pointer"
                                >
                                  <EyeOff className="h-3 w-3" />
                                  剧透折叠 · 点击展开
                                </button>
                              ) : (
                                <p className="line-clamp-4 whitespace-pre-line text-xs leading-relaxed text-zinc-300">
                                  {entry.content}
                                </p>
                              )}
                            </div>

                            <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                              <span className="truncate">
                                {groupBy === "month"
                                  ? game?.title ?? ""
                                  : formatDateTime(entry.createdAt)}
                              </span>
                              {entry.sessionDurationSeconds > 0 && (
                                <span className="shrink-0 text-indigo-400">
                                  {formatPlayTime(entry.sessionDurationSeconds)}
                                </span>
                              )}
                            </div>
                          </article>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
});

function WaveCollageView({
  entries,
  gameMap,
  groupBy,
  onChangeGroupBy,
  waveCardSize,
  onChangeWaveCardSize,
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
}: {
  entries: JournalEntry[];
  gameMap: Map<string, Game>;
  groupBy: JournalWaveGroupBy;
  onChangeGroupBy: (group: JournalWaveGroupBy) => void;
  waveCardSize: number;
  onChangeWaveCardSize: (next: number) => void;
  canShowRoutes: boolean;
  showRoutes: boolean;
  onToggleShowRoutes: () => void;
  nsfwBlur: boolean;
  revealedIds: Set<string>;
  onToggleReveal: (entryId: string) => void;
  onOpenEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onEditEntry: (entry: JournalEntry) => void;
  onDeleteEntry: (entry: JournalEntry) => void;
  onSelectGame: (gameId: string) => void;
}) {
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(new Set());
  const deferredWaveCardSize = useDeferredValue(waveCardSize);

  const groups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; title: string; game?: Game; entries: JournalEntry[] }
    >();
    for (const entry of entries) {
      if (groupBy === "game") {
        const g = gameMap.get(entry.gameId);
        const key = entry.gameId;
        if (!map.has(key)) {
          map.set(key, {
            key,
            title: g?.title ?? "已移除的作品",
            game: g,
            entries: [],
          });
        }
        map.get(key)!.entries.push(entry);
      } else {
        const mKey = formatMonthKey(entry.createdAt);
        if (!map.has(mKey)) {
          map.set(mKey, {
            key: mKey,
            title: formatMonthLabel(mKey),
            entries: [],
          });
        }
        map.get(mKey)!.entries.push(entry);
      }
    }
    return Array.from(map.values());
  }, [entries, gameMap, groupBy]);

  const allCollapsed =
    groups.length > 0 && groups.every((g) => collapsedKeys.has(g.key));

  function toggleGroup(key: string) {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="mx-auto max-w-7xl pb-4">
      {/* 画卷视图内嵌控制栏（分组方式 + 全部折叠 + 单作平行路线轨 + 专属卡片尺寸滑条） */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2.5">
          <span className="text-xs text-zinc-500">共 {groups.length} 组画卷</span>
          {groups.length > 1 && (
            <button
              type="button"
              onClick={() => {
                if (allCollapsed) {
                  setCollapsedKeys(new Set());
                } else {
                  setCollapsedKeys(new Set(groups.map((g) => g.key)));
                }
              }}
              className="rounded-lg border border-zinc-800 bg-zinc-900/75 px-2.5 py-1 text-[11px] text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 transition cursor-pointer"
            >
              {allCollapsed ? "全部展开" : "全部折叠"}
            </button>
          )}
        </div>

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

          <div className="inline-flex items-center gap-2">
            <span className="text-xs text-zinc-500">分组方式</span>
            <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900/90 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => onChangeGroupBy("month")}
                className={`rounded-lg px-2.5 py-1 transition cursor-pointer ${
                  groupBy === "month"
                    ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                按月份
              </button>
              <button
                type="button"
                onClick={() => onChangeGroupBy("game")}
                className={`rounded-lg px-2.5 py-1 transition cursor-pointer ${
                  groupBy === "game"
                    ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                按作品
              </button>
            </div>
          </div>

          <ScaleSliderControl
            value={waveCardSize}
            min={WAVE_MIN}
            max={WAVE_MAX}
            step={20}
            defaultValue={WAVE_DEFAULT}
            label={`${waveCardSize}px`}
            onChange={onChangeWaveCardSize}
          />
        </div>
      </div>

      <div className="space-y-5">
        {groups.map((grp) => (
          <WaveGroupSection
            key={grp.key}
            group={grp}
            groupBy={groupBy}
            gameMap={gameMap}
            waveCardSize={deferredWaveCardSize}
            collapsed={collapsedKeys.has(grp.key)}
            onToggleCollapse={() => toggleGroup(grp.key)}
            nsfwBlur={nsfwBlur}
            revealedIds={revealedIds}
            onToggleReveal={onToggleReveal}
            onOpenEntry={onOpenEntry}
            onEditEntry={onEditEntry}
            onDeleteEntry={onDeleteEntry}
            onSelectGame={onSelectGame}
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
  const [waveGroupBy, setWaveGroupBy] =
    useState<JournalWaveGroupBy>(loadWaveGroupBy);
  const [ribbonScale, setRibbonScale] = useState<number>(() =>
    loadNumberPref(RIBBON_SCALE_KEY, RIBBON_MIN, RIBBON_MAX, RIBBON_DEFAULT)
  );
  const [waveCardSize, setWaveCardSize] = useState<number>(() =>
    loadNumberPref(WAVE_SIZE_KEY, WAVE_MIN, WAVE_MAX, WAVE_DEFAULT)
  );
  const [zoomToast, setZoomToast] = useState<string | null>(null);
  const zoomTimerRef = useRef<number | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);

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

  function handleChangeRibbonScale(next: number) {
    const clamped = Math.min(RIBBON_MAX, Math.max(RIBBON_MIN, next));
    setRibbonScale(clamped);
    try {
      localStorage.setItem(RIBBON_SCALE_KEY, String(clamped));
    } catch {
      // ignore
    }
  }

  function handleChangeWaveCardSize(next: number) {
    const clamped = Math.min(WAVE_MAX, Math.max(WAVE_MIN, next));
    setWaveCardSize(clamped);
    try {
      localStorage.setItem(WAVE_SIZE_KEY, String(clamped));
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
      if (viewMode === "ribbon") {
        const delta = e.deltaY < 0 ? 5 : -5;
        setRibbonScale((prev) => {
          const next = Math.min(RIBBON_MAX, Math.max(RIBBON_MIN, prev + delta));
          try {
            localStorage.setItem(RIBBON_SCALE_KEY, String(next));
          } catch {
            // ignore
          }
          showZoomHint(`时光画廊尺寸：${next}%`);
          return next;
        });
      } else {
        const delta = e.deltaY < 0 ? 20 : -20;
        setWaveCardSize((prev) => {
          const next = Math.min(WAVE_MAX, Math.max(WAVE_MIN, prev + delta));
          try {
            localStorage.setItem(WAVE_SIZE_KEY, String(next));
          } catch {
            // ignore
          }
          showZoomHint(`画卷卡片尺寸：${next}px`);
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

  function handleChangeWaveGroupBy(group: JournalWaveGroupBy) {
    setWaveGroupBy(group);
    try {
      localStorage.setItem(GROUP_BY_KEY, group);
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

  // 滚动到底部自动分批加载下一批履历
  useEffect(() => {
    const sentinel = loadMoreRef.current;
    const root = scrollContainerRef.current;
    if (!sentinel || !root || !hasMore || showRouteSwimlanes) return;
    if (typeof IntersectionObserver === "undefined") return;

    const io = new IntersectionObserver(
      (entriesList) => {
        if (entriesList.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) =>
            Math.min(filteredEntries.length, prev + PAGE_BATCH_SIZE)
          );
        }
      },
      { root, rootMargin: "240px" }
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, [hasMore, filteredEntries.length, showRouteSwimlanes]);

  const canShowRoutes = useMemo(
    () =>
      gameFilter !== "all" &&
      filteredEntries.some((e) => e.route.trim().length > 0),
    [gameFilter, filteredEntries]
  );

  const filterableGames = useMemo(() => {
    const entryGameIds = new Set(entries.map((e) => e.gameId));
    return games.filter((g) => entryGameIds.has(g.id));
  }, [games, entries]);

  const hasFilters =
    Boolean(searchQuery.trim()) ||
    gameFilter !== "all" ||
    typeFilter !== "all" ||
    onlyWithImages;

  function resetFilters() {
    setSearchQuery("");
    setGameFilter("all");
    setTypeFilter("all");
    setOnlyWithImages(false);
    setShowRouteSwimlanes(false);
    onClearInitialGameFilter?.();
  }

  return (
    <div className="relative flex flex-1 flex-col overflow-hidden bg-zinc-950">
      {/* 顶部栏 */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/70 px-6 py-5">
        <div>
          <div className="flex items-baseline gap-3">
            <h2 className="text-xl font-bold tracking-tight text-zinc-100">
              游玩履历
            </h2>
            <span className="text-xs text-zinc-500">
              共 {stats.totalEntries} 条记忆 · {stats.totalImages} 张截图 ·{" "}
              {stats.milestones} 个里程碑
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索感想 / 路线 / 作品 / 标签..."
              className="w-56 rounded-xl border border-zinc-800 bg-zinc-900/90 py-2 pr-3 pl-9 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-fuchsia-500/60 transition"
            />
          </div>

          <GameSearchSelect
            value={gameFilter}
            games={filterableGames}
            allowAll
            allLabel="全部作品"
            searchPlaceholder="搜索作品..."
            onChange={(v) => {
              setGameFilter(v);
              if (v === "all") onClearInitialGameFilter?.();
            }}
            className="w-44"
          />

          <CustomSelect<"all" | JournalEntryType>
            value={typeFilter}
            icon={<Filter className="h-3.5 w-3.5" />}
            options={[
              { value: "all", label: "全部类型" },
              { value: "note", label: "图文日记", dotClass: "bg-fuchsia-400" },
              { value: "review", label: "长篇感想", dotClass: "bg-indigo-400" },
              { value: "milestone", label: "里程碑", dotClass: "bg-emerald-400" },
            ]}
            onChange={setTypeFilter}
            className="w-32"
          />

          <button
            type="button"
            onClick={() => setOnlyWithImages((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition cursor-pointer ${
              onlyWithImages
                ? "border-fuchsia-500/45 bg-fuchsia-500/15 text-fuchsia-200"
                : "border-zinc-800 bg-zinc-900/90 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800/80"
            }`}
            title="仅显示附带截图的记录"
          >
            <ImageIcon className="h-3.5 w-3.5 text-fuchsia-400" />
            <span>仅看有图</span>
          </button>

          <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900/90 p-0.5">
            <RippleButton
              onClick={() => handleChangeViewMode("ribbon")}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-all duration-200 cursor-pointer ${
                viewMode === "ribbon"
                  ? "border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-300 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                  : "border-transparent text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
              }`}
              title="蜿蜒时光画廊（主视图）"
            >
              <Sparkles className="relative z-10 h-3.5 w-3.5" />
              <span className="relative z-10">时光画廊</span>
            </RippleButton>
            <RippleButton
              onClick={() => handleChangeViewMode("wave")}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-all duration-200 cursor-pointer ${
                viewMode === "wave"
                  ? "border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-300 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                  : "border-transparent text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
              }`}
              title="S 型画卷分组视图"
            >
              <Waves className="relative z-10 h-3.5 w-3.5" />
              <span className="relative z-10">画卷分组</span>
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
              在这里用丝滑时光曲线留住推图时的截图名场面、台词与破防瞬间。每次把作品标记为「已通关」，也会自动为你生成一条通关里程碑。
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
        ) : showRouteSwimlanes && canShowRoutes ? (
          <div className="w-full pb-8">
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
                返回{viewMode === "ribbon" ? "时光画廊" : "画卷分组"}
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
          </div>
        ) : (
          <>
            {viewMode === "ribbon" ? (
              <RibbonTimeline
                entries={visibleEntries}
                totalFilteredCount={filteredEntries.length}
                gameMap={gameMap}
                nsfwBlur={nsfwBlur}
                ribbonScale={ribbonScale}
                onChangeRibbonScale={handleChangeRibbonScale}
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
              <WaveCollageView
                entries={visibleEntries}
                gameMap={gameMap}
                groupBy={waveGroupBy}
                onChangeGroupBy={handleChangeWaveGroupBy}
                waveCardSize={waveCardSize}
                onChangeWaveCardSize={handleChangeWaveCardSize}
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
              />
            )}

            {/* 分批增量加载哨兵与手动按钮 */}
            {hasMore && (
              <div
                ref={loadMoreRef}
                className="flex justify-center py-6"
              >
                <button
                  type="button"
                  onClick={() =>
                    setVisibleCount((prev) =>
                      Math.min(filteredEntries.length, prev + PAGE_BATCH_SIZE)
                    )
                  }
                  className="rounded-xl border border-zinc-800 bg-zinc-900/80 px-5 py-2 text-xs text-zinc-300 hover:border-fuchsia-500/40 hover:text-fuchsia-200 transition cursor-pointer"
                >
                  加载更多履历（剩余 {filteredEntries.length - visibleCount} 条）
                </button>
              </div>
            )}
          </>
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
