import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  BarChart3,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Dices,
  Flame,
  FolderSearch,
  Gamepad2,
  Info,
  MoreHorizontal,
  Play,
  Plus,
  RefreshCw,
  Square,
  Star,
  Trophy,
} from "lucide-react";
import { api, formatDateShort, formatPlayTime, resolveImageSrc } from "../api";
import { EASE_OUT, SPRING_GENTLE, isReducedMotionActive } from "../motion";
import { computeQuickPlayStats, parseLocalDateKey } from "../playtimeStats";
import type { Game, PlaySession, StatsPeriodMode } from "../types";
import { useLocalDayKey } from "../useLocalDayKey";
import { FadeImage } from "./FadeImage";
import { RippleButton } from "./RippleButton";
import { TiltCard } from "./TiltCard";

interface HomeViewProps {
  games: Game[];
  runningIds: Set<string>;
  nsfwBlur: boolean;
  contextMenuGameId?: string | null;
  onSelectGame: (game: Game) => void;
  onLaunchGame: (game: Game) => void;
  onStopGame: (gameId: string) => void;
  onGoStats: (period?: StatsPeriodMode) => void;
  onGoLibrary: () => void;
  onAddGame: () => void;
  onBatchImport: () => void;
  onContextMenuGame: (game: Game, x: number, y: number) => void;
  onCloseContextMenu?: () => void;
}

