import type { Game, PlaySession, StatsPeriodMode } from "./types";

export const WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
export const SUNDAY_FIRST_WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export interface SessionDaySlice {
  sessionId: number;
  gameId: string;
  dayKey: string;
  year: number;
  month: number; // 0-based (0..11)
  day: number;
  startMs: number;
  endMs: number;
  seconds: number;
}

export interface PeriodBucket {
  key: string;
  label: string;
  subLabel: string;
  seconds: number;
}

export interface PeriodGameRank {
  game: Game;
  gameId: string;
  seconds: number;
}

export interface PeriodPlayStats {
  titleLabel: string;
  buckets: PeriodBucket[];
  maxBucketSeconds: number;
  peakBucket: PeriodBucket | undefined;
  totalPeriodSeconds: number;
  activeDays: number;
  avgPerActiveDay: number;
  sessionCount: number;
  avgPerSession: number;
  hasAnyInPeriod: boolean;
  periodGames: PeriodGameRank[];
  lifetimeByYear: boolean;
}

export interface QuickPlayStats {
  todaySeconds: number;
  weekSeconds: number;
  monthSeconds: number;
  lifetimeSeconds: number;
}

export interface HeatmapDay {
  date: string;
  seconds: number;
}

export interface DrillDownTarget {
  mode: StatsPeriodMode;
  offset: number;
  hint: string;
}

/** 将 Date 格式化为本地时区 YYYY-MM-DD */
export function toLocalDateKey(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** 解析 YYYY-MM-DD 为本地时区 00:00:00 的 Date */
export function parseLocalDateKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return dt;
}

/** 返回本地时区当天 00:00:00 */
export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

/** 返回本地时区所在周的周一 00:00:00 */
export function getLocalMonday(date: Date): Date {
  const day = date.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + diff,
    0,
    0,
    0,
    0
  );
}

/** 计算两个本地自然日之间相差的天数（免疫夏令时 23/25 小时偏移） */
export function diffLocalDays(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / 86_400_000);
}

/** 紧凑小时/分钟标签（用于柱状图顶部数值） */
export function formatCompactHours(seconds: number): string {
  if (seconds <= 0) return "";
  if (seconds < 3600) return `${Math.round(seconds / 60)}分`;
  return `${(seconds / 3600).toFixed(1)}时`;
}

/**
 * 将单条游玩记录按本地自然日切片，支持跨午夜、跨周、跨月、跨年。
 * 使用望远镜累计取整，确保各切片秒数之和严格等于原 durationSeconds。
 */
export function splitSessionByLocalDay(session: PlaySession): SessionDaySlice[] {
  const totalSeconds = Math.round(session.durationSeconds);
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return [];

  const startMs = new Date(session.startedAt).getTime();
  if (Number.isNaN(startMs)) return [];

  const endMs = startMs + totalSeconds * 1000;
  const slices: SessionDaySlice[] = [];

  let cursor = startMs;
  let prevCumSec = 0;

  while (cursor < endMs) {
    const curDate = new Date(cursor);
    const year = curDate.getFullYear();
    const month = curDate.getMonth();
    const day = curDate.getDate();
    const nextMidnightMs = new Date(year, month, day + 1, 0, 0, 0, 0).getTime();

    // 防御极端时间异常避免死循环
    const safeNextMs = nextMidnightMs > cursor ? nextMidnightMs : endMs;
    const segEndMs = Math.min(endMs, safeNextMs);
    const nextCumSec =
      segEndMs >= endMs
        ? totalSeconds
        : Math.round((segEndMs - startMs) / 1000);
    const segSec = Math.max(0, nextCumSec - prevCumSec);

    if (segSec > 0) {
      slices.push({
        sessionId: session.id,
        gameId: session.gameId,
        dayKey: toLocalDateKey(curDate),
        year,
        month,
        day,
        startMs: cursor,
        endMs: segEndMs,
        seconds: segSec,
      });
    }

    prevCumSec = nextCumSec;
    cursor = segEndMs;
  }

  return slices;
}

/**
 * 主页今日 / 本周 / 本月 / 生涯速览统计（均按本地自然日切片精准归属）
 */
