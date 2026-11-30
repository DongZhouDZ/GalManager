import { useEffect, useMemo, useState } from "react";
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Gamepad2,
  Star,
  Trophy,
} from "lucide-react";
import { api, formatPlayTime, resolveImageSrc } from "../api";
import {
  MARKED_STATUSES,
  STATUS_META,
  type Game,
  type PlaySession,
  type StatsPeriodMode,
} from "../types";
import { RippleButton } from "./RippleButton";

interface StatsViewProps {
  games: Game[];
  nsfwBlur: boolean;
  initialPeriod?: StatsPeriodMode;
  onSelectGame: (game: Game) => void;
}

const WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const SUNDAY_FIRST_WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function toLocalDateKey(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function getMonday(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const day = d.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function getHeatColor(seconds: number): string {
  if (seconds <= 0) return "bg-zinc-900 border-zinc-800/80";
  if (seconds < 1800) return "bg-fuchsia-950/90 border-fuchsia-800/50";
  if (seconds < 5400) return "bg-fuchsia-800/80 border-fuchsia-600/50";
  if (seconds < 10800) return "bg-fuchsia-600/90 border-fuchsia-400/60";
  return "bg-fuchsia-400 border-fuchsia-300 shadow-sm shadow-fuchsia-400/40";
}

function formatCompactHours(seconds: number): string {
  if (seconds <= 0) return "";
  if (seconds < 3600) return `${Math.round(seconds / 60)}分`;
  return `${(seconds / 3600).toFixed(1)}时`;
}

function resolveDrillDownTarget(
  periodMode: StatsPeriodMode,
  bucketKey: string,
  lifetimeByYear: boolean
): { mode: StatsPeriodMode; offset: number; hint: string } | null {
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  if (periodMode === "lifetime" && lifetimeByYear) {
    const y = Number(bucketKey);
    if (!Number.isFinite(y) || y > now.getFullYear()) return null;
    return { mode: "year", offset: y - now.getFullYear(), hint: "点击查看该年明细" };
  }

  if (periodMode === "year" || (periodMode === "lifetime" && !lifetimeByYear)) {
    const [yStr, mStr] = bucketKey.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    if (!Number.isFinite(y) || !Number.isFinite(m)) return null;
    const monthDiff = (y - now.getFullYear()) * 12 + (m - 1 - now.getMonth());
    if (monthDiff > 0) return null;
    return { mode: "month", offset: monthDiff, hint: "点击查看该月明细" };
  }

  if (periodMode === "month" || periodMode === "week") {
    const [yStr, mStr, dStr] = bucketKey.split("-");
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
      return null;
    }
    const target = new Date(y, m - 1, d);
    const dayDiff = Math.round(
      (target.getTime() - now.getTime()) / (24 * 3600 * 1000)
    );
    if (dayDiff > 0) return null;
    return { mode: "day", offset: dayDiff, hint: "点击查看当日明细" };
  }

  return null;
}

export function StatsView({
  games,
  nsfwBlur,
  initialPeriod = "month",
  onSelectGame,
}: StatsViewProps) {
  const [sessions, setSessions] = useState<PlaySession[]>([]);
  const [periodMode, setPeriodMode] = useState<StatsPeriodMode>(initialPeriod);
  const [offset, setOffset] = useState(0); // 0 = 当前日/周/月/年，-1 = 上一日/周/月/年
  const [showAllPeriodGames, setShowAllPeriodGames] = useState(false);

  useEffect(() => {
    setPeriodMode(initialPeriod);
    setOffset(0);
    setShowAllPeriodGames(false);
  }, [initialPeriod]);

  useEffect(() => {
    api
      .listAllPlaySessions()
      .then(setSessions)
      .catch(() => setSessions([]));
  }, [games]);

  const gameMap = useMemo(() => {
    const map = new Map<string, Game>();
    for (const g of games) map.set(g.id, g);
    return map;
  }, [games]);

  // 计算当前选中周期的范围、柱状图数据与游戏排行
  const periodStats = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);

    let start: Date = new Date(0);
    let end: Date = new Date(8640000000000000);
    let titleLabel = "";
    let buckets: { key: string; label: string; subLabel: string; seconds: number }[] = [];
    let lifetimeByYear = false;

    if (periodMode === "lifetime") {
      const validDates = sessions
        .map((s) => new Date(s.startedAt))
        .filter((d) => !Number.isNaN(d.getTime()));

      const yearsSet = new Set(validDates.map((d) => d.getFullYear()));
      if (yearsSet.size >= 2) {
        lifetimeByYear = true;
        const minYear = Math.min(...yearsSet);
        const maxYear = Math.max(now.getFullYear(), ...yearsSet);
        titleLabel = `${minYear}年 — ${maxYear}年 生涯总览`;
        for (let y = minYear; y <= maxYear; y++) {
          buckets.push({
            key: `${y}`,
            label: `${y}年`,
            subLabel: `${y}年`,
            seconds: 0,
          });
        }
      } else {
        const targetYear =
          validDates.length > 0 ? validDates[0].getFullYear() : now.getFullYear();
        titleLabel =
          validDates.length > 0
            ? `${targetYear}年 — 至今 生涯总览`
            : "生涯总览";
        for (let m = 0; m < 12; m++) {
          buckets.push({
            key: `${targetYear}-${String(m + 1).padStart(2, "0")}`,
            label: `${m + 1}月`,
            subLabel: `${targetYear}年${m + 1}月`,
            seconds: 0,
          });
        }
      }
    } else if (periodMode === "day") {
      start = new Date(now);
      start.setDate(now.getDate() + offset);
      end = new Date(start);
      end.setDate(start.getDate() + 1);

      const weekday = SUNDAY_FIRST_WEEKDAYS[start.getDay()];
      titleLabel = `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日 (${weekday})`;

      for (let h = 0; h < 24; h++) {
        const hh = String(h).padStart(2, "0");
        const nextHh = String(h + 1).padStart(2, "0");
        buckets.push({
          key: `h-${hh}`,
          label: hh,
          subLabel: `${hh}:00 - ${nextHh}:00`,
          seconds: 0,
        });
      }
    } else if (periodMode === "week") {
      start = getMonday(now);
      start.setDate(start.getDate() + offset * 7);
      end = new Date(start);
      end.setDate(start.getDate() + 7);

      const endInclusive = new Date(end);
      endInclusive.setDate(end.getDate() - 1);
      titleLabel = `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日 — ${
        endInclusive.getMonth() + 1
      }月${endInclusive.getDate()}日`;

      for (let i = 0; i < 7; i++) {
        const cur = new Date(start);
        cur.setDate(start.getDate() + i);
        buckets.push({
          key: toLocalDateKey(cur),
          label: WEEKDAY_LABELS[i],
          subLabel: `${cur.getMonth() + 1}/${cur.getDate()}`,
          seconds: 0,
        });
      }
    } else if (periodMode === "month") {
      start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
      const daysInMonth = Math.round(
        (end.getTime() - start.getTime()) / (24 * 3600 * 1000)
      );
      titleLabel = `${start.getFullYear()}年 ${start.getMonth() + 1}月`;

      for (let d = 1; d <= daysInMonth; d++) {
        const cur = new Date(start.getFullYear(), start.getMonth(), d);
        buckets.push({
          key: toLocalDateKey(cur),
          label: `${d}`,
          subLabel: `${start.getMonth() + 1}月${d}日`,
          seconds: 0,
        });
      }
    } else {
      const targetYear = now.getFullYear() + offset;
      start = new Date(targetYear, 0, 1);
      end = new Date(targetYear + 1, 0, 1);
      titleLabel = `${targetYear}年`;

      for (let m = 0; m < 12; m++) {
        buckets.push({
          key: `${targetYear}-${String(m + 1).padStart(2, "0")}`,
          label: `${m + 1}月`,
          subLabel: `${targetYear}年${m + 1}月`,
          seconds: 0,
        });
      }
    }

    const bucketIndex = new Map<string, number>();
    buckets.forEach((b, i) => bucketIndex.set(b.key, i));

    const perGameSeconds = new Map<string, number>();
    const activeDaySet = new Set<string>();
    let totalPeriodSeconds = 0;
    let sessionCount = 0;

    if (periodMode === "lifetime") {
      for (const s of sessions) {
        const dt = new Date(s.startedAt);
        if (Number.isNaN(dt.getTime())) continue;
        const dayKey = toLocalDateKey(dt);
        const bKey = lifetimeByYear ? String(dt.getFullYear()) : dayKey.slice(0, 7);
        const idx = bucketIndex.get(bKey);
        if (idx !== undefined) {
          buckets[idx].seconds += s.durationSeconds;
        }
        sessionCount += 1;
        activeDaySet.add(dayKey);
      }
      // 生涯总时长与作品排行直接以全库累计时长为准，涵盖全部历史记录
      totalPeriodSeconds = games.reduce((sum, g) => sum + g.playTimeSeconds, 0);
      for (const g of games) {
        if (g.playTimeSeconds > 0) {
          perGameSeconds.set(g.id, g.playTimeSeconds);
        }
      }
    } else if (periodMode === "day") {
      const dayStartMs = start.getTime();
      const dayEndMs = end.getTime();

      for (const s of sessions) {
        const sStartMs = new Date(s.startedAt).getTime();
        if (Number.isNaN(sStartMs) || s.durationSeconds <= 0) continue;
        const sEndMs = sStartMs + s.durationSeconds * 1000;
        const clipStart = Math.max(sStartMs, dayStartMs);
        const clipEnd = Math.min(sEndMs, dayEndMs);
        if (clipEnd <= clipStart) continue;

        const overlapSec = Math.round((clipEnd - clipStart) / 1000);
        if (overlapSec <= 0) continue;

        totalPeriodSeconds += overlapSec;
        sessionCount += 1;
        perGameSeconds.set(
          s.gameId,
          (perGameSeconds.get(s.gameId) ?? 0) + overlapSec
        );

        // 按小时精准拆分（支持跨小时与熬夜跨零点）
        let cursor = clipStart;
        while (cursor < clipEnd) {
          const hourIdx = Math.min(
            23,
            Math.max(0, Math.floor((cursor - dayStartMs) / 3600000))
          );
          const nextHourMs = dayStartMs + (hourIdx + 1) * 3600000;
          const segEnd = Math.min(clipEnd, nextHourMs);
          const segSec = Math.round((segEnd - cursor) / 1000);
          if (segSec > 0) {
            buckets[hourIdx].seconds += segSec;
          }
          cursor = segEnd;
        }
      }
    } else {
      for (const s of sessions) {
        const dt = new Date(s.startedAt);
        if (Number.isNaN(dt.getTime())) continue;
        if (dt < start || dt >= end) continue;

        const dayKey = toLocalDateKey(dt);
        const bKey = periodMode === "year" ? dayKey.slice(0, 7) : dayKey;
        const idx = bucketIndex.get(bKey);
        if (idx !== undefined) {
          buckets[idx].seconds += s.durationSeconds;
        }
        totalPeriodSeconds += s.durationSeconds;
        sessionCount += 1;
        activeDaySet.add(dayKey);
        perGameSeconds.set(
          s.gameId,
          (perGameSeconds.get(s.gameId) ?? 0) + s.durationSeconds
        );
      }
    }

    const maxBucketSeconds = Math.max(
      1,
      ...buckets.map((b) => b.seconds)
    );
    const peakBucket = buckets.reduce(
      (best, cur) => (cur.seconds > best.seconds ? cur : best),
      buckets[0]
    );

    const periodGames = [...perGameSeconds.entries()]
      .map(([gameId, seconds]) => ({
        game: gameMap.get(gameId),
        gameId,
        seconds,
      }))
      .filter((x): x is { game: Game; gameId: string; seconds: number } => Boolean(x.game))
      .sort((a, b) => b.seconds - a.seconds);

    const activeDays = activeDaySet.size;
    const avgPerActiveDay =
      activeDays > 0 ? Math.round(totalPeriodSeconds / activeDays) : 0;
    const avgPerSession =
      sessionCount > 0 ? Math.round(totalPeriodSeconds / sessionCount) : 0;

    return {
      titleLabel,
      buckets,
      maxBucketSeconds,
      peakBucket,
      totalPeriodSeconds,
      activeDays,
      avgPerActiveDay,
      sessionCount,
      avgPerSession,
      periodGames,
      lifetimeByYear,
    };
  }, [sessions, periodMode, offset, gameMap, games]);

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

  // 过去 26 周每日热力图
  const heatmapWeeks = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sessions) {
      const dt = new Date(s.startedAt);
      if (Number.isNaN(dt.getTime())) continue;
      const key = toLocalDateKey(dt);
      map.set(key, (map.get(key) ?? 0) + s.durationSeconds);
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const totalDays = 26 * 7;
    const start = new Date(today);
    start.setDate(today.getDate() - (totalDays - 1));

    const weeks: { date: string; seconds: number }[][] = [];
    for (let w = 0; w < 26; w++) {
      const col: { date: string; seconds: number }[] = [];
      for (let d = 0; d < 7; d++) {
        const cur = new Date(start);
        cur.setDate(start.getDate() + w * 7 + d);
        const key = toLocalDateKey(cur);
        col.push({ date: key, seconds: map.get(key) ?? 0 });
      }
      weeks.push(col);
    }
    return weeks;
  }, [sessions]);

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
            key={`${periodMode}-${offset}`}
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
                periodStats.lifetimeByYear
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
