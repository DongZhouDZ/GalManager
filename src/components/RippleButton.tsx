import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { isReducedMotionActive } from "../motion";

interface RippleWave {
  id: number;
  x: number;
  y: number;
  size: number;
}

/**
 * 方案 A + C 融合交互 Hook：
 * - 鼠标悬停：柔和微光跟随鼠标位置
 * - 点击瞬间：从点击坐标轻柔荡开一道半透明微光波纹
 */
export function useRipple() {
  const [waves, setWaves] = useState<RippleWave[]>([]);
  const [hovered, setHovered] = useState(false);
  const glowRef = useRef<HTMLSpanElement>(null);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      timersRef.current.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  const handleMouseMove = useCallback((e: React.MouseEvent<HTMLElement>) => {
    if (isReducedMotionActive()) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (glowRef.current) {
      glowRef.current.style.setProperty("--rx", `${x.toFixed(1)}px`);
      glowRef.current.style.setProperty("--ry", `${y.toFixed(1)}px`);
    }
    setHovered(true);
  }, []);

  const handleMouseLeave = useCallback(() => {
    setHovered(false);
  }, []);

  const triggerRipple = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || isReducedMotionActive()) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const maxRadius = Math.hypot(
      Math.max(x, rect.width - x),
      Math.max(y, rect.height - y)
    );
    const id = Date.now() + Math.random();
    setWaves((prev) => [...prev, { id, x, y, size: maxRadius * 2 }]);
    const timer = window.setTimeout(() => {
      setWaves((prev) => prev.filter((w) => w.id !== id));
    }, 460);
    timersRef.current.push(timer);
  }, []);

  const rippleLayer = (
    <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
      {/* 悬停鼠标跟随柔光 */}
      <span
        ref={glowRef}
        className={`absolute inset-0 transition-opacity duration-200 ${
          hovered ? "opacity-100" : "opacity-0"
        }`}
        style={{
          background:
            "radial-gradient(120px circle at var(--rx, 50%) var(--ry, 50%), rgba(244,114,182,0.18), rgba(167,139,250,0.09) 48%, transparent 75%)",
        }}
      />
      {/* 点击指尖微光波纹 */}
      {waves.map((w) => (
        <span
          key={w.id}
          className="animate-ripple-wave absolute rounded-full"
          style={{
            left: w.x,
            top: w.y,
            width: w.size,
            height: w.size,
            background:
              "radial-gradient(circle, rgba(244,114,182,0.45) 0%, rgba(167,139,250,0.22) 45%, transparent 72%)",
          }}
        />
      ))}
    </span>
  );

  return {
    triggerRipple,
    handleMouseMove,
    handleMouseLeave,
    rippleLayer,
  };
}

interface RippleButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
}

export function RippleButton({
  children,
  className = "",
  onPointerDown,
  onMouseMove,
  onMouseLeave,
  ...rest
}: RippleButtonProps) {
  const { triggerRipple, handleMouseMove, handleMouseLeave, rippleLayer } =
    useRipple();

  return (
    <button
      onPointerDown={(e) => {
        triggerRipple(e);
        onPointerDown?.(e);
      }}
      onMouseMove={(e) => {
        handleMouseMove(e);
        onMouseMove?.(e);
      }}
      onMouseLeave={(e) => {
        handleMouseLeave();
        onMouseLeave?.(e);
      }}
      className={`relative overflow-hidden ${className}`}
      {...rest}
    >
      {rippleLayer}
      {children}
    </button>
  );
}
