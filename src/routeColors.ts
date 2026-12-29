import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./api";

export interface RouteColorPreset {
  id: string;
  label: string;
  swatchHex: string;
  lineColor: string;
  dotColor: string;
  glowColor: string;
  badgeClass: string;
  headerBgClass: string;
}

/**
 * 10 种 Galgame 主角经典发色预设（5×2 工整排布，兼顾深色与樱雪浅色主题可读性）
 */
export const ROUTE_COLOR_PRESETS: RouteColorPreset[] = [
  {
    id: "black",
    label: "墨黑",
    swatchHex: "#3f4656",
    lineColor: "rgba(113, 124, 150, 0.55)",
    dotColor: "#64748b",
    glowColor: "rgba(100, 116, 139, 0.28)",
    badgeClass: "border-slate-500/45 bg-slate-500/20 text-route-black",
    headerBgClass: "border-slate-500/35 bg-slate-500/12 text-route-black",
  },
  {
    id: "silver",
    label: "银白",
    swatchHex: "#cbd5e1",
    lineColor: "rgba(203, 213, 225, 0.55)",
    dotColor: "#cbd5e1",
    glowColor: "rgba(226, 232, 240, 0.28)",
    badgeClass: "border-zinc-400/45 bg-zinc-400/15 text-route-silver",
    headerBgClass: "border-zinc-400/35 bg-zinc-400/12 text-route-silver",
  },
  {
    id: "gold",
    label: "琥珀金",
    swatchHex: "#f59e0b",
    lineColor: "rgba(245, 158, 11, 0.52)",
    dotColor: "#f59e0b",
    glowColor: "rgba(245, 158, 11, 0.28)",
    badgeClass: "border-amber-500/40 bg-amber-500/15 text-route-gold",
    headerBgClass: "border-amber-500/35 bg-amber-500/12 text-route-gold",
  },
  {
    id: "brown",
    label: "栗棕",
    swatchHex: "#a86b43",
    lineColor: "rgba(180, 116, 74, 0.52)",
    dotColor: "#b4744a",
    glowColor: "rgba(180, 116, 74, 0.28)",
    badgeClass: "border-orange-700/45 bg-orange-800/20 text-route-brown",
    headerBgClass: "border-orange-700/40 bg-orange-800/15 text-route-brown",
  },
  {
    id: "orange",
    label: "暖橘",
    swatchHex: "#fb923c",
    lineColor: "rgba(251, 146, 60, 0.52)",
    dotColor: "#fb923c",
    glowColor: "rgba(251, 146, 60, 0.28)",
    badgeClass: "border-orange-500/40 bg-orange-500/15 text-route-orange",
    headerBgClass: "border-orange-500/35 bg-orange-500/12 text-route-orange",
  },
  {
    id: "pink",
    label: "樱粉",
    swatchHex: "#f472b6",
    lineColor: "rgba(244, 114, 182, 0.52)",
    dotColor: "#f472b6",
    glowColor: "rgba(244, 114, 182, 0.28)",
    badgeClass: "border-pink-500/40 bg-pink-500/15 text-route-pink",
    headerBgClass: "border-pink-500/35 bg-pink-500/12 text-route-pink",
  },
  {
    id: "crimson",
    label: "绯红",
    swatchHex: "#f43f5e",
    lineColor: "rgba(244, 63, 94, 0.52)",
    dotColor: "#f43f5e",
    glowColor: "rgba(244, 63, 94, 0.28)",
    badgeClass: "border-rose-500/40 bg-rose-500/15 text-route-crimson",
    headerBgClass: "border-rose-500/35 bg-rose-500/12 text-route-crimson",
  },
  {
    id: "violet",
    label: "星紫",
    swatchHex: "#a78bfa",
    lineColor: "rgba(167, 139, 250, 0.52)",
    dotColor: "#a78bfa",
    glowColor: "rgba(167, 139, 250, 0.28)",
    badgeClass: "border-violet-500/40 bg-violet-500/15 text-route-violet",
    headerBgClass: "border-violet-500/35 bg-violet-500/12 text-route-violet",
  },
  {
    id: "sky",
    label: "天蓝",
    swatchHex: "#38bdf8",
    lineColor: "rgba(56, 189, 248, 0.52)",
    dotColor: "#38bdf8",
    glowColor: "rgba(56, 189, 248, 0.28)",
    badgeClass: "border-sky-500/40 bg-sky-500/15 text-route-sky",
    headerBgClass: "border-sky-500/35 bg-sky-500/12 text-route-sky",
  },
  {
    id: "emerald",
    label: "翠绿",
    swatchHex: "#34d399",
    lineColor: "rgba(52, 211, 153, 0.52)",
    dotColor: "#34d399",
    glowColor: "rgba(52, 211, 153, 0.28)",
    badgeClass: "border-emerald-500/40 bg-emerald-500/15 text-route-emerald",
    headerBgClass: "border-emerald-500/35 bg-emerald-500/12 text-route-emerald",
  },
];

const PRESET_MAP = new Map(ROUTE_COLOR_PRESETS.map((p) => [p.id, p]));
const DEFAULT_PRESET = PRESET_MAP.get("sky")!;

// --- 全局轻量响应式 Store（跨组件、跨窗口实时同步） ---
let routeColorMap: Record<string, string> = {};
let initialized = false;
const listeners = new Set<() => void>();

function notifyAll() {
  listeners.forEach((fn) => fn());
}

function ensureInitialized() {
  if (initialized) return;
  initialized = true;
  void api
    .getRouteColors()
    .then((data) => {
      if (data && typeof data === "object") {
        routeColorMap = data;
        notifyAll();
      }
    })
    .catch(() => {});

  try {
    void listen<Record<string, string>>("route-colors-updated", (ev) => {
      if (ev.payload && typeof ev.payload === "object") {
        routeColorMap = ev.payload;
        notifyAll();
      }
    });
  } catch {
    // 非 Tauri 环境忽略
  }
}

export function routeColorKey(gameId: string, route: string): string {
  return `${gameId.trim()}::${route.trim()}`;
}

export function useRouteColors(): Record<string, string> {
  ensureInitialized();
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => routeColorMap
  );
}

export async function updateRouteColor(
  gameId: string,
  route: string,
  colorId: string
): Promise<void> {
  const key = routeColorKey(gameId, route);
  const next = { ...routeColorMap };
  if (!colorId) {
    delete next[key];
  } else {
    next[key] = colorId;
  }
  routeColorMap = next;
  notifyAll();
  try {
    const saved = await api.setRouteColor(gameId, route, colorId);
    if (saved && typeof saved === "object") {
      routeColorMap = saved;
      notifyAll();
    }
  } catch {
    // 忽略离线预览异常
  }
}

export function getRoutePresetById(id: string | undefined): RouteColorPreset {
  if (!id) return DEFAULT_PRESET;
  return PRESET_MAP.get(id) ?? DEFAULT_PRESET;
}

export function resolveRouteColorPreset(
  colors: Record<string, string>,
  gameId: string,
  route: string,
  fallbackIndex?: number
): RouteColorPreset {
  const savedId = colors[routeColorKey(gameId, route)];
  if (savedId && PRESET_MAP.has(savedId)) {
    return PRESET_MAP.get(savedId)!;
  }
  if (typeof fallbackIndex === "number") {
    const fallbackPalette = ["pink", "sky", "violet", "emerald", "gold", "crimson", "orange", "brown"];
    const pid = fallbackPalette[Math.abs(fallbackIndex) % fallbackPalette.length];
    return PRESET_MAP.get(pid) ?? DEFAULT_PRESET;
  }
  return DEFAULT_PRESET;
}
