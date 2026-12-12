import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Gamepad2,
  RefreshCw,
  Star,
  Trophy,
} from "lucide-react";
import { api, formatPlayTime, resolveImageSrc } from "../api";
import {
  adjustOffsetForDayChange,
  computeHeatmapWeeks,
  computePeriodPlayStats,
  formatCompactHours,
  parseLocalDateKey,
  resolveDrillDownTarget,
} from "../playtimeStats";
import {
  MARKED_STATUSES,
  STATUS_META,
  type Game,
  type PlaySession,
  type StatsPeriodMode,
} from "../types";
import { useLocalDayKey } from "../useLocalDayKey";
import { RippleButton } from "./RippleButton";

interface StatsViewProps {
  games: Game[];
  nsfwBlur: boolean;
  initialPeriod?: StatsPeriodMode;
  onSelectGame: (game: Game) => void;
}

function getHeatColor(seconds: number): string {
  if (seconds <= 0) return "bg-zinc-900 border-zinc-800/80";
  if (seconds < 1800) return "bg-fuchsia-950/90 border-fuchsia-800/50";
  if (seconds < 5400) return "bg-fuchsia-800/80 border-fuchsia-600/50";
  if (seconds < 10800) return "bg-fuchsia-600/90 border-fuchsia-400/60";
  return "bg-fuchsia-400 border-fuchsia-300 shadow-sm shadow-fuchsia-400/40";
}