export function HomeView({
  games,
  runningIds,
  nsfwBlur,
  contextMenuGameId = null,
  onSelectGame,
  onLaunchGame,
  onStopGame,
  onGoStats,
  onGoLibrary,
  onAddGame,
  onBatchImport,
  onContextMenuGame,
  onCloseContextMenu,
}: HomeViewProps) {
  const [sessions, setSessions] = useState<PlaySession[]>([]);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [reloadingSessions, setReloadingSessions] = useState(false);
  const sessionsLoadSeqRef = useRef(0);
  const dayKey = useLocalDayKey();
  const [heroIndex, setHeroIndex] = useState(0);
  const [heroDir, setHeroDir] = useState(1);

  const [randomScope, setRandomScope] = useState<"unplayed" | "playing" | "all">(() => {
    const saved = localStorage.getItem("galmanager.randomScope");
    if (saved === "unplayed" || saved === "playing" || saved === "all") return saved;
    return "unplayed";
  });
  const [randomIdx, setRandomIdx] = useState(0);
  const [rolling, setRolling] = useState(false);
  const [rollSpinCount, setRollSpinCount] = useState(0);
  const rollTimersRef = useRef<number[]>([]);

  const loadSessions = useCallback(async () => {
    const seq = ++sessionsLoadSeqRef.current;
    setReloadingSessions(true);
    try {
      const list = await api.listAllPlaySessions();
      if (seq !== sessionsLoadSeqRef.current) return;
      setSessions(list);
      setSessionsError(null);
    } catch (err) {
      if (seq !== sessionsLoadSeqRef.current) return;
      // 读取失败时保留已有统计，不静默清空
      setSessionsError(`读取游玩记录失败：${String(err)}`);
    } finally {
      if (seq === sessionsLoadSeqRef.current) {
        setReloadingSessions(false);
      }
    }
  }, []);

  const sessionsSyncKey = useMemo(
    () =>
      games
        .map((g) => `${g.id}:${g.playTimeSeconds}:${g.lastPlayedAt ?? ""}`)
        .join("|"),
    [games]
  );

  useEffect(() => {
    void loadSessions();
  }, [sessionsSyncKey, loadSessions]);

  useEffect(() => {
    return () => {
      rollTimersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  // 精选 Hero 与近期游玩列表：正在运行 > 最近游玩时间倒序（不限状态）> 最新添加
  const spotlightGames = useMemo(() => {
    const scored = [...games].sort((a, b) => {
      const aRun = runningIds.has(a.id) ? 2 : a.lastPlayedAt ? 1 : 0;
      const bRun = runningIds.has(b.id) ? 2 : b.lastPlayedAt ? 1 : 0;
      if (aRun !== bRun) return bRun - aRun;
      const aTime = a.lastPlayedAt || a.createdAt;
      const bTime = b.lastPlayedAt || b.createdAt;
      return bTime.localeCompare(aTime);
    });
    return scored.slice(0, 6);
  }, [games, runningIds]);

  const safeHeroIndex =
    spotlightGames.length > 0 ? heroIndex % spotlightGames.length : 0;
  const activeHero =
    spotlightGames.length > 0 ? spotlightGames[safeHeroIndex] : null;

  function stepHero(delta: number) {
    if (spotlightGames.length <= 1) return;
    setHeroDir(delta >= 0 ? 1 : -1);
    setHeroIndex(
      (i) => (i + delta + spotlightGames.length) % spotlightGames.length
    );
  }

  function jumpHero(idx: number) {
    if (idx === safeHeroIndex) return;
    setHeroDir(idx > safeHeroIndex ? 1 : -1);
    setHeroIndex(idx);
  }

  // 今日 / 本周 / 本月游玩时长速览（统一按本地自然日拆分跨午夜，并在跨零点 / 托盘唤醒后自动刷新）
  const quickStats = useMemo(() => {
    const today = parseLocalDateKey(dayKey) ?? new Date();
    return computeQuickPlayStats(sessions, games, today);
  }, [sessions, games, dayKey]);

  // 「今天推什么？」按所选范围随机抽签
  const randomPool = useMemo(() => {
    if (randomScope === "unplayed") {
      return games.filter((g) => g.playTimeSeconds === 0);
    }
    if (randomScope === "playing") {
      return games.filter((g) => g.status === "playing");
    }
    return games;
  }, [games, randomScope]);

  // 池子变化时初始化一个随机索引
  useEffect(() => {
    if (randomPool.length > 0) {
      setRandomIdx(Math.floor(Math.random() * randomPool.length));
    } else {
      setRandomIdx(0);
    }
  }, [randomScope, randomPool.length]);

  const randomPick =
    randomPool.length > 0 ? randomPool[randomIdx % randomPool.length] : null;

  function changeRandomScope(scope: "unplayed" | "playing" | "all") {
    rollTimersRef.current.forEach((id) => window.clearTimeout(id));
    rollTimersRef.current = [];
    setRolling(false);
    setRandomScope(scope);
    localStorage.setItem("galmanager.randomScope", scope);
  }

  function pickNextDifferentIndex(current: number, len: number): number {
    if (len <= 1) return 0;
    let next = Math.floor(Math.random() * len);
    if (next === current) next = (current + 1 + Math.floor(Math.random() * (len - 1))) % len;
    return next;
  }

  function handleRollRandom() {
    if (randomPool.length <= 1 || rolling) return;
    setRollSpinCount((c) => c + 1);

    if (isReducedMotionActive()) {
      setRandomIdx((prev) => pickNextDifferentIndex(prev, randomPool.length));
      return;
    }

    rollTimersRef.current.forEach((id) => window.clearTimeout(id));
    rollTimersRef.current = [];
    setRolling(true);

    // 约 580ms 的减速老虎机滚动，定格在最终作品
    const delays = [0, 60, 130, 215, 320, 445, 580];
    let lastIdx = randomIdx;
    delays.forEach((ms, step) => {
      const id = window.setTimeout(() => {
        lastIdx = pickNextDifferentIndex(lastIdx, randomPool.length);
        setRandomIdx(lastIdx);
        if (step === delays.length - 1) {
          setRolling(false);
        }
      }, ms);
      rollTimersRef.current.push(id);
    });
  }

  if (games.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
        <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-900/80 shadow-2xl">
          <Gamepad2 className="h-10 w-10 text-fuchsia-400/80" />
        </div>
        <h2 className="text-xl font-semibold text-zinc-100 mb-2">
          欢迎来到 GalManager
        </h2>
        <p className="max-w-md text-sm text-zinc-400 mb-6">
          添加你的第一款视觉小说，这里将展示你正在游玩作品的高清大图与游玩动态。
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

  const heroCover = activeHero ? resolveImageSrc(activeHero.coverPath) : "";
  const heroBg = activeHero
    ? resolveImageSrc(activeHero.backgroundPath || activeHero.coverPath)
    : "";
  const heroRunning = activeHero ? runningIds.has(activeHero.id) : false;
  const heroBlur = activeHero ? nsfwBlur && activeHero.nsfw : false;

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6 space-y-7 pb-12">
      {/* 1. 顶部 Hero 沉浸大横幅 */}
      {activeHero && (
        <section className="relative overflow-hidden rounded-3xl border border-zinc-800/80 bg-zinc-900 shadow-2xl">
          {/* 背景高清大图 Crossfade 交叉淡入淡出 */}
          <div className="absolute inset-0">
            <AnimatePresence mode="sync" initial={false}>
              <motion.div
                key={`hero-bg-${activeHero.id}`}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.45, ease: EASE_OUT }}
                className="absolute inset-0"
              >
                {heroBg ? (
                  <img
                    src={heroBg}
                    alt=""
                    className="h-full w-full scale-110 object-cover blur-xl opacity-65"
                  />
                ) : (
                  <div className="h-full w-full bg-gradient-to-br from-fuchsia-950 via-indigo-950 to-zinc-950" />
                )}
              </motion.div>
            </AnimatePresence>
            <div className="absolute inset-0 bg-gradient-to-r from-black/85 via-black/65 to-black/35" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/20" />
          </div>

          <div className="relative z-10 p-7 pb-8">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`hero-content-${activeHero.id}`}
                initial={{ opacity: 0, x: heroDir * 14 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -heroDir * 10 }}
                transition={{ duration: 0.22, ease: EASE_OUT }}
                className="flex flex-col gap-6 md:flex-row md:items-center"
              >
                {/* 清晰封面（带 3D 微倾角、反光与按下加深倾角） */}
                <TiltCard
                  hoverLift={4}
                  onClick={() => onSelectGame(activeHero)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onContextMenuGame(activeHero, e.clientX, e.clientY);
                  }}
                  className="group relative w-40 shrink-0 overflow-hidden rounded-2xl border border-white/20 bg-zinc-900 shadow-2xl hover:border-fuchsia-400/60 aspect-[3/4] cursor-pointer select-none"
                >
                  {heroCover ? (
                    <FadeImage
                      src={heroCover}
                      alt={activeHero.title}
                      className={`h-full w-full object-cover transform-gpu transition-transform duration-500 group-hover:scale-105 ${
                        heroBlur ? "blur-xl hover:blur-none scale-105 transition" : ""
                      }`}
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-500">
                      <Gamepad2 className="h-10 w-10" />
                    </div>
                  )}
                </TiltCard>

                {/* 右侧文字与操作 */}
                <div className="min-w-0 flex-1 space-y-3 text-white pr-16">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-fuchsia-400/40 bg-fuchsia-500/25 px-2.5 py-0.5 text-[11px] font-medium text-fuchsia-200 backdrop-blur-md">
                      {heroRunning
                        ? "正在运行中"
                        : activeHero.lastPlayedAt
                          ? "最近游玩"
                          : "精选推荐"}
                    </span>
                    {activeHero.developer && (
                      <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] text-white/85 backdrop-blur-md">
                        {activeHero.developer}
                      </span>
                    )}
                    {activeHero.releaseDate && (
                      <span className="inline-flex items-center gap-1 text-xs text-white/70">
                        <Calendar className="h-3 w-3" />
                        {activeHero.releaseDate}
                      </span>
                    )}
                  </div>

                  <h2 className="text-2xl font-bold tracking-tight text-white md:text-3xl line-clamp-1">
                    {activeHero.title}
                  </h2>

                  <p className="max-w-2xl text-xs leading-relaxed text-white/75 line-clamp-2">
                    {activeHero.description || "点击「查看详情」浏览更多信息或撰写个人攻略笔记。"}
                  </p>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-white/80 pt-0.5">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-fuchsia-300" />
                      累计 {formatPlayTime(activeHero.playTimeSeconds)}
                    </span>
                    <span>上次游玩：{formatDateShort(activeHero.lastPlayedAt)}</span>
                    {activeHero.rating > 0 && (
                      <span className="inline-flex items-center gap-1 text-amber-300">
                        <Star className="h-3.5 w-3.5 fill-amber-400" />
                        {activeHero.rating} / 10
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    {heroRunning ? (
                      <button
                        onClick={() => onStopGame(activeHero.id)}
                        className="inline-flex items-center gap-2 rounded-2xl bg-rose-600 px-6 py-2.5 text-sm font-semibold text-white shadow-xl shadow-rose-600/30 transition hover:bg-rose-500 active:scale-[0.98] cursor-pointer"
                      >
                        <Square className="h-4 w-4 fill-current" />
                        停止游戏
                      </button>
                    ) : (
                      <button
                        onClick={() => onLaunchGame(activeHero)}
                        className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-6 py-2.5 text-sm font-semibold text-white shadow-xl shadow-fuchsia-500/30 transition hover:brightness-110 active:scale-[0.98] cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        继续游玩
                      </button>
                    )}

                    <button
                      onClick={() => onSelectGame(activeHero)}
                      className="inline-flex items-center gap-1.5 rounded-2xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs font-medium text-white backdrop-blur-md transition hover:bg-white/20 active:scale-[0.98] cursor-pointer"
                    >
                      <Info className="h-4 w-4" />
                      查看详情
                    </button>
                  </div>
                </div>
              </motion.div>
            </AnimatePresence>

            {/* 轮播切换控件 */}
            {spotlightGames.length > 1 && (
              <>
                <div className="absolute top-5 right-5 flex items-center gap-1.5">
                  <button
                    onClick={() => stepHero(-1)}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white/80 backdrop-blur-md hover:bg-black/65 hover:text-white active:scale-95 transition cursor-pointer"
                    title="上一部"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => stepHero(1)}
                    className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/40 text-white/80 backdrop-blur-md hover:bg-black/65 hover:text-white active:scale-95 transition cursor-pointer"
                    title="下一部"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                {/* 底部圆点进度指示器 */}
                <div className="absolute bottom-3.5 right-6 flex items-center gap-1.5">
                  {spotlightGames.map((g, idx) => {
                    const active = idx === safeHeroIndex;
                    return (
                      <button
                        key={g.id}
                        onClick={() => jumpHero(idx)}
                        title={g.title}
                        className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                          active
                            ? "w-5 bg-fuchsia-400 shadow-sm shadow-fuchsia-400/60"
                            : "w-1.5 bg-white/30 hover:bg-white/60"
                        }`}
                      />
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* 2. 今日 / 本周 / 本月 / 生涯 / 收藏速览条 */}
      {sessionsError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span className="truncate">{sessionsError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadSessions()}
            disabled={reloadingSessions}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-500/25 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw
              className={`h-3 w-3 ${reloadingSessions ? "animate-spin" : ""}`}
            />
            重新加载
          </button>
        </div>
      )}
      <section className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <div
          onClick={() => onGoStats("day")}
          className="group rounded-2xl border border-zinc-800/80 bg-zinc-900/70 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-fuchsia-500/40 hover:bg-zinc-900 active:scale-[0.98] cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-400">
            今日游玩时长
            <Flame className="h-4 w-4 text-amber-400 transition-transform duration-200 group-hover:scale-110" />
          </div>
          <div className="mt-1.5 text-xl font-bold text-zinc-100">
            {formatPlayTime(quickStats.todaySeconds)}
          </div>
        </div>

        <div
          onClick={() => onGoStats("week")}
          className="group rounded-2xl border border-zinc-800/80 bg-zinc-900/70 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-fuchsia-500/40 hover:bg-zinc-900 active:scale-[0.98] cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-400">
            本周游玩时长
            <Clock className="h-4 w-4 text-fuchsia-400 transition-transform duration-200 group-hover:scale-110" />
          </div>
          <div className="mt-1.5 text-xl font-bold text-zinc-100">
            {formatPlayTime(quickStats.weekSeconds)}
          </div>
        </div>

        <div
          onClick={() => onGoStats("month")}
          className="group rounded-2xl border border-zinc-800/80 bg-zinc-900/70 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-fuchsia-500/40 hover:bg-zinc-900 active:scale-[0.98] cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-400">
            本月游玩时长
            <BarChart3 className="h-4 w-4 text-indigo-400 transition-transform duration-200 group-hover:scale-110" />
          </div>
          <div className="mt-1.5 text-xl font-bold text-zinc-100">
            {formatPlayTime(quickStats.monthSeconds)}
          </div>
        </div>

        <div
          onClick={() => onGoStats("lifetime")}
          className="group rounded-2xl border border-zinc-800/80 bg-zinc-900/70 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-fuchsia-500/40 hover:bg-zinc-900 active:scale-[0.98] cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-400">
            生涯游玩时长
            <Trophy className="h-4 w-4 text-sky-400 transition-transform duration-200 group-hover:scale-110" />
          </div>
          <div className="mt-1.5 text-xl font-bold text-zinc-100">
            {formatPlayTime(quickStats.lifetimeSeconds)}
          </div>
        </div>

        <div
          onClick={onGoLibrary}
          className="group rounded-2xl border border-zinc-800/80 bg-zinc-900/70 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-fuchsia-500/40 hover:bg-zinc-900 active:scale-[0.98] cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-zinc-400">
            收藏作品
            <Gamepad2 className="h-4 w-4 text-emerald-400 transition-transform duration-200 group-hover:scale-110" />
          </div>
          <div className="mt-1.5 text-xl font-bold text-zinc-100">
            {games.length} 部
          </div>
        </div>
      </section>

      {/* 3. 近期游玩横排 */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-200">近期游玩</h3>
          <button
            onClick={onGoLibrary}
            className="text-xs text-fuchsia-400 hover:underline cursor-pointer"
          >
            查看全部游戏 →
          </button>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {spotlightGames.map((game) => {
            const cover = resolveImageSrc(game.coverPath);
            const isRun = runningIds.has(game.id);
            const shouldBlur = nsfwBlur && game.nsfw;

            return (
              <TiltCard
                key={game.id}
                onClick={() => onSelectGame(game)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onContextMenuGame(game, e.clientX, e.clientY);
                }}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-zinc-800/80 bg-zinc-900 shadow hover:border-fuchsia-500/50 hover:shadow-xl hover:shadow-fuchsia-500/10 cursor-pointer select-none"
              >
                <div className="relative isolate aspect-[3/4] w-full overflow-hidden bg-zinc-900">
                  {cover ? (
                    <FadeImage
                      src={cover}
                      alt={game.title}
                      className={`block h-full w-full object-cover transform-gpu transition-transform duration-500 group-hover:scale-105 ${
                        shouldBlur ? "blur-xl scale-110 group-hover:blur-md" : ""
                      }`}
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-600">
                      <Gamepad2 className="h-8 w-8" />
                    </div>
                  )}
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
                    className={`absolute top-2 right-2 z-20 flex h-7 w-7 items-center justify-center rounded-full border backdrop-blur-md shadow-md transition-all duration-200 active:scale-95 cursor-pointer ${
                      contextMenuGameId === game.id
                        ? "opacity-100 scale-100 border-fuchsia-400/70 bg-fuchsia-500 text-white"
                        : "opacity-0 scale-95 pointer-events-none group-hover:opacity-100 group-hover:scale-100 group-hover:pointer-events-auto border-white/15 bg-black/65 text-white hover:border-fuchsia-400/60 hover:bg-fuchsia-500"
                    }`}
                    title="更多操作"
                    aria-label="更多操作"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
                  <div className="pointer-events-none absolute inset-x-0 -bottom-1 z-10 h-20 bg-gradient-to-t from-zinc-900 via-zinc-900/50 to-transparent" />
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isRun) onStopGame(game.id);
                      else onLaunchGame(game);
                    }}
                    className={`absolute right-2.5 bottom-2.5 z-20 flex h-8 w-8 items-center justify-center rounded-full text-white shadow-lg transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer ${
                      isRun
                        ? "bg-rose-600 opacity-100 hover:bg-rose-500"
                        : "bg-gradient-to-br from-fuchsia-500 to-indigo-500 opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0"
                    }`}
                    title={isRun ? "停止游戏" : "启动游戏"}
                  >
                    {isRun ? (
                      <Square className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                    )}
                  </button>
                </div>
                <div className="relative z-20 -mt-px bg-zinc-900 p-2.5">
                  <div className="truncate text-xs font-semibold text-zinc-100 group-hover:text-fuchsia-200 transition">
                    {game.title}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-zinc-500">
                    {formatPlayTime(game.playTimeSeconds)}
                  </div>
                </div>
              </TiltCard>
            );
          })}
        </div>
      </section>

      {/* 4. 「今天推什么？」随机抽签卡 */}
      <section className="rounded-3xl border border-zinc-800/80 bg-zinc-900/70 p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <motion.span
              animate={{ rotate: rollSpinCount * 360 }}
              transition={{ duration: 0.55, ease: EASE_OUT }}
              className="inline-flex"
            >
              <Dices className="h-4 w-4 text-fuchsia-400" />
            </motion.span>
            <h3 className="text-sm font-semibold text-zinc-200">
              今天推什么？
            </h3>
            <span className="text-xs text-zinc-500">
              （候选 {randomPool.length} 部）
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 柔和光晕分段切换 */}
            <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px] font-medium">
              {(
                [
                  { id: "unplayed", label: "仅未游玩" },
                  { id: "playing", label: "正在游玩" },
                  { id: "all", label: "全部作品" },
                ] as const
              ).map((opt) => {
                const active = randomScope === opt.id;
                return (
                  <RippleButton
                    key={opt.id}
                    onClick={() => changeRandomScope(opt.id)}
                    className={`rounded-lg border px-2.5 py-1 transition-all duration-200 active:scale-[0.96] cursor-pointer ${
                      active
                        ? "border-fuchsia-500/30 bg-fuchsia-500/20 text-fuchsia-200 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                        : "border-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                    }`}
                  >
                    <span className="relative z-10">{opt.label}</span>
                  </RippleButton>
                );
              })}
            </div>

            <button
              onClick={handleRollRandom}
              disabled={randomPool.length <= 1 || rolling}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800/70 px-3 py-1.5 text-xs text-zinc-200 hover:bg-zinc-700 active:scale-[0.97] transition disabled:opacity-40 cursor-pointer"
            >
              <motion.span
                animate={{ rotate: rollSpinCount * 360 }}
                transition={{ duration: 0.55, ease: EASE_OUT }}
                className="inline-flex"
              >
                <Dices className="h-3.5 w-3.5 text-fuchsia-400" />
              </motion.span>
              {rolling ? "抽签中..." : "换一部"}
            </button>
          </div>
        </div>

        {randomPick ? (
          <div className="relative overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={`${randomPick.id}-${rolling ? "rolling" : "settled"}`}
                initial={
                  rolling
                    ? { opacity: 0.55, y: 8 }
                    : { opacity: 0.8, scale: 0.985, y: 4 }
                }
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={rolling ? { opacity: 0.35, y: -8 } : { opacity: 0 }}
                transition={
                  rolling
                    ? { duration: 0.06, ease: "linear" }
                    : SPRING_GENTLE
                }
                className="flex flex-col gap-4 sm:flex-row sm:items-center"
              >
                <div
                  onClick={() => !rolling && onSelectGame(randomPick)}
                  className={`h-28 w-20 shrink-0 overflow-hidden rounded-xl border bg-zinc-950 transition cursor-pointer ${
                    rolling
                      ? "border-fuchsia-500/50 shadow-lg shadow-fuchsia-500/20"
                      : "border-zinc-800 hover:border-fuchsia-500/50"
                  }`}
                >
                  {randomPick.coverPath ? (
                    <img
                      src={resolveImageSrc(randomPick.coverPath)}
                      alt={randomPick.title}
                      className={`h-full w-full object-cover ${
                        nsfwBlur && randomPick.nsfw ? "blur-md scale-110" : ""
                      }`}
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-600">
                      <Gamepad2 className="h-6 w-6" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="truncate text-base font-semibold text-zinc-100">
                    {randomPick.title}
                  </div>
                  <div className="text-xs text-zinc-400">
                    {randomPick.developer || "未知开发商"}
                    {randomPick.releaseDate ? ` · ${randomPick.releaseDate}` : ""}
                  </div>
                  <p className="text-xs text-zinc-500 line-clamp-2 leading-relaxed">
                    {randomPick.description || "暂无作品简介。"}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    disabled={rolling}
                    onClick={() => onLaunchGame(randomPick)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-4 py-2 text-xs font-medium text-white shadow hover:brightness-110 active:scale-[0.97] transition disabled:opacity-50 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    就推这部
                  </button>
                  <button
                    disabled={rolling}
                    onClick={() => onSelectGame(randomPick)}
                    className="rounded-xl border border-zinc-700 bg-zinc-800/70 px-3.5 py-2 text-xs text-zinc-200 hover:bg-zinc-700 active:scale-[0.97] transition disabled:opacity-50 cursor-pointer"
                  >
                    详情
                  </button>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-zinc-800 py-6 text-center text-xs text-zinc-500">
            {randomScope === "playing"
              ? "当前暂无标记为「正在游玩」的作品，可切换为「仅未游玩」或「全部作品」。"
              : "库内作品都游玩过啦，可切换为「全部作品」随机重温！"}
          </div>
        )}
      </section>
    </div>
  );
}
