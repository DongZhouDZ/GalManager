import { useEffect, useState } from "react";
import { toLocalDateKey } from "./playtimeStats";

const MAX_TIMER_SLICE_MS = 15 * 60 * 1000; // 最多 15 分钟重校一次，兼顾省电与对抗休眠时钟漂移

function msUntilNextLocalMidnight(now: Date): number {
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    500
  );
  return Math.max(1000, nextMidnight.getTime() - now.getTime());
}

/**
 * 响应式追踪当前本地自然日（YYYY-MM-DD）：
 * - 在下一个本地零点自动触发更新，不依赖频繁轮询，也不会产生任何数据库查询；
 * - 监听窗口获得焦点与可见性变化（托盘恢复 / 切回前台 / 电脑休眠唤醒后立即校准）。
 */
export function useLocalDayKey(): string {
  const [dayKey, setDayKey] = useState(() => toLocalDateKey(new Date()));

  useEffect(() => {
    let timerId: number | null = null;

    const checkDay = () => {
      const latest = toLocalDateKey(new Date());
      setDayKey((prev) => (prev === latest ? prev : latest));
    };

    const scheduleNext = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      const remaining = msUntilNextLocalMidnight(new Date());
      const delay = Math.min(remaining, MAX_TIMER_SLICE_MS);
      timerId = window.setTimeout(() => {
        checkDay();
        scheduleNext();
      }, delay);
    };

    const handleResume = () => {
      if (document.visibilityState === "hidden") return;
      checkDay();
      scheduleNext();
    };

    checkDay();
    scheduleNext();
    window.addEventListener("focus", handleResume);
    document.addEventListener("visibilitychange", handleResume);

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      window.removeEventListener("focus", handleResume);
      document.removeEventListener("visibilitychange", handleResume);
    };
  }, []);

  return dayKey;
}