export function computeQuickPlayStats(
  sessions: PlaySession[],
  games: Game[],
  nowInput?: Date
): QuickPlayStats {
  const todayStart = startOfLocalDay(nowInput ?? new Date());
  const todayEnd = new Date(
    todayStart.getFullYear(),
    todayStart.getMonth(),
    todayStart.getDate() + 1,
    0,
    0,
    0,
    0
  );
  const weekStart = getLocalMonday(todayStart);
  const weekEnd = new Date(
    weekStart.getFullYear(),
    weekStart.getMonth(),
    weekStart.getDate() + 7,
    0,
    0,
    0,
    0
  );
  const monthStart = new Date(todayStart.getFullYear(), todayStart.getMonth(), 1, 0, 0, 0, 0);
  const monthEnd = new Date(todayStart.getFullYear(), todayStart.getMonth() + 1, 1, 0, 0, 0, 0);

  const todayStartMs = todayStart.getTime();
  const todayEndMs = todayEnd.getTime();
  const weekStartMs = weekStart.getTime();
  const weekEndMs = weekEnd.getTime();
  const monthStartMs = monthStart.getTime();
  const monthEndMs = monthEnd.getTime();

  let todaySeconds = 0;
  let weekSeconds = 0;
  let monthSeconds = 0;

  for (const s of sessions) {
    for (const slice of splitSessionByLocalDay(s)) {
      if (slice.startMs >= todayStartMs && slice.startMs < todayEndMs) {
        todaySeconds += slice.seconds;
      }
      if (slice.startMs >= weekStartMs && slice.startMs < weekEndMs) {
        weekSeconds += slice.seconds;
      }
      if (slice.startMs >= monthStartMs && slice.startMs < monthEndMs) {
        monthSeconds += slice.seconds;
      }
    }
  }

  // 生涯总时长保持以全库已有累计时长为准，不覆盖历史累计值
  const lifetimeSeconds = games.reduce((sum, g) => sum + g.playTimeSeconds, 0);
  return { todaySeconds, weekSeconds, monthSeconds, lifetimeSeconds };
}

/**
 * 统一计算日 / 周 / 月 / 年 / 生涯周期统计，供全局统计页与单游戏趋势图共用。
 */
