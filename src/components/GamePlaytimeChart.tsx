import { useMemo, useState } from "react";
import { BarChart3, ChevronLeft, ChevronRight } from "lucide-react";
import { formatPlayTime } from "../api";
import type { PlaySession, StatsPeriodMode } from "../types";
import { RippleButton } from "./RippleButton";

interface GamePlaytimeChartProps {
  sessions: PlaySession[];
  totalPlayTimeSeconds: number;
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
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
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

/**
 * 游戏详情页单作品游玩时长柱形图：
 * 支持日 / 周 / 月 / 年 / 全部（生涯）5 种尺度切换与周期翻页，
 * 视觉样式与全库统计页 StatsView 保持一致。
 */
export function GamePlaytimeChart({
  sessions,
  totalPlayTimeSeconds,
}: GamePlaytimeChartProps) {
  const [periodMode, setPeriodMode] = useState<StatsPeriodMode>("month");
  const [offset, setOffset] = useState(0);

  const stats = useMemo(() => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);

    let start: Date = new Date(0);
    let end: Date = new Date(8640000000000000);
    let titleLabel = "";
    const buckets: { key: string; label: string; subLabel: string; seconds: number }[] = [];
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
        titleLabel = `${minYear}年 — ${maxYear}年`;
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
        titleLabel = `${targetYear}年 全部记录`;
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
      titleLabel = `${start.getMonth() + 1}月${start.getDate()}日 — ${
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
      }
      totalPeriodSeconds = totalPlayTimeSeconds;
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
      }
    }

    const maxBucketSeconds = Math.max(1, ...buckets.map((b) => b.seconds));
    const hasAnyInPeriod = buckets.some((b) => b.seconds > 0);

    return {
      titleLabel,
      buckets,
      maxBucketSeconds,
      totalPeriodSeconds,
      sessionCount,
      hasAnyInPeriod,
      lifetimeByYear,
    };
  }, [sessions, periodMode, offset, totalPlayTimeSeconds]);

  function switchMode(mode: StatsPeriodMode) {
    setPeriodMode(mode);
    setOffset(0);
  }

  return (
    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/50 p-5 space-y-4">
      {/* 头部标题 + 尺度切换 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-fuchsia-400" />
          <h2 className="text-sm font-semibold text-zinc-200">
            游玩时长趋势
          </h2>
          <span className="text-xs text-zinc-500">
            · {periodMode === "lifetime" ? "累计" : "本期"}{" "}
            <span className="font-medium text-fuchsia-300">
              {formatPlayTime(stats.totalPeriodSeconds)}
            </span>
            {stats.sessionCount > 0 && `（${stats.sessionCount} 次）`}
          </span>
        </div>

        <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950/80 p-0.5 text-[11px] font-medium">
          {(
            [
              { id: "day", label: "日" },
              { id: "week", label: "周" },
              { id: "month", label: "月" },
              { id: "year", label: "年" },
              { id: "lifetime", label: "全部" },
            ] as const
          ).map((tab) => {
            const active = periodMode === tab.id;
            return (
              <RippleButton
                key={tab.id}
                type="button"
                onClick={() => switchMode(tab.id)}
                className={`rounded-lg px-2.5 py-1 transition-all duration-200 active:scale-[0.96] cursor-pointer ${
                  active
                    ? "bg-gradient-to-r from-fuchsia-500 to-indigo-500 text-white shadow-[0_0_12px_-3px_rgba(217,70,239,0.45)]"
                    : "text-zinc-400 hover:bg-zinc-800/70 hover:text-zinc-200"
                }`}
              >
                <span className="relative z-10">{tab.label}</span>
              </RippleButton>
            );
          })}
        </div>
      </div>

      {/* 周期翻页条 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {periodMode !== "lifetime" && (
            <button
              type="button"
              onClick={() => setOffset((o) => o - 1)}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950/80 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800 transition cursor-pointer"
              title="上一周期"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          )}
          <span className="min-w-28 text-center text-xs font-medium text-zinc-300">
            {stats.titleLabel}
          </span>
          {periodMode !== "lifetime" && (
            <button
              type="button"
              onClick={() => setOffset((o) => Math.min(0, o + 1))}
              disabled={offset >= 0}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950/80 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-800 transition disabled:opacity-30 cursor-pointer"
              title="下一周期"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
          {periodMode !== "lifetime" && offset !== 0 && (
            <button
              type="button"
              onClick={() => setOffset(0)}
              className="ml-1 rounded-lg border border-fuchsia-500/30 bg-fuchsia-500/10 px-2.5 py-0.5 text-[11px] text-fuchsia-300 hover:bg-fuchsia-500/20 transition cursor-pointer"
            >
              回到当前
            </button>
          )}
        </div>

        {!stats.hasAnyInPeriod && (
          <span className="text-[11px] text-zinc-500">当前周期暂无游玩记录</span>
        )}
      </div>

      {/* 交互式柱状图 */}
      <div className="rounded-xl border border-zinc-800/60 bg-zinc-950/50 px-4 pt-6 pb-3">
        <div
          key={`${periodMode}-${offset}`}
          className="flex h-40 items-end gap-1 sm:gap-1.5"
        >
          {stats.buckets.map((b, idx) => {
            const pct =
              b.seconds > 0
                ? Math.max(6, Math.round((b.seconds / stats.maxBucketSeconds) * 100))
                : 0;
            const compact = formatCompactHours(b.seconds);
            const drillTarget = resolveDrillDownTarget(
              periodMode,
              b.key,
              stats.lifetimeByYear
            );

            return (
              <div
                key={b.key}
                onClick={() => {
                  if (!drillTarget) return;
                  setPeriodMode(drillTarget.mode);
                  setOffset(drillTarget.offset);
                }}
                className={`group relative flex h-full flex-1 flex-col items-center justify-end ${
                  drillTarget ? "cursor-pointer" : ""
                }`}
              >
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

                {periodMode !== "month" && periodMode !== "day" && compact && (
                  <span className="mb-1 text-[10px] text-zinc-400">
                    {compact}
                  </span>
                )}

                <div className="flex w-full flex-1 items-end justify-center">
                  <div
                    className={`w-full max-w-9 rounded-t-md transition-all duration-300 ${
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

                <span
                  className={`mt-1.5 text-[10px] ${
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
    </div>
  );
}
