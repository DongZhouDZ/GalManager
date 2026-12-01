import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, RotateCcw } from "lucide-react";
import {
  ROUTE_COLOR_PRESETS,
  resolveRouteColorPreset,
  routeColorKey,
  updateRouteColor,
  useRouteColors,
} from "../routeColors";

interface RouteColorPickerProps {
  gameId: string;
  route: string;
  fallbackIndex?: number;
  align?: "left" | "right";
  size?: "sm" | "md";
}

export function RouteColorPicker({
  gameId,
  route,
  fallbackIndex,
  align = "left",
  size = "sm",
}: RouteColorPickerProps) {
  const colors = useRouteColors();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const trimmedRoute = route.trim();
  const preset = resolveRouteColorPreset(
    colors,
    gameId,
    trimmedRoute,
    fallbackIndex
  );
  const customId = colors[routeColorKey(gameId, trimmedRoute)] || "";

  useLayoutEffect(() => {
    if (!open || !btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    const popW = 216;
    const popH = 148;
    const pad = 10;

    let left = align === "right" ? rect.right - popW : rect.left;
    left = Math.min(Math.max(pad, left), Math.max(pad, window.innerWidth - popW - pad));

    let top = rect.bottom + 8;
    if (top + popH > window.innerHeight - pad) {
      top = Math.max(pad, rect.top - popH - 8);
    }
    setPos({ left, top });
  }, [open, align]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        btnRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onScroll = () => setOpen(false);

    document.addEventListener("mousedown", onDocDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  if (!gameId || !trimmedRoute) return null;

  return (
    <div className="relative inline-flex items-center">
      <button
        ref={btnRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title={`点击自定义「${trimmedRoute}」的代表色（当前：${preset.label}）`}
        className={`inline-flex items-center justify-center rounded-full border border-white/25 transition hover:scale-110 cursor-pointer ${
          size === "sm" ? "h-3.5 w-3.5" : "h-5 w-5"
        }`}
        style={{
          backgroundColor: preset.swatchHex,
          boxShadow: `0 0 0 2px ${preset.glowColor}`,
        }}
      />

      {open &&
        pos &&
        createPortal(
          <div
            ref={popoverRef}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.stopPropagation()}
            style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
            className="fixed z-[200] w-[216px] rounded-2xl border border-zinc-700/80 bg-zinc-900/95 p-3 shadow-2xl shadow-black/50 backdrop-blur-xl"
          >
            <div className="mb-2 flex items-center justify-between">
              <span className="truncate max-w-[130px] text-[11px] font-medium text-zinc-300">
                路线代表色
              </span>
              {customId && (
                <button
                  type="button"
                  onClick={() => {
                    void updateRouteColor(gameId, trimmedRoute, "");
                    setOpen(false);
                  }}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition cursor-pointer"
                  title="恢复默认颜色"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  默认
                </button>
              )}
            </div>

            <div className="grid grid-cols-5 gap-2">
              {ROUTE_COLOR_PRESETS.map((item) => {
                const selected = customId
                  ? customId === item.id
                  : preset.id === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      void updateRouteColor(gameId, trimmedRoute, item.id);
                      setOpen(false);
                    }}
                    title={item.label}
                    className="group flex flex-col items-center gap-1 cursor-pointer"
                  >
                    <span
                      className={`flex h-6 w-6 items-center justify-center rounded-full border transition group-hover:scale-110 ${
                        selected
                          ? "border-white ring-2 ring-fuchsia-400/60"
                          : "border-white/20"
                      }`}
                      style={{ backgroundColor: item.swatchHex }}
                    >
                      {selected && (
                        <Check
                          className={`h-3 w-3 ${
                            item.id === "silver"
                              ? "text-zinc-900"
                              : "text-white"
                          }`}
                        />
                      )}
                    </span>
                    <span className="text-[9px] text-zinc-400 group-hover:text-zinc-200">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
