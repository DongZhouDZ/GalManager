import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, BarChart3, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { formatPlayTime } from "../api";
import {
  adjustOffsetForDayChange,
  computePeriodPlayStats,
  formatCompactHours,
  parseLocalDateKey,
  resolveDrillDownTarget,
} from "../playtimeStats";
import type { PlaySession, StatsPeriodMode } from "../types";
import { useLocalDayKey } from "../useLocalDayKey";

interface GamePlaytimeChartProps {
  sessions: PlaySession[];
  totalPlayTimeSeconds: number;
  error?: string | null;
  loading?: boolean;
  onRetry?: () => void;
}

/**
 * 游戏详情页单作品游玩时长柱形图：
 * 支持日 / 周 / 月 / 年 / 全部（生涯）5 种尺度切换与周期翻页，
 * 与全库统计页 StatsView 共用 src/playtimeStats.ts 统计内核。
 */
export function GamePlaytimeChart({
  sessions,
  totalPlayTimeSeconds,
  error = null,
  loading = false,
  onRetry,
}: GamePlaytimeChartProps) {
  const [periodMode, setPeriodMode] = useState<StatsPeriodMode>("month");
  const [offset, setOffset] = useState(0);
  const dayKey = useLocalDayKey();
  const prevDayKeyRef = useRef(dayKey);

  // 跨过本地零点或休眠唤醒跨天时：看当前周期自动滚到新一天，看历史周期则保持原日期不跳走
  useEffect(() => {
    const prevDay = prevDayKeyRef.current;
    if (prevDay !== dayKey) {
      prevDayKeyRef.current = dayKey;
      setOffset((o) => adjustOffsetForDayChange(periodMode, o, prevDay, dayKey));
    }
  }, [dayKey, periodMode]);

  const anchorDate = useMemo(
    () => parseLocalDateKey(dayKey) ?? new Date(),
    [dayKey]
  );

  const stats = useMemo(
    () =>
      computePeriodPlayStats({
        sessions,
        periodMode,
        offset,
        now: anchorDate,
        totalPlayTimeSeconds,
        compactTitle: true,
      }),
    [sessions, periodMode, offset, anchorDate, totalPlayTimeSeconds]
  );

  function switchMode(mode: StatsPeriodMode) {
    setPeriodMode(mode);
    setOffset(0);
  }

  return (
    <div className="rounded-2xl border border-line/80 bg-surface/50 p-5 space-y-4">
      {/* 头部标题 + 尺度切换 */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-link" />
          <h2 className="text-sm font-semibold text-heading">
            游玩时长趋势
          </h2>
          <span className="text-xs text-muted">
            · {periodMode === "lifetime" ? "累计" : "本期"}{" "}
            <span className="font-medium text-highlight">
              {formatPlayTime(stats.totalPeriodSeconds)}
            </span>
            {stats.sessionCount > 0 && `（${stats.sessionCount} 次）`}
          </span>
        </div>

        <div className="inline-flex rounded-xl border border-line bg-canvas/80 p-0.5 text-[11px] font-medium">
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
              <button
                key={tab.id}
                type="button"
                onClick={() => switchMode(tab.id)}
                className={`relative overflow-hidden rounded-lg px-2.5 py-1 transition-all duration-200 active:scale-[0.96] cursor-pointer ${
                  active
                    ? "bg-accent/20 text-selected"
                    : "text-secondary hover:bg-line/70 hover:text-heading"
                }`}
              >
                <span className="relative z-10">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-danger">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-danger" />
            <span className="truncate">{error}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              disabled={loading}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-danger hover:bg-rose-500/25 disabled:opacity-50 transition cursor-pointer"
            >
              <RefreshCw
                className={`h-3 w-3 ${loading ? "animate-spin" : ""}`}
              />
              重新加载
            </button>
          )}
        </div>
      )}

      {/* 周期翻页条 */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {periodMode !== "lifetime" && (
            <button
              type="button"
              onClick={() => setOffset((o) => o - 1)}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-canvas/80 text-body hover:border-edge hover:bg-line transition cursor-pointer"
              title="上一周期"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
          )}
          <span className="min-w-28 text-center text-xs font-medium text-body">
            {stats.titleLabel}
          </span>
          {periodMode !== "lifetime" && (
            <button
              type="button"
              onClick={() => setOffset((o) => Math.min(0, o + 1))}
              disabled={offset >= 0}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-canvas/80 text-body hover:border-edge hover:bg-line transition disabled:opacity-30 cursor-pointer"
              title="下一周期"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
          {periodMode !== "lifetime" && offset !== 0 && (
            <button
              type="button"
              onClick={() => setOffset(0)}
              className="ml-1 rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-0.5 text-[11px] text-highlight hover:bg-accent/20 transition cursor-pointer"
            >
              回到当前
            </button>
          )}
        </div>

        {!stats.hasAnyInPeriod && (
          <span className="text-[11px] text-muted">当前周期暂无游玩记录</span>
        )}
      </div>

      {/* 交互式柱状图 */}
      <div className="rounded-xl border border-line/60 bg-canvas/50 px-4 pt-6 pb-3">
        <div
          key={`${periodMode}-${offset}-${dayKey}`}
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
              stats.lifetimeByYear,
              anchorDate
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
                <div className="pointer-events-none absolute -top-11 z-20 hidden whitespace-nowrap rounded-lg border border-edge bg-surface px-2.5 py-1 text-center text-[11px] text-ink shadow-xl group-hover:block">
                  <div>
                    {b.subLabel}：{formatPlayTime(b.seconds)}
                  </div>
                  {drillTarget && (
                    <div className="text-[10px] text-highlight/90">
                      {drillTarget.hint}
                    </div>
                  )}
                </div>

                {periodMode !== "month" && periodMode !== "day" && compact && (
                  <span className="mb-1 text-[10px] text-secondary">
                    {compact}
                  </span>
                )}

                <div className="flex w-full flex-1 items-end justify-center">
                  <div
                    className={`w-full max-w-9 rounded-t-md transition-all duration-300 ${
                      b.seconds > 0
                        ? "animate-bar-grow bg-gradient-to-t from-companion via-accent to-link group-hover:brightness-125"
                        : "h-[3px] bg-line/80"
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
                    b.seconds > 0 ? "text-body font-medium" : "text-muted"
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