export function computePeriodPlayStats(options: {
  sessions: PlaySession[];
  periodMode: StatsPeriodMode;
  offset: number;
  now?: Date;
  games?: Game[];
  gameMap?: Map<string, Game>;
  totalPlayTimeSeconds?: number;
  compactTitle?: boolean;
}): PeriodPlayStats {
  const {
    sessions,
    periodMode,
    offset,
    games,
    gameMap,
    totalPlayTimeSeconds,
    compactTitle = false,
  } = options;
  const now = startOfLocalDay(options.now ?? new Date());

  const allSlices: SessionDaySlice[] = [];
  for (const s of sessions) {
    const slices = splitSessionByLocalDay(s);
    for (const sl of slices) allSlices.push(sl);
  }

  let start: Date = new Date(0);
  let end: Date = new Date(8_640_000_000_000_000);
  let titleLabel = "";
  const buckets: PeriodBucket[] = [];
  let lifetimeByYear = false;

  if (periodMode === "lifetime") {
    const yearsSet = new Set(allSlices.map((sl) => sl.year));
    if (yearsSet.size >= 2) {
      lifetimeByYear = true;
      const minYear = Math.min(...yearsSet);
      const maxYear = Math.max(now.getFullYear(), ...yearsSet);
      titleLabel = compactTitle
        ? `${minYear}年 — ${maxYear}年`
        : `${minYear}年 — ${maxYear}年 生涯总览`;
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
        yearsSet.size === 1 ? [...yearsSet][0] : now.getFullYear();
      titleLabel = compactTitle
        ? `${targetYear}年 全部记录`
        : yearsSet.size > 0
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
    start = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 0, 0, 0, 0);
    end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1, 0, 0, 0, 0);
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
    start = getLocalMonday(now);
    start.setDate(start.getDate() + offset * 7);
    end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7, 0, 0, 0, 0);

    const endInclusive = new Date(
      end.getFullYear(),
      end.getMonth(),
      end.getDate() - 1,
      0,
      0,
      0,
      0
    );
    titleLabel = compactTitle
      ? `${start.getMonth() + 1}月${start.getDate()}日 — ${endInclusive.getMonth() + 1}月${endInclusive.getDate()}日`
      : `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日 — ${endInclusive.getMonth() + 1}月${endInclusive.getDate()}日`;

    for (let i = 0; i < 7; i++) {
      const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 0, 0, 0, 0);
      buckets.push({
        key: toLocalDateKey(cur),
        label: WEEKDAY_LABELS[i],
        subLabel: `${cur.getMonth() + 1}/${cur.getDate()}`,
        seconds: 0,
      });
    }
  } else if (periodMode === "month") {
    start = new Date(now.getFullYear(), now.getMonth() + offset, 1, 0, 0, 0, 0);
    end = new Date(start.getFullYear(), start.getMonth() + 1, 1, 0, 0, 0, 0);
    const daysInMonth = diffLocalDays(start, end);
    titleLabel = `${start.getFullYear()}年 ${start.getMonth() + 1}月`;

    for (let d = 1; d <= daysInMonth; d++) {
      const cur = new Date(start.getFullYear(), start.getMonth(), d, 0, 0, 0, 0);
      buckets.push({
        key: toLocalDateKey(cur),
        label: `${d}`,
        subLabel: `${start.getMonth() + 1}月${d}日`,
        seconds: 0,
      });
    }
  } else {
    const targetYear = now.getFullYear() + offset;
    start = new Date(targetYear, 0, 1, 0, 0, 0, 0);
    end = new Date(targetYear + 1, 0, 1, 0, 0, 0, 0);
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
  const seenSessions = new Set<number>();
  let totalPeriodSeconds = 0;

  if (periodMode === "lifetime") {
    for (const sl of allSlices) {
      const bKey = lifetimeByYear ? String(sl.year) : sl.dayKey.slice(0, 7);
      const idx = bucketIndex.get(bKey);
      if (idx !== undefined) {
        buckets[idx].seconds += sl.seconds;
      }
      seenSessions.add(sl.sessionId);
      activeDaySet.add(sl.dayKey);
    }
    if (games) {
      // 生涯总时长与作品排行保留全库既有累计值，不重写历史累计
      totalPeriodSeconds = games.reduce((sum, g) => sum + g.playTimeSeconds, 0);
      for (const g of games) {
        if (g.playTimeSeconds > 0) {
          perGameSeconds.set(g.id, g.playTimeSeconds);
        }
      }
    } else if (totalPlayTimeSeconds !== undefined) {
      totalPeriodSeconds = totalPlayTimeSeconds;
    } else {
      totalPeriodSeconds = allSlices.reduce((sum, sl) => sum + sl.seconds, 0);
    }
  } else if (periodMode === "day") {
    const targetDayKey = toLocalDateKey(start);
    const dayYear = start.getFullYear();
    const dayMonth = start.getMonth();
    const dayDate = start.getDate();

    for (const sl of allSlices) {
      if (sl.dayKey !== targetDayKey) continue;
      totalPeriodSeconds += sl.seconds;
      seenSessions.add(sl.sessionId);
      activeDaySet.add(sl.dayKey);
      perGameSeconds.set(
        sl.gameId,
        (perGameSeconds.get(sl.gameId) ?? 0) + sl.seconds
      );

      // 按本地小时精准分配，并使用望远镜取整保证 24 小时之和严格等于 sl.seconds
      let cursor = sl.startMs;
      let prevCum = 0;
      const sliceSpanMs = Math.max(1, sl.endMs - sl.startMs);
      while (cursor < sl.endMs) {
        const curDt = new Date(cursor);
        const hourIdx = Math.min(23, Math.max(0, curDt.getHours()));
        const nextHourMs = new Date(
          dayYear,
          dayMonth,
          dayDate,
          hourIdx + 1,
          0,
          0,
          0
        ).getTime();
        const segEnd = Math.min(sl.endMs, nextHourMs > cursor ? nextHourMs : sl.endMs);
        const nextCum =
          segEnd >= sl.endMs
            ? sl.seconds
            : Math.round(((segEnd - sl.startMs) / sliceSpanMs) * sl.seconds);
        const segSec = Math.max(0, nextCum - prevCum);
        if (segSec > 0) {
          buckets[hourIdx].seconds += segSec;
        }
        prevCum = nextCum;
        cursor = segEnd;
      }
    }
  } else {
    const startMs = start.getTime();
    const endMs = end.getTime();

    for (const sl of allSlices) {
      if (sl.startMs < startMs || sl.startMs >= endMs) continue;
      const bKey = periodMode === "year" ? sl.dayKey.slice(0, 7) : sl.dayKey;
      const idx = bucketIndex.get(bKey);
      if (idx !== undefined) {
        buckets[idx].seconds += sl.seconds;
      }
      totalPeriodSeconds += sl.seconds;
      seenSessions.add(sl.sessionId);
      activeDaySet.add(sl.dayKey);
      perGameSeconds.set(
        sl.gameId,
        (perGameSeconds.get(sl.gameId) ?? 0) + sl.seconds
      );
    }
  }

  const maxBucketSeconds = Math.max(1, ...buckets.map((b) => b.seconds));
  const peakBucket = buckets.reduce<PeriodBucket | undefined>(
    (best, cur) => (!best || cur.seconds > best.seconds ? cur : best),
    buckets[0]
  );

  const resolvedGameMap =
    gameMap ??
    (games ? new Map<string, Game>(games.map((g) => [g.id, g])) : undefined);

  const periodGames: PeriodGameRank[] = resolvedGameMap
    ? [...perGameSeconds.entries()]
        .map(([gameId, seconds]) => ({
          game: resolvedGameMap.get(gameId),
          gameId,
          seconds,
        }))
        .filter((x): x is PeriodGameRank => Boolean(x.game))
        .sort((a, b) => b.seconds - a.seconds)
    : [];

  const sessionCount = seenSessions.size;
  const activeDays = activeDaySet.size;
  const avgPerActiveDay =
    activeDays > 0 ? Math.round(totalPeriodSeconds / activeDays) : 0;
  const avgPerSession =
    sessionCount > 0 ? Math.round(totalPeriodSeconds / sessionCount) : 0;
  const hasAnyInPeriod = buckets.some((b) => b.seconds > 0);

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
    hasAnyInPeriod,
    periodGames,
    lifetimeByYear,
  };
}