export function StatsView({
  games,
  nsfwBlur,
  initialPeriod = "month",
  onSelectGame,
}: StatsViewProps) {
  const [sessions, setSessions] = useState<PlaySession[]>([]);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [reloadingSessions, setReloadingSessions] = useState(false);
  const sessionsLoadSeqRef = useRef(0);
  const [periodMode, setPeriodMode] = useState<StatsPeriodMode>(initialPeriod);
  const [offset, setOffset] = useState(0); // 0 = 当前日/周/月/年，-1 = 上一日/周/月/年
  const [showAllPeriodGames, setShowAllPeriodGames] = useState(false);
  const dayKey = useLocalDayKey();
  const prevDayKeyRef = useRef(dayKey);

  useEffect(() => {
    setPeriodMode(initialPeriod);
    setOffset(0);
    setShowAllPeriodGames(false);
  }, [initialPeriod]);

  // 跨过本地零点或休眠唤醒跨天时：停在当前周期自动进入新一天，正在看历史周期则保持原日期不跳走
  useEffect(() => {
    const prevDay = prevDayKeyRef.current;
    if (prevDay !== dayKey) {
      prevDayKeyRef.current = dayKey;
      setOffset((o) => adjustOffsetForDayChange(periodMode, o, prevDay, dayKey));
    }
  }, [dayKey, periodMode]);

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
      // 读取失败时保留已有统计数据，不静默清空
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

  const gameMap = useMemo(() => {
    const map = new Map<string, Game>();
    for (const g of games) map.set(g.id, g);
    return map;
  }, [games]);

  const anchorDate = useMemo(
    () => parseLocalDateKey(dayKey) ?? new Date(),
    [dayKey]
  );

  // 计算当前选中周期的范围、柱状图数据与游戏排行（与单游戏趋势图共用核心算法）
  const periodStats = useMemo(
    () =>
      computePeriodPlayStats({
        sessions,
        periodMode,
        offset,
        now: anchorDate,
        games,
        gameMap,
      }),
    [sessions, periodMode, offset, anchorDate, games, gameMap]
  );

  // 全局统计
  const totalSeconds = games.reduce((sum, g) => sum + g.playTimeSeconds, 0);
  const completedCount = games.filter((g) => g.status === "completed").length;
  const ratedGames = games.filter((g) => g.rating > 0);
  const avgRating =
    ratedGames.length > 0
      ? (
          ratedGames.reduce((sum, g) => sum + g.rating, 0) / ratedGames.length
        ).toFixed(1)
      : "-";

  const statusBreakdown = MARKED_STATUSES.map(
    (st) => ({
      status: st,
      label: STATUS_META[st].label,
      dotClass: STATUS_META[st].dotClass,
      count: games.filter((g) => g.status === st).length,
    })
  );

  // 过去 26 周每日热力图（按本地自然日拆分跨午夜，随跨零点自动更新）
  const heatmapWeeks = useMemo(
    () => computeHeatmapWeeks(sessions, 26, anchorDate),
    [sessions, anchorDate]
  );

  function switchMode(mode: StatsPeriodMode) {
    setPeriodMode(mode);
    setOffset(0);
    setShowAllPeriodGames(false);
  }

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6 space-y-6 pb-12">
      {/* 顶部标题 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-zinc-100">统计总览</h2>
          <p className="text-sm text-zinc-500 mt-1">
            按日 / 周 / 月 / 年 / 生涯追踪你的视觉小说游玩时长与投入分布
          </p>
        </div>

        {/* 日 / 周 / 月 / 年 / 生涯 切换（柔和光晕淡入 + 指尖微光波纹） */}
        <div className="inline-flex rounded-2xl border border-zinc-800 bg-zinc-900/80 p-1 text-xs font-medium">
          {(
            [
              { id: "day", label: "日统计" },
              { id: "week", label: "周统计" },
              { id: "month", label: "月统计" },
              { id: "year", label: "年统计" },
              { id: "lifetime", label: "生涯" },
            ] as const
          ).map((tab) => {
            const active = periodMode === tab.id;
            return (
              <RippleButton
                key={tab.id}
                onClick={() => switchMode(tab.id)}
                className={`rounded-xl px-4 py-1.5 transition-all duration-200 active:scale-[0.96] cursor-pointer ${
                  active
                    ? "bg-gradient-to-r from-fuchsia-500 to-indigo-500 text-white shadow-[0_0_16px_-3px_rgba(217,70,239,0.45)]"
                    : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200"
                }`}
              >
                <span className="relative z-10">{tab.label}</span>
              </RippleButton>
            );
          })}
        </div>
      </div>

      {/* 游玩记录读取失败提示（保留已有统计，提供重试入口） */}
      {sessionsError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span className="truncate">{sessionsError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadSessions()}
            disabled={reloadingSessions}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/15 px-3 py-1 text-[11px] font-medium text-rose-100 hover:bg-rose-500/25 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw
              className={`h-3 w-3 ${reloadingSessions ? "animate-spin" : ""}`}
            />
            重新加载
          </button>
        </div>
      )}

      {/* 周/月/年 核心统计面板 */}
      <div className="rounded-3xl border border-zinc-800/80 bg-zinc-900/60 p-6 space-y-6">
        {/* 周期翻页条 */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {periodMode !== "lifetime" && (
              <button
                onClick={() => setOffset((o) => o - 1)}
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800 transition cursor-pointer"
                title="上一周期"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
            <div className="min-w-44 text-center text-base font-semibold text-zinc-100">
              {periodStats.titleLabel}
            </div>
            {periodMode !== "lifetime" && (
              <button
                onClick={() => setOffset((o) => Math.min(0, o + 1))}
                disabled={offset >= 0}
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800 transition disabled:opacity-30 cursor-pointer"
                title="下一周期"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            )}

            {periodMode !== "lifetime" && offset !== 0 && (
              <button
                onClick={() => setOffset(0)}
                className="ml-1 rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/10 px-3 py-1 text-xs text-fuchsia-300 hover:bg-fuchsia-500/20 transition cursor-pointer"
              >
                回到当前
              </button>
            )}
          </div>

          <div className="text-xs text-zinc-400">
            {periodMode === "lifetime" ? "生涯累计游玩 " : "本期共游玩 "}
            <span className="font-semibold text-fuchsia-300">
              {formatPlayTime(periodStats.totalPeriodSeconds)}
            </span>
          </div>
        </div>

        {/* 本期 4 项指标 */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-4">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              {periodMode === "lifetime"
                ? "生涯总时长"
                : periodMode === "day"
                  ? offset === 0
                    ? "今日总时长"
                    : "当日总时长"
                  : "本期总时长"}
              <Clock className="h-3.5 w-3.5 text-fuchsia-400" />
            </div>
            <div className="mt-1.5 text-xl font-bold text-zinc-100">
              {formatPlayTime(periodStats.totalPeriodSeconds)}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-4">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              {periodMode === "day"
                ? "游玩次数 / 均次"
                : periodMode === "lifetime"
                  ? "累计活跃天数 / 日均"
                  : "活跃天数 / 日均"}
              <Flame className="h-3.5 w-3.5 text-amber-400" />
            </div>
            <div className="mt-1.5 text-xl font-bold text-zinc-100">
              {periodMode === "day" ? (
                <>
                  {periodStats.sessionCount} 次
                  <span className="ml-1.5 text-xs font-normal text-zinc-400">
                    ({formatPlayTime(periodStats.avgPerSession)}/次)
                  </span>
                </>
              ) : (
                <>
                  {periodStats.activeDays} 天
                  <span className="ml-1.5 text-xs font-normal text-zinc-400">
                    ({formatPlayTime(periodStats.avgPerActiveDay)}/天)
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-4">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              {periodMode === "lifetime"
                ? periodStats.lifetimeByYear
                  ? "高峰年份"
                  : "高峰月份"
                : periodMode === "day"
                  ? "高峰时段"
                  : periodMode === "year"
                    ? "单月峰值"
                    : "单日峰值"}
              <CalendarDays className="h-3.5 w-3.5 text-indigo-400" />
            </div>
            <div className="mt-1.5 text-xl font-bold text-zinc-100">
              {periodStats.peakBucket && periodStats.peakBucket.seconds > 0
                ? formatPlayTime(periodStats.peakBucket.seconds)
                : "无记录"}
            </div>
            {periodStats.peakBucket && periodStats.peakBucket.seconds > 0 && (
              <div className="text-[11px] text-zinc-500 mt-0.5">
                {periodStats.peakBucket.subLabel}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-800/80 bg-zinc-950/60 p-4">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              {periodMode === "lifetime"
                ? "生涯最常玩"
                : periodMode === "day"
                  ? offset === 0
                    ? "今日最常玩"
                    : "当日最常玩"
                  : "本期最常玩"}
              <Trophy className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="mt-1.5 truncate text-sm font-semibold text-zinc-100">
              {periodStats.periodGames[0]?.game.title ?? "暂无"}
            </div>
            {periodStats.periodGames[0] && (
              <div className="text-[11px] text-fuchsia-300 mt-0.5">
                {formatPlayTime(periodStats.periodGames[0].seconds)}
              </div>
            )}
          </div>
        </div>

        {/* 交互式柱状图（每次切换周/月/年或翻页触发错峰生长动效） */}
        <div className="rounded-2xl border border-zinc-800/60 bg-zinc-950/50 p-5">
          <div
            key={`${periodMode}-${offset}-${dayKey}`}
            className="flex h-52 items-end gap-1.5 sm:gap-2"
          >
            {periodStats.buckets.map((b, idx) => {
              const pct =
                b.seconds > 0
                  ? Math.max(6, Math.round((b.seconds / periodStats.maxBucketSeconds) * 100))
                  : 0;
              const compact = formatCompactHours(b.seconds);
              const drillTarget = resolveDrillDownTarget(
                periodMode,
                b.key,
                periodStats.lifetimeByYear,
                anchorDate
              );

              return (
                <div
                  key={b.key}
                  onClick={() => {
                    if (!drillTarget) return;
                    setPeriodMode(drillTarget.mode);
                    setOffset(drillTarget.offset);
                    setShowAllPeriodGames(false);
                  }}
                  className={`group relative flex h-full flex-1 flex-col items-center justify-end ${
                    drillTarget ? "cursor-pointer" : ""
                  }`}
                >
                  {/* 悬浮 Tooltip */}
                  <div className="pointer-events-none absolute -top-11 z-20 hidden whitespace-nowrap rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-center text-[11px] text-zinc-100 shadow-xl group-hover:block">
                    <div>
                      {b.subLabel}：{formatPlayTime(b.seconds)}
                    </div>
                    {drillTarget && (
                      <div className="text-[10px] text-fuchsia-300/90">
                        {drillTarget.hint}
                      </div>
                    )}
                  </div>

                  {/* 顶部数值（周/年视图直接展示，日/月柱子较密悬停查看） */}
                  {periodMode !== "month" && periodMode !== "day" && compact && (
                    <span className="mb-1 text-[10px] text-zinc-400">
                      {compact}
                    </span>
                  )}

                  {/* 柱条 */}
                  <div className="flex w-full flex-1 items-end justify-center">
                    <div
                      className={`w-full max-w-10 rounded-t-lg transition-all duration-300 ${
                        b.seconds > 0
                          ? "animate-bar-grow bg-gradient-to-t from-indigo-500 via-fuchsia-500 to-fuchsia-400 group-hover:brightness-125"
                          : "h-[3px] bg-zinc-800/80"
                      }`}
                      style={
                        b.seconds > 0
                          ? {
                              height: `${pct}%`,
                              animationDelay: `${Math.min(idx * 18, 280)}ms`,
                            }
                          : undefined
                      }
                    />
                  </div>

                  {/* X 轴标签 */}
                  <span
                    className={`mt-2 text-[10px] ${
                      b.seconds > 0 ? "text-zinc-300 font-medium" : "text-zinc-600"
                    }`}
                  >
                    {b.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 本期游戏时长明细（单列纵向排行，垂直一扫直观对比） */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              本期游玩作品排行（{periodStats.periodGames.length} 部）
            </h3>
            {periodStats.periodGames.length > 8 && (
              <button
                onClick={() => setShowAllPeriodGames((v) => !v)}
                className="text-xs text-fuchsia-400 hover:underline cursor-pointer"
              >
                {showAllPeriodGames
                  ? "收起列表"
                  : `展开全部 ${periodStats.periodGames.length} 部`}
              </button>
            )}
          </div>

          {periodStats.periodGames.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 py-8 text-center text-xs text-zinc-500">
              该时间段内暂无游玩记录，点击左上角箭头可切换查看历史周期。
            </div>
          ) : (
            <div className="space-y-2">
              {(showAllPeriodGames
                ? periodStats.periodGames
                : periodStats.periodGames.slice(0, 8)
              ).map(({ game, seconds }, idx) => {
                const topSeconds = Math.max(
                  1,
                  periodStats.periodGames[0]?.seconds ?? 1
                );
                const barPct = Math.max(
                  3,
                  Math.round((seconds / topSeconds) * 100)
                );
                const sharePct =
                  periodStats.totalPeriodSeconds > 0
                    ? Math.round(
                        (seconds / periodStats.totalPeriodSeconds) * 100
                      )
                    : 0;
                const cover = resolveImageSrc(game.coverPath);
                const shouldBlur = nsfwBlur && game.nsfw;
                return (
                  <div
                    key={game.id}
                    onClick={() => onSelectGame(game)}
                    className="group flex items-center gap-3.5 rounded-2xl border border-zinc-800/70 bg-zinc-950/60 px-3.5 py-2.5 hover:border-fuchsia-500/40 transition cursor-pointer"
                  >
                    <span
                      className={`w-6 shrink-0 text-center text-xs font-bold ${
                        idx === 0
                          ? "text-amber-400"
                          : idx === 1
                            ? "text-zinc-300"
                            : idx === 2
                              ? "text-amber-600"
                              : "text-zinc-600"
                      }`}
                    >
                      #{idx + 1}
                    </span>

                    <div className="h-11 w-8 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                      {cover && (
                        <img
                          src={cover}
                          alt={game.title}
                          className={`h-full w-full object-cover ${
                            shouldBlur ? "blur-sm scale-110" : ""
                          }`}
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="truncate font-medium text-zinc-200 group-hover:text-fuchsia-300 transition">
                          {game.title}
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="font-semibold text-fuchsia-300">
                            {formatPlayTime(seconds)}
                          </span>
                          <span className="w-9 text-right text-[11px] text-zinc-500">
                            {sharePct}%
                          </span>
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 to-indigo-500 transition-all duration-500"
                          style={{ width: `${barPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}

              {periodStats.periodGames.length > 8 && (
                <button
                  onClick={() => setShowAllPeriodGames((v) => !v)}
                  className="w-full rounded-xl border border-zinc-800/80 bg-zinc-950/40 py-2 text-xs text-zinc-400 hover:border-zinc-700 hover:text-zinc-200 transition cursor-pointer"
                >
                  {showAllPeriodGames
                    ? "收起列表"
                    : `展开剩余 ${periodStats.periodGames.length - 8} 部作品`}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 近半年游玩热力图 */}
      <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6">
        <div className="mb-4 flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-fuchsia-400" />
          <h3 className="text-sm font-semibold text-zinc-200">
            近半年每日游玩热力图
          </h3>
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="inline-flex flex-col gap-2.5">
            <div className="inline-flex gap-1.5">
              {heatmapWeeks.map((week, wi) => (
                <div key={wi} className="flex flex-col gap-1.5">
                  {week.map((day) => (
                    <div
                      key={day.date}
                      title={`${day.date}：${formatPlayTime(day.seconds)}`}
                      className={`h-3.5 w-3.5 rounded-[4px] border transition hover:scale-125 ${getHeatColor(
                        day.seconds
                      )}`}
                    />
                  ))}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-end gap-1.5 text-[11px] text-zinc-500">
              <span>少</span>
              <span className="h-3 w-3 rounded-sm bg-zinc-900 border border-zinc-800" />
              <span className="h-3 w-3 rounded-sm bg-fuchsia-950/90 border border-fuchsia-800/50" />
              <span className="h-3 w-3 rounded-sm bg-fuchsia-800/80 border border-fuchsia-600/50" />
              <span className="h-3 w-3 rounded-sm bg-fuchsia-600/90 border border-fuchsia-400/60" />
              <span className="h-3 w-3 rounded-sm bg-fuchsia-400 border border-fuchsia-300" />
              <span>多</span>
            </div>
          </div>
        </div>
      </div>

      {/* 全库总览 */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            收藏作品总数
            <Gamepad2 className="h-4 w-4 text-fuchsia-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-zinc-100">{games.length}</div>
        </div>
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            已通关作品
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-zinc-100">
            {completedCount}
          </div>
        </div>
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            历史累计总时长
            <Clock className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-zinc-100">
            {formatPlayTime(totalSeconds)}
          </div>
        </div>
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-5">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            平均个人评分
            <Star className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-zinc-100">{avgRating}</div>
        </div>
      </div>

      {/* 状态分布 */}
      <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6">
        <h3 className="text-sm font-semibold text-zinc-200 mb-4">游玩状态分布</h3>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {statusBreakdown.map((item) => (
            <div
              key={item.status}
              className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4"
            >
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <span className={`h-2 w-2 rounded-full ${item.dotClass}`} />
                {item.label}
              </div>
              <div className="mt-1.5 text-2xl font-bold text-zinc-100">
                {item.count}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
