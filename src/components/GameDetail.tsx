import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  Calendar,
  Camera,
  ChevronDown,
  Clock,
  EyeOff,
  FolderOpen,
  Gamepad2,
  GitBranch,
  Globe,
  HardDrive,
  Layers,
  Maximize2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Square,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  api,
  formatDateShort,
  formatDateTime,
  formatPlayTime,
  resolveImageSrc,
} from "../api";
import { toLocalDateKey } from "../playtimeStats";
import {
  JOURNAL_TYPE_META,
  STATUS_META,
  type Game,
  type GameStatus,
  type JournalEntry,
  type PlaySession,
} from "../types";
import {
  EASE_OUT,
  SPRING_GENTLE,
  formatElapsedHMS,
  isReducedMotionActive,
} from "../motion";
import { ConfirmDialog } from "./ConfirmDialog";
import { CustomSelect } from "./CustomSelect";
import { FadeImage } from "./FadeImage";
import { GamePlaytimeChart } from "./GamePlaytimeChart";
import { RouteSwimlanesView } from "./RouteSwimlanesView";
import { resolveRouteColorPreset, useRouteColors } from "../routeColors";

interface GameDetailProps {
  game: Game;
  isRunning: boolean;
  runningStartedAt?: string | null;
  nsfwBlur: boolean;
  journalEntries: JournalEntry[];
  pendingScreenshotsCount?: number;
  onOpenPendingScreenshots?: (gameId: string) => void;
  onCreateJournal: (gameId: string) => void;
  onOpenJournalEntry: (entry: JournalEntry, imageIndex?: number) => void;
  onGoAllJournal: (gameId: string) => void;
  onBack: () => void;
  onLaunch: (game: Game) => void;
  onStop: (gameId: string) => void;
  onEdit: (game: Game) => void;
  onDelete: (game: Game) => void;
  onGameUpdated: (updated: Game) => void;
  onNotify: (msg: string, isError?: boolean) => void;
  onContextMenuGame: (game: Game, x: number, y: number) => void;
}

