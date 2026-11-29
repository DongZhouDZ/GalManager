import type { Transition } from "motion/react";
import type { ResolvedThemeId, ThemeId } from "./types";

/** 克制且顺滑的标准缓动曲线（类 Apple / Linear） */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/** 高阻尼快弹簧：用于滑动胶囊、标签切换，干脆利落不乱晃 */
export const SPRING_SNAPPY: Transition = {
  type: "spring",
  stiffness: 520,
  damping: 38,
  mass: 0.8,
};

/** 轻柔弹簧：用于弹窗、底部悬浮栏、Toast */
export const SPRING_GENTLE: Transition = {
  type: "spring",
  stiffness: 380,
  damping: 32,
  mass: 0.9,
};

/** 页面/视图切入过渡 */
export const PAGE_TRANSITION: Transition = {
  duration: 0.18,
  ease: EASE_OUT,
};

/** 菜单/下拉框微缩弹出过渡 */
export const POPOVER_TRANSITION: Transition = {
  duration: 0.14,
  ease: EASE_OUT,
};

const REDUCED_MOTION_KEY = "galmanager.reducedMotion";

export function loadReducedMotion(): boolean {
  try {
    return localStorage.getItem(REDUCED_MOTION_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveReducedMotion(val: boolean): void {
  try {
    localStorage.setItem(REDUCED_MOTION_KEY, val ? "1" : "0");
  } catch {
    // ignore
  }
  document.documentElement.dataset.reducedMotion = val ? "true" : "false";
}

export function isReducedMotionActive(): boolean {
  if (document.documentElement.dataset.reducedMotion === "true") return true;
  if (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  ) {
    return true;
  }
  return false;
}

/**
 * 将主题 ID 解析为实际生效的 CSS 主题名；
 * 当选择 "system" 时，随系统深色/浅色模式自动映射到 slate / sakura。
 */
export function resolveEffectiveTheme(theme: ThemeId | string | undefined): ResolvedThemeId {
  if (theme === "sakura" || theme === "forest" || theme === "midnight" || theme === "slate") {
    return theme;
  }
  if (theme === "system") {
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-color-scheme: light)").matches
    ) {
      return "sakura";
    }
    return "slate";
  }
  return "slate";
}

/**
 * 使用 View Transitions API 从点击位置圆形扩散切换主题；
 * 不支持或开启精简动效时平滑降级为即时切换。
 */
export function applyThemeWithRipple(
  theme: ThemeId,
  origin?: { clientX: number; clientY: number }
): void {
  const effective = resolveEffectiveTheme(theme);
  const apply = () => {
    document.documentElement.dataset.theme = effective;
  };

  type DocWithVT = Document & {
    startViewTransition?: (cb: () => void) => { ready: Promise<void> };
  };
  const doc = document as DocWithVT;

  if (!doc.startViewTransition || !origin || isReducedMotionActive()) {
    apply();
    return;
  }

  const { clientX: x, clientY: y } = origin;
  const maxRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  );

  try {
    const transition = doc.startViewTransition(() => {
      apply();
    });
    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${maxRadius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 460,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            pseudoElement: "::view-transition-new(root)",
          }
        );
      })
      .catch(() => {
        // ignore animation cancellation
      });
  } catch {
    apply();
  }
}

/** 将游戏启动时间戳格式化为实时跳动的 HH:MM:SS（或 MM:SS） */
export function formatElapsedHMS(startedAt: string, nowMs: number): string {
  const startMs = new Date(startedAt).getTime();
  if (Number.isNaN(startMs)) return "00:00";
  const totalSec = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