/** 过去 N 周每日游玩热力图（按本地自然日切片精准汇总） */
export function computeHeatmapWeeks(
  sessions: PlaySession[],
  weeksCount = 26,
  nowInput?: Date
): HeatmapDay[][] {
  const map = new Map<string, number>();
  for (const s of sessions) {
    for (const sl of splitSessionByLocalDay(s)) {
      map.set(sl.dayKey, (map.get(sl.dayKey) ?? 0) + sl.seconds);
    }
  }

  const today = startOfLocalDay(nowInput ?? new Date());
  const totalDays = weeksCount * 7;
  const start = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - (totalDays - 1),
    0,
    0,
    0,
    0
  );

  const weeks: HeatmapDay[][] = [];
  for (let w = 0; w < weeksCount; w++) {
    const col: HeatmapDay[] = [];
    for (let d = 0; d < 7; d++) {
      const cur = new Date(
        start.getFullYear(),
        start.getMonth(),
        start.getDate() + w * 7 + d,
        0,
        0,
        0,
        0
      );
      const key = toLocalDateKey(cur);
      col.push({ date: key, seconds: map.get(key) ?? 0 });
    }
    weeks.push(col);
  }
  return weeks;
}

/** 点击柱条下钻目标计算 */
export function resolveDrillDownTarget(
  periodMode: StatsPeriodMode,
  bucketKey: string,
  lifetimeByYear: boolean,
  nowInput?: Date
): DrillDownTarget | null {
  const now = startOfLocalDay(nowInput ?? new Date());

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
    const target = parseLocalDateKey(bucketKey);
    if (!target) return null;
    const dayDiff = diffLocalDays(now, target);
    if (dayDiff > 0) return null;
    return { mode: "day", offset: dayDiff, hint: "点击查看当日明细" };
  }

  return null;
}

/**
 * 跨过本地零点（或休眠唤醒跨天）后，保持用户正在查看的历史周期不被强行跳走：
 * - offset === 0（当前周期）保持 0，自动跟随进入新的一天/周/月/年；
 * - offset < 0（历史周期）按周期跨度补偿偏移量，继续锚定原历史周期。
 */
export function adjustOffsetForDayChange(
  periodMode: StatsPeriodMode,
  prevOffset: number,
  prevDayKey: string,
  nextDayKey: string
): number {
  if (prevOffset >= 0 || periodMode === "lifetime" || prevDayKey === nextDayKey) {
    return prevOffset;
  }
  const prevDate = parseLocalDateKey(prevDayKey);
  const nextDate = parseLocalDateKey(nextDayKey);
  if (!prevDate || !nextDate) return prevOffset;

  let delta = 0;
  if (periodMode === "day") {
    delta = diffLocalDays(prevDate, nextDate);
  } else if (periodMode === "week") {
    const prevMon = getLocalMonday(prevDate);
    const nextMon = getLocalMonday(nextDate);
    delta = Math.round(diffLocalDays(prevMon, nextMon) / 7);
  } else if (periodMode === "month") {
    delta =
      (nextDate.getFullYear() - prevDate.getFullYear()) * 12 +
      (nextDate.getMonth() - prevDate.getMonth());
  } else if (periodMode === "year") {
    delta = nextDate.getFullYear() - prevDate.getFullYear();
  }

  return Math.min(0, prevOffset - delta);
}