export function GameDetail({
  game,
  isRunning,
  runningStartedAt,
  nsfwBlur,
  journalEntries,
  pendingScreenshotsCount = 0,
  onOpenPendingScreenshots,
  onCreateJournal,
  onOpenJournalEntry,
  onGoAllJournal,
  onBack,
  onLaunch,
  onStop,
  onEdit,
  onDelete,
  onGameUpdated,
  onNotify,
  onContextMenuGame,
}: GameDetailProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [hoverRating, setHoverRating] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const routeColors = useRouteColors();
  const [sessions, setSessions] = useState<PlaySession[]>([]);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [reloadingSessions, setReloadingSessions] = useState(false);
  const [visibleSessionCount, setVisibleSessionCount] = useState(30);
  const sessionLoadSeqRef = useRef(0);
  const lastLoadedGameIdRef = useRef(game.id);
  const [notes, setNotes] = useState(game.notes);
  const [savingNotes, setSavingNotes] = useState(false);
  const [journalDisplayMode, setJournalDisplayMode] = useState<
    "grid" | "routes"
  >("grid");
  const descRef = useRef<HTMLParagraphElement>(null);
  const [descExpanded, setDescExpanded] = useState(false);
  const [descHeight, setDescHeight] = useState(0);
  const DESC_COLLAPSED_HEIGHT = 104;
  const descOverflow = descHeight > DESC_COLLAPSED_HEIGHT + 12;

  useEffect(() => {
    setDescExpanded(false);
  }, [game.id]);

  useLayoutEffect(() => {
    const el = descRef.current;
    if (!el) {
      setDescHeight(0);
      return;
    }
    const measure = () => {
      setDescHeight(el.scrollHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [game.id, game.description]);

  // 手动补录游玩时段弹窗状态（单界面双向实时联动）
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [deletingSession, setDeletingSession] = useState<PlaySession | null>(
    null
  );
  const [sessionDate, setSessionDate] = useState(() =>
    toLocalDateKey(new Date())
  );
  const [startTimeStr, setStartTimeStr] = useState("20:00");
  const [endTimeStr, setEndTimeStr] = useState("21:30");
  const [durationHours, setDurationHours] = useState("1");
  const [durationMins, setDurationMins] = useState("30");
  const [submittingSession, setSubmittingSession] = useState(false);

  function parseMinutesOfDay(t: string): number | null {
    const [h, m] = t.split(":").map((n) => parseInt(n, 10));
    if (Number.isNaN(h) || Number.isNaN(m)) return null;
    return h * 60 + m;
  }

  function formatMinutesOfDay(totalMins: number): string {
    const wrapped = ((totalMins % 1440) + 1440) % 1440;
    const h = Math.floor(wrapped / 60);
    const m = wrapped % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  function syncDurationFromRange(startStr: string, endStr: string) {
    const s = parseMinutesOfDay(startStr);
    const e = parseMinutesOfDay(endStr);
    if (s === null || e === null) return;
    let diff = e - s;
    if (diff <= 0) diff += 1440;
    setDurationHours(String(Math.floor(diff / 60)));
    setDurationMins(String(diff % 60));
  }

  function syncEndFromDuration(startStr: string, hStr: string, mStr: string) {
    const s = parseMinutesOfDay(startStr);
    if (s === null) return;
    const h = Math.max(0, parseInt(hStr || "0", 10) || 0);
    const m = Math.max(0, parseInt(mStr || "0", 10) || 0);
    const total = h * 60 + m;
    if (total > 0) {
      setEndTimeStr(formatMinutesOfDay(s + total));
    }
  }

  const computedHours = Math.max(0, parseInt(durationHours || "0", 10) || 0);
  const computedMins = Math.max(0, parseInt(durationMins || "0", 10) || 0);
  const computedSeconds = computedHours * 3600 + computedMins * 60;
  const crossesMidnight = (() => {
    const s = parseMinutesOfDay(startTimeStr);
    const e = parseMinutesOfDay(endTimeStr);
    return s !== null && e !== null && e <= s && computedSeconds > 0;
  })();

  const reloadSessions = useCallback(
    async (targetGameId = game.id) => {
      const seq = ++sessionLoadSeqRef.current;
      setReloadingSessions(true);
      try {
        const list = await api.listPlaySessions(targetGameId);
        if (seq !== sessionLoadSeqRef.current) return;
        setSessions(list);
        setSessionsError(null);
      } catch (err) {
        if (seq !== sessionLoadSeqRef.current) return;
        // 同一作品刷新失败时保留已有记录，不静默清空
        setSessionsError(`读取游玩记录失败：${String(err)}`);
      } finally {
        if (seq === sessionLoadSeqRef.current) {
          setReloadingSessions(false);
        }
      }
    },
    [game.id]
  );

  useEffect(() => {
    setNotes(game.notes);
  }, [game.id, game.notes]);

  useEffect(() => {
    if (lastLoadedGameIdRef.current !== game.id) {
      lastLoadedGameIdRef.current = game.id;
      setSessions([]);
      setSessionsError(null);
      setVisibleSessionCount(30);
    }
    void reloadSessions(game.id);
  }, [game.id, game.playTimeSeconds, game.lastPlayedAt, reloadSessions]);

  useEffect(() => {
    if (!isRunning || !runningStartedAt) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, runningStartedAt]);

  useEffect(() => {
    if (!sessionModalOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSessionModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [sessionModalOpen]);

  async function handleAddManualSession(e: React.FormEvent) {
    e.preventDefault();
    if (computedSeconds <= 0) {
      onNotify("请填写大于 0 的游玩时长", true);
      return;
    }
    const startDt = new Date(`${sessionDate}T${startTimeStr}:00`);
    if (Number.isNaN(startDt.getTime())) {
      onNotify("日期或时间格式无效", true);
      return;
    }
    const endDt = new Date(startDt.getTime() + computedSeconds * 1000);

    setSubmittingSession(true);
    try {
      const updated = await api.addManualPlaySession({
        gameId: game.id,
        startedAt: startDt.toISOString(),
        endedAt: endDt.toISOString(),
        durationSeconds: computedSeconds,
      });
      onGameUpdated(updated);
      await reloadSessions();
      setSessionModalOpen(false);
      onNotify(`已补录 ${formatPlayTime(computedSeconds)} 游玩记录`);
    } catch (err) {
      onNotify(`补录失败: ${String(err)}`, true);
    } finally {
      setSubmittingSession(false);
    }
  }

  async function handleConfirmDeleteSession() {
    if (!deletingSession) return;
    const target = deletingSession;
    setDeletingSession(null);
    try {
      const updated = await api.deletePlaySession(target.id);
      onGameUpdated(updated);
      await reloadSessions();
      onNotify(`已删除该条游玩记录（-${formatPlayTime(target.durationSeconds)}）`);
    } catch (err) {
      onNotify(`删除记录失败: ${String(err)}`, true);
    }
  }

  const coverSrc = resolveImageSrc(game.coverPath);
  const bgSrc = resolveImageSrc(game.backgroundPath || game.coverPath);
  const shouldBlur = nsfwBlur && game.nsfw;

  async function handleStatusChange(status: GameStatus) {
    const wasCompleted = game.status === "completed";
    try {
      const updated = await api.updateGameQuick({ id: game.id, status });
      onGameUpdated(updated);
      if (!wasCompleted && status === "completed") {
        onNotify("已标记为已通关，已自动记录到游玩履历");
      }
    } catch (err) {
      onNotify(`更新状态失败: ${String(err)}`, true);
    }
  }

  async function handleRatingChange(rating: number) {
    try {
      const next = game.rating === rating ? 0 : rating;
      const updated = await api.updateGameQuick({ id: game.id, rating: next });
      onGameUpdated(updated);
    } catch (err) {
      onNotify(`更新评分失败: ${String(err)}`, true);
    }
  }

  async function handleToggleLe() {
    try {
      const updated = await api.updateGameQuick({
        id: game.id,
        useLocaleEmulator: !game.useLocaleEmulator,
      });
      onGameUpdated(updated);
    } catch (err) {
      onNotify(`更新转区选项失败: ${String(err)}`, true);
    }
  }

  async function handleToggleMagpie() {
    try {
      const updated = await api.updateGameQuick({
        id: game.id,
        useMagpie: !game.useMagpie,
      });
      onGameUpdated(updated);
    } catch (err) {
      onNotify(`更新 Magpie 选项失败: ${String(err)}`, true);
    }
  }

  async function handleSaveNotes() {
    setSavingNotes(true);
    try {
      const updated = await api.updateGameQuick({ id: game.id, notes });
      onGameUpdated(updated);
      onNotify("个人笔记已保存");
    } catch (err) {
      onNotify(`保存笔记失败: ${String(err)}`, true);
    } finally {
      setSavingNotes(false);
    }
  }

  async function handleOpenPath(path: string, label: string) {
    if (!path) {
      onNotify(`尚未配置${label}`, true);
      return;
    }
    try {
      await api.openFolder(path);
    } catch (err) {
      onNotify(`打开${label}失败: ${String(err)}`, true);
    }
  }

  const showStickyBar = scrollTop > 220;
  const parallaxY = isReducedMotionActive() ? 0 : Math.min(scrollTop * 0.24, 72);
  const elapsedLabel =
    isRunning && runningStartedAt
      ? formatElapsedHMS(runningStartedAt, nowMs)
      : null;

  return (
    <div
      ref={scrollRef}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      className="relative flex-1 overflow-y-auto bg-zinc-950"
    >
      {/* 向下滚动后浮现的吸顶迷你操作栏 */}
      <AnimatePresence>
        {showStickyBar && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.18, ease: EASE_OUT }}
            className="sticky top-0 z-30 -mb-14 flex h-14 items-center justify-between gap-4 border-b border-zinc-800/80 bg-zinc-950/85 px-6 backdrop-blur-xl"
          >
            <div className="flex min-w-0 items-center gap-3">
              <button
                onClick={onBack}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white transition cursor-pointer"
                title="返回游戏库"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              {coverSrc && (
                <img
                  src={coverSrc}
                  alt=""
                  className={`h-8 w-6 shrink-0 rounded object-cover border border-white/10 ${
                    shouldBlur ? "blur-sm" : ""
                  }`}
                />
              )}
              <span className="truncate text-sm font-semibold text-zinc-100">
                {game.title}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {isRunning ? (
                <button
                  onClick={() => onStop(game.id)}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow hover:bg-rose-500 active:scale-[0.98] transition cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  停止{elapsedLabel ? ` (${elapsedLabel})` : ""}
                </button>
              ) : (
                <button
                  onClick={() => onLaunch(game)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white shadow hover:brightness-110 active:scale-[0.98] transition cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  开始游戏
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 顶部沉浸式毛玻璃横幅背景（背景自身平滑融化为透明，无裁切硬边，杜绝切页白线） */}
      <div className="relative h-72 w-full">
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-80 overflow-hidden"
          style={{
            WebkitMaskImage:
              "linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.65) 45%, rgba(0,0,0,0) 94%)",
            maskImage:
              "linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.65) 45%, rgba(0,0,0,0) 94%)",
          }}
        >
          {bgSrc ? (
            <img
              src={bgSrc}
              alt=""
              style={{ transform: `translate3d(0, ${parallaxY}px, 0) scale(1.12)` }}
              className="h-full w-full object-cover opacity-45 blur-2xl will-change-transform"
            />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-fuchsia-950/60 via-indigo-950/50 to-transparent" />
          )}
        </div>

        {/* 返回与操作按钮 */}
        <div className="absolute top-5 left-6 right-6 flex items-center justify-between">
          <button
            onClick={onBack}
            title="返回上一级 (Esc / 右键空白处)"
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-black/45 px-3.5 py-2 text-sm text-zinc-200 backdrop-blur-md transition hover:bg-black/70 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            返回游戏库
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={() => onEdit(game)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/45 px-3.5 py-2 text-sm text-zinc-200 backdrop-blur-md transition hover:bg-black/70 cursor-pointer"
            >
              <Pencil className="h-4 w-4" />
              编辑 / 刮削
            </button>
            <button
              onClick={() => onDelete(game)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/25 bg-rose-950/40 px-3.5 py-2 text-sm text-rose-300 backdrop-blur-md transition hover:bg-rose-600 hover:text-white cursor-pointer"
            >
              <Trash2 className="h-4 w-4" />
              删除
            </button>
          </div>
        </div>
      </div>

      {/* 主体内容区 */}
      <div className="relative z-10 mx-auto -mt-44 max-w-6xl px-8 pb-12">
        <div className="flex flex-col gap-8 md:flex-row">
          {/* 左侧海报（平滑放大落位） */}
          <motion.div
            initial={{ opacity: 0, scale: 0.92, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.28, ease: EASE_OUT }}
            className="w-56 shrink-0"
          >
            <div
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onContextMenuGame(game, e.clientX, e.clientY);
              }}
              className="overflow-hidden rounded-2xl border border-white/15 bg-zinc-900 shadow-2xl shadow-black/60 aspect-[3/4]"
            >
              {coverSrc ? (
                <FadeImage
                  src={coverSrc}
                  alt={game.title}
                  className={`h-full w-full object-cover transition duration-300 ${
                    shouldBlur ? "blur-xl hover:blur-none scale-105" : ""
                  }`}
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-zinc-900 text-zinc-600">
                  <Gamepad2 className="h-14 w-14" />
                </div>
              )}
            </div>

            {/* 左侧快捷目录入口 */}
            <div className="mt-4 space-y-2">
              <button
                onClick={() => handleOpenPath(game.exePath, "游戏目录")}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2 text-xs text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5 text-fuchsia-400" />
                打开游戏目录
              </button>
              <button
                onClick={() => handleOpenPath(game.saveDir, "存档目录")}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/80 px-3 py-2 text-xs text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800 cursor-pointer"
              >
                <HardDrive className="h-3.5 w-3.5 text-indigo-400" />
                打开存档目录
              </button>
            </div>
          </motion.div>

          {/* 右侧标题、操作条与元数据（微延迟平滑浮现） */}
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, delay: 0.04, ease: EASE_OUT }}
            className="min-w-0 flex-1 pt-4"
          >
            <div className="flex flex-wrap items-center gap-2 mb-2">
              {game.developer && (
                <span className="rounded-full border border-fuchsia-500/25 bg-fuchsia-500/10 px-2.5 py-0.5 text-xs font-medium text-fuchsia-300">
                  {game.developer}
                </span>
              )}
              {game.releaseDate && (
                <span className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900/80 px-2.5 py-0.5 text-xs text-zinc-400">
                  <Calendar className="h-3 w-3" />
                  {game.releaseDate}
                </span>
              )}
              {game.vndbId && (
                <span className="rounded-full border border-zinc-800 bg-zinc-900/80 px-2.5 py-0.5 text-xs text-zinc-400">
                  VNDB: {game.vndbId}
                </span>
              )}
              {game.bangumiId && (
                <span className="rounded-full border border-zinc-800 bg-zinc-900/80 px-2.5 py-0.5 text-xs text-zinc-400">
                  BGM: {game.bangumiId}
                </span>
              )}
            </div>

            <h1 className="text-3xl font-bold tracking-tight text-zinc-100">
              {game.title}
            </h1>
            {game.originalTitle && game.originalTitle !== game.title && (
              <p className="mt-1 text-sm text-zinc-400">{game.originalTitle}</p>
            )}

            {/* 启动与核心操作栏 */}
            <div className="mt-6 flex flex-wrap items-center gap-3">
              {isRunning ? (
                <button
                  onClick={() => onStop(game.id)}
                  className="inline-flex items-center gap-2.5 rounded-2xl bg-rose-600 px-7 py-3 text-sm font-semibold text-white shadow-xl shadow-rose-600/25 transition hover:bg-rose-500 active:scale-[0.98] cursor-pointer"
                >
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
                  </span>
                  <Square className="h-4 w-4 fill-current" />
                  <span>
                    停止游戏
                    {elapsedLabel ? (
                      <span className="ml-1.5 font-mono text-xs opacity-90 tabular-nums">
                        {elapsedLabel}
                      </span>
                    ) : (
                      "（计时中）"
                    )}
                  </span>
                </button>
              ) : (
                <button
                  onClick={() => onLaunch(game)}
                  className="inline-flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-fuchsia-500 via-purple-500 to-indigo-500 px-7 py-3 text-sm font-semibold text-white shadow-xl shadow-fuchsia-500/25 transition hover:brightness-110 active:scale-[0.98] cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" />
                  开始游戏
                </button>
              )}

              {/* 转区开关 */}
              {game.launchType !== "steam" && (
                <button
                  onClick={handleToggleLe}
                  className={`inline-flex items-center gap-2 rounded-2xl border px-4 py-3 text-xs font-medium transition cursor-pointer ${
                    game.useLocaleEmulator
                      ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                      : "border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:text-zinc-200"
                  }`}
                  title="使用 Locale Emulator 日区环境启动"
                >
                  <Globe className="h-4 w-4" />
                  LE 转区：{game.useLocaleEmulator ? "开" : "关"}
                </button>
              )}

              {/* Magpie 超分开关 */}
              <button
                onClick={handleToggleMagpie}
                className={`inline-flex items-center gap-2 rounded-2xl border px-4 py-3 text-xs font-medium transition cursor-pointer ${
                  game.useMagpie
                    ? "border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-200"
                    : "border-zinc-800 bg-zinc-900/80 text-zinc-400 hover:text-zinc-200"
                }`}
                title="启动游戏时自动联动开启 Magpie 超分辨率"
              >
                <Maximize2 className="h-4 w-4" />
                Magpie 超分：{game.useMagpie ? "开" : "关"}
              </button>

              {/* 状态切换（自定义毛玻璃下拉） */}
              <CustomSelect
                value={game.status}
                prefix="状态："
                options={(Object.keys(STATUS_META) as GameStatus[]).map((st) => ({
                  value: st,
                  label: STATUS_META[st].label,
                  dotClass: STATUS_META[st].dotClass,
                }))}
                onChange={(val) => handleStatusChange(val)}
                buttonClassName="rounded-2xl px-4 py-3 font-medium"
              />
            </div>

            {/* 游玩数据条 */}
            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4">
                <div className="text-xs text-zinc-500">累计游玩时长</div>
                <div className="mt-1 flex items-center gap-2 text-lg font-semibold text-zinc-100">
                  <Clock className="h-4 w-4 text-fuchsia-400" />
                  {formatPlayTime(game.playTimeSeconds)}
                </div>
              </div>

              <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4">
                <div className="text-xs text-zinc-500">上次游玩</div>
                <div className="mt-1 text-lg font-semibold text-zinc-100">
                  {formatDateShort(game.lastPlayedAt)}
                </div>
              </div>

              <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4">
                <div className="text-xs text-zinc-500 mb-1.5 flex items-center justify-between">
                  <span>
                    个人评分（
                    {hoverRating !== null
                      ? `预览 ${hoverRating} / 10`
                      : game.rating > 0
                        ? `${game.rating} / 10`
                        : "未评分"}
                    ）
                  </span>
                </div>
                <div
                  className="flex items-center gap-1"
                  onMouseLeave={() => setHoverRating(null)}
                >
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => {
                    const displayRating = hoverRating ?? game.rating;
                    const active = num <= displayRating;
                    const isPreviewOnly =
                      hoverRating !== null && num > game.rating && num <= hoverRating;
                    return (
                      <motion.button
                        key={num}
                        type="button"
                        whileHover={{ scale: 1.25 }}
                        whileTap={{ scale: 0.9 }}
                        onMouseEnter={() => setHoverRating(num)}
                        onClick={() => handleRatingChange(num)}
                        className="cursor-pointer"
                        title={`${num} 分`}
                      >
                        <Star
                          className={`h-3.5 w-3.5 transition-colors duration-150 ${
                            isPreviewOnly
                              ? "fill-amber-300/70 text-amber-300"
                              : active
                                ? "fill-amber-400 text-amber-400"
                                : "text-zinc-700"
                          }`}
                        />
                      </motion.button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 标签 */}
            {game.tags.length > 0 && (
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <Tag className="h-3.5 w-3.5 text-zinc-500" />
                {game.tags.map((t) => (
                  <span
                    key={t}
                    className="rounded-lg border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 text-xs text-zinc-300"
                  >
                    {t}
                  </span>
                ))}
              </div>
            )}

            {/* 简介（长文本自动折叠，精确高度动画 + mask-image 自然渐隐） */}
            <div className="mt-7 rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-zinc-200">
                  作品简介
                </h2>
                {descOverflow && (
                  <button
                    type="button"
                    onClick={() => setDescExpanded((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-medium text-fuchsia-300 hover:bg-fuchsia-500/15 transition cursor-pointer"
                  >
                    <span>{descExpanded ? "收起" : "展开全部"}</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-200 ${
                        descExpanded ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                )}
              </div>
              <motion.div
                initial={false}
                animate={{
                  height:
                    !descOverflow || descExpanded
                      ? descHeight || "auto"
                      : DESC_COLLAPSED_HEIGHT,
                }}
                transition={{ duration: 0.28, ease: EASE_OUT }}
                onClick={() => {
                  if (descOverflow && !descExpanded) setDescExpanded(true);
                }}
                className={`overflow-hidden ${
                  descOverflow && !descExpanded ? "cursor-pointer" : ""
                }`}
                style={
                  descOverflow && !descExpanded
                    ? {
                        WebkitMaskImage:
                          "linear-gradient(to bottom, #000 58%, transparent 100%)",
                        maskImage:
                          "linear-gradient(to bottom, #000 58%, transparent 100%)",
                      }
                    : undefined
                }
                title={descOverflow && !descExpanded ? "点击展开全部简介" : undefined}
              >
                <p
                  ref={descRef}
                  className="whitespace-pre-line text-sm leading-relaxed text-zinc-400"
                >
                  {game.description || "暂无简介，点击右上角「编辑 / 刮削」可自动从 Bangumi 或 VNDB 拉取作品介绍。"}
                </p>
              </motion.div>
            </div>
          </motion.div>
        </div>

        {/* 下半区全宽通栏：游玩时长趋势柱形图 + 个人笔记与最近游玩记录 */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, delay: 0.08, ease: EASE_OUT }}
          className="mt-6 space-y-5"
        >
          {/* 单游戏游玩时长趋势柱形图（全宽舒展展示） */}
          <GamePlaytimeChart
            sessions={sessions}
            totalPlayTimeSeconds={game.playTimeSeconds}
            error={sessionsError}
            loading={reloadingSessions}
            onRetry={() => void reloadSessions(game.id)}
          />

          {/* 个人笔记 + 游玩记录 */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5">
              <div className="mb-2.5 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-zinc-200">
                  个人短评 / 攻略笔记
                </h2>
                <button
                  onClick={handleSaveNotes}
                  disabled={savingNotes}
                  className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-500/15 px-2.5 py-1 text-xs font-medium text-fuchsia-300 hover:bg-fuchsia-500/25 transition cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  {savingNotes ? "保存中..." : "保存"}
                </button>
              </div>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={5}
                placeholder="记录攻略顺序、喜欢的角色、游玩感想..."
                className="w-full resize-none rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-sm text-zinc-200 placeholder-zinc-600 outline-none focus:border-fuchsia-500/50"
              />
            </div>

            <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-200">
                    最近游玩记录
                  </h2>
                  {sessions.length > 0 && (
                    <span className="text-[11px] text-zinc-500">
                      ({sessions.length})
                    </span>
                  )}
                </div>
                <button
                  onClick={() => {
                    setSessionDate(toLocalDateKey(new Date()));
                    setSessionModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-500/15 px-2.5 py-1 text-xs font-medium text-fuchsia-300 hover:bg-fuchsia-500/25 transition cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  补录时长
                </button>
              </div>
              {sessionsError && (
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                    <span className="truncate">{sessionsError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void reloadSessions(game.id)}
                    disabled={reloadingSessions}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-100 hover:bg-rose-500/25 disabled:opacity-50 transition cursor-pointer"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${reloadingSessions ? "animate-spin" : ""}`}
                    />
                    重试
                  </button>
                </div>
              )}
              {sessions.length === 0 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">
                  {sessionsError
                    ? "游玩记录加载失败，请点击上方「重试」。"
                    : "暂无游玩记录，点击「开始游戏」自动计时，或点右上角「补录时长」手动添加。"}
                </p>
              ) : (
                <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                  {sessions.slice(0, visibleSessionCount).map((s) => (
                    <div
                      key={s.id}
                      className="group flex items-center justify-between rounded-xl bg-zinc-950/60 px-3 py-2 text-xs"
                    >
                      <span className="text-zinc-400">
                        {formatDateTime(s.startedAt)}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-fuchsia-300">
                          +{formatPlayTime(s.durationSeconds)}
                        </span>
                        <button
                          onClick={() => setDeletingSession(s)}
                          className="rounded p-0.5 text-zinc-600 opacity-0 transition hover:bg-rose-500/20 hover:text-rose-300 group-hover:opacity-100 cursor-pointer"
                          title="删除此条记录"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {(sessions.length > visibleSessionCount ||
                    visibleSessionCount > 30) && (
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-zinc-500">
                      <span>
                        已显示 {Math.min(visibleSessionCount, sessions.length)} /{" "}
                        {sessions.length} 条
                      </span>
                      <div className="flex items-center gap-2">
                        {sessions.length > visibleSessionCount && (
                          <button
                            type="button"
                            onClick={() =>
                              setVisibleSessionCount((c) => c + 30)
                            }
                            className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1 text-fuchsia-300 hover:border-fuchsia-500/40 hover:bg-fuchsia-500/10 transition cursor-pointer"
                          >
                            加载更多（+{Math.min(30, sessions.length - visibleSessionCount)}）
                          </button>
                        )}
                        {visibleSessionCount > 30 && (
                          <button
                            type="button"
                            onClick={() => setVisibleSessionCount(30)}
                            className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1 text-zinc-400 hover:text-zinc-200 transition cursor-pointer"
                          >
                            收起
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 本作游玩履历联动区 */}
          {(() => {
            const totalImgs = journalEntries.reduce(
              (sum, e) => sum + e.images.length,
              0
            );
            const hasRoutes = journalEntries.some((e) => e.route.trim().length > 0);
            const effectiveMode = hasRoutes ? journalDisplayMode : "grid";
            const previewEntries = journalEntries.slice(0, 6);
            return (
              <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5">
                <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Camera className="h-4 w-4 text-fuchsia-400" />
                    <h2 className="text-sm font-semibold text-zinc-200">
                      本作游玩履历
                    </h2>
                    <span className="text-xs text-zinc-500">
                      {journalEntries.length} 条记录
                      {totalImgs > 0 ? ` · ${totalImgs} 张截图` : ""}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {hasRoutes && (
                      <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setJournalDisplayMode("grid")}
                          className={`rounded-md px-2 py-1 transition cursor-pointer ${
                            effectiveMode === "grid"
                              ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                              : "text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          卡片网格
                        </button>
                        <button
                          type="button"
                          onClick={() => setJournalDisplayMode("routes")}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition cursor-pointer ${
                            effectiveMode === "routes"
                              ? "bg-sky-500/20 text-sky-200 font-medium"
                              : "text-zinc-400 hover:text-zinc-200"
                          }`}
                        >
                          <GitBranch className="h-3 w-3" />
                          平行路线轨
                        </button>
                      </div>
                    )}
                    {journalEntries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onGoAllJournal(game.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1 text-xs text-zinc-300 hover:border-fuchsia-500/40 hover:text-fuchsia-200 transition cursor-pointer"
                      >
                        查看全部履历
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                    {pendingScreenshotsCount > 0 && onOpenPendingScreenshots && (
                      <button
                        type="button"
                        onClick={() => onOpenPendingScreenshots(game.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-500/35 bg-fuchsia-500/12 px-2.5 py-1 text-xs font-medium text-fuchsia-200 hover:bg-fuchsia-500/20 transition cursor-pointer"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        待整理截图
                        <span className="rounded-full bg-fuchsia-500/30 px-1.5 py-0.2 text-[10px] font-semibold text-fuchsia-100">
                          {pendingScreenshotsCount}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onCreateJournal(game.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-3 py-1 text-xs font-medium text-white shadow hover:brightness-110 transition cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      记一笔
                    </button>
                  </div>
                </div>

                {journalEntries.length === 0 ? (
                  <p className="py-6 text-center text-xs text-zinc-500">
                    还没有为这部作品留下履历，点击右上角「记一笔」记录截图名场面、路线感受，或将状态改为「已通关」自动生成里程碑。
                  </p>
                ) : effectiveMode === "routes" ? (
                  <RouteSwimlanesView
                    entries={journalEntries}
                    game={game}
                    nsfwBlur={nsfwBlur}
                    onOpenEntry={onOpenJournalEntry}
                  />
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {previewEntries.map((entry) => {
                      const firstImg = entry.images[0];
                      const typeMeta =
                        JOURNAL_TYPE_META[entry.entryType] ??
                        JOURNAL_TYPE_META.note;
                      const isMasked = Boolean(
                        entry.spoiler ||
                          firstImg?.spoiler ||
                          (nsfwBlur && game.nsfw)
                      );
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => onOpenJournalEntry(entry, 0)}
                          className={`group flex flex-col overflow-hidden rounded-xl border text-left transition hover:-translate-y-0.5 hover:border-fuchsia-500/45 cursor-pointer ${
                            entry.entryType === "milestone"
                              ? "border-emerald-500/30 bg-emerald-500/5"
                              : "border-zinc-800/80 bg-zinc-950/60"
                          }`}
                        >
                          {firstImg && (
                            <div className="relative flex aspect-[16/9] w-full items-center justify-center overflow-hidden bg-zinc-900/80">
                              <FadeImage
                                src={resolveImageSrc(
                                  firstImg.thumbPath || firstImg.imagePath
                                )}
                                alt={entry.title || game.title}
                                className={`max-h-full max-w-full object-contain transition duration-300 group-hover:scale-[1.03] ${
                                  isMasked ? "blur-md scale-105" : ""
                                }`}
                              />
                              {entry.images.length > 1 && (
                                <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] text-white">
                                  <Layers className="h-2.5 w-2.5" />+
                                  {entry.images.length - 1}
                                </span>
                              )}
                              {isMasked && (
                                <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-[11px] font-medium text-white">
                                  <EyeOff className="mr-1 h-3.5 w-3.5 text-amber-300" />
                                  点击灯箱查看
                                </span>
                              )}
                            </div>
                          )}

                          <div className="flex flex-1 flex-col justify-between p-3">
                            <div>
                              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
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
                                <span className="text-[11px] text-zinc-500">
                                  {formatDateTime(entry.createdAt)}
                                </span>
                              </div>
                              {entry.title && (
                                <div className="mb-0.5 truncate text-xs font-semibold text-zinc-100">
                                  {entry.title}
                                </div>
                              )}
                              {entry.content && (
                                <p
                                  className={`line-clamp-2 text-xs text-zinc-400 ${
                                    entry.spoiler ? "blur-[3px]" : ""
                                  }`}
                                >
                                  {entry.content}
                                </p>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}
        </motion.div>
      </div>

      {/* 手动补录游玩时段弹窗（单界面双向实时联动） */}
      <AnimatePresence>
        {sessionModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            onClick={() => setSessionModalOpen(false)}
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
              setSessionModalOpen(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={SPRING_GENTLE}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl"
            >
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-zinc-100">
                  补录游玩时段
                </h3>
                <p className="text-xs text-zinc-500 mt-0.5 truncate max-w-xs">
                  {game.title}
                </p>
              </div>
              <button
                onClick={() => setSessionModalOpen(false)}
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAddManualSession} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  游玩日期
                </label>
                <input
                  type="date"
                  value={sessionDate}
                  onChange={(e) => setSessionDate(e.target.value)}
                  required
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-fuchsia-500"
                />
              </div>

              {/* 起止时间 */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                    开始时间
                  </label>
                  <input
                    type="time"
                    value={startTimeStr}
                    onChange={(e) => {
                      setStartTimeStr(e.target.value);
                      syncDurationFromRange(e.target.value, endTimeStr);
                    }}
                    required
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-fuchsia-500"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                    结束时间
                    {crossesMidnight && (
                      <span className="ml-1.5 text-[10px] text-fuchsia-400">
                        (次日)
                      </span>
                    )}
                  </label>
                  <input
                    type="time"
                    value={endTimeStr}
                    onChange={(e) => {
                      setEndTimeStr(e.target.value);
                      syncDurationFromRange(startTimeStr, e.target.value);
                    }}
                    required
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-fuchsia-500"
                  />
                </div>
              </div>

              {/* 时长快捷联动 */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                    游玩时长（小时）
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={99}
                    value={durationHours}
                    onChange={(e) => {
                      setDurationHours(e.target.value);
                      syncEndFromDuration(startTimeStr, e.target.value, durationMins);
                    }}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-fuchsia-500"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                    游玩时长（分钟）
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={59}
                    value={durationMins}
                    onChange={(e) => {
                      setDurationMins(e.target.value);
                      syncEndFromDuration(startTimeStr, durationHours, e.target.value);
                    }}
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-fuchsia-500"
                  />
                </div>
              </div>

              {/* 实时计算结果预览 */}
              <div className="flex items-center justify-between rounded-xl border border-fuchsia-500/25 bg-fuchsia-500/10 px-3.5 py-2.5 text-xs">
                <span className="text-zinc-300">本次将增加时长</span>
                <span className="font-semibold text-fuchsia-300">
                  {computedSeconds > 0
                    ? `+${formatPlayTime(computedSeconds)}`
                    : "请输入有效时长"}
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSessionModalOpen(false)}
                  className="rounded-xl border border-zinc-800 px-4 py-2 text-xs text-zinc-300 hover:bg-zinc-900 transition cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submittingSession || computedSeconds <= 0}
                  className="rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
                >
                  {submittingSession ? "保存中..." : "确认补录"}
                </button>
              </div>
            </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 暗黑自定义删除确认弹窗 */}
      <AnimatePresence>
        {deletingSession && (
          <div
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDeletingSession(null);
            }}
          >
            <ConfirmDialog
              title="删除游玩记录"
              description={`确定要删除 ${formatDateTime(deletingSession.startedAt)} 的这条记录（${formatPlayTime(deletingSession.durationSeconds)}）吗？将同步扣除对应的累计游玩时长。`}
              confirmText="确认删除"
              onConfirm={handleConfirmDeleteSession}
              onCancel={() => setDeletingSession(null)}
            />
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
