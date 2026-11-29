import type React from "react";
import { useRef } from "react";
import { isReducedMotionActive } from "../motion";

interface TiltCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  /** 禁用 3D 倾角与反光（例如拖拽排序期间） */
  disabled?: boolean;
  /** 悬停最大倾角（度），默认 3.5 */
  hoverTilt?: number;
  /** 按下瞬间加深的最大倾角（度），默认 8.5 */
  pressTilt?: number;
  /** 悬停上浮像素，默认 5 */
  hoverLift?: number;
  /** 是否显示鼠标跟随柔光层，默认 true */
  glare?: boolean;
}

/**
 * 实体收藏卡手感容器：
 * - 悬停：轻度 3D 倾角 + 上浮 + 鼠标跟随柔和反光
 * - 按下：顺着点击位置明显加深倾角并微压，松手回弹
 */
export function TiltCard({
  children,
  className = "",
  disabled = false,
  hoverTilt = 3.5,
  pressTilt = 8.5,
  hoverLift = 5,
  glare = true,
  onMouseMove,
  onMouseLeave,
  onPointerDown,
  onPointerUp,
  onPointerCancel,
  ...rest
}: TiltCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const pointerRatioRef = useRef({ px: 0.5, py: 0.5 });
  const pressedRef = useRef(false);

  function applyTransform(pressed: boolean) {
    if (disabled || isReducedMotionActive()) return;
    const el = cardRef.current;
    if (!el) return;
    const { px, py } = pointerRatioRef.current;
    const maxAngle = pressed ? pressTilt : hoverTilt;
    // 如果刚好点在正中间，也给一个轻度的正向俯仰角，确保按下总有倾角加深感
    const dx = px - 0.5;
    const dy = 0.5 - py;
    const isNearCenter = Math.hypot(dx, dy) < 0.08;
    const rotateY = (isNearCenter && pressed ? 0.25 : dx * 2) * maxAngle;
    const rotateX = (isNearCenter && pressed ? -0.35 : dy * 2) * maxAngle;
    const lift = pressed ? Math.max(0, hoverLift - 4) : hoverLift;
    const scale = pressed ? 0.975 : 1;

    el.style.setProperty("--mx", `${(px * 100).toFixed(1)}%`);
    el.style.setProperty("--my", `${(py * 100).toFixed(1)}%`);
    el.style.setProperty("--glare-opacity", pressed ? "0.22" : "0.14");
    el.style.transform = `perspective(900px) translateY(-${lift}px) scale(${scale}) rotateX(${rotateX.toFixed(
      2
    )}deg) rotateY(${rotateY.toFixed(2)}deg)`;
  }

  function handleMouseMove(e: React.MouseEvent<HTMLDivElement>) {
    if (!disabled && !isReducedMotionActive()) {
      const el = cardRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        pointerRatioRef.current = {
          px: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
          py: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
        };
        applyTransform(pressedRef.current);
      }
    }
    onMouseMove?.(e);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (!disabled && e.button === 0 && !isReducedMotionActive()) {
      const el = cardRef.current;
      if (el) {
        const rect = el.getBoundingClientRect();
        pointerRatioRef.current = {
          px: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
          py: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
        };
      }
      pressedRef.current = true;
      applyTransform(true);
    }
    onPointerDown?.(e);
  }

  function handlePointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (pressedRef.current) {
      pressedRef.current = false;
      applyTransform(false);
    }
    onPointerUp?.(e);
  }

  function handlePointerCancel(e: React.PointerEvent<HTMLDivElement>) {
    pressedRef.current = false;
    if (cardRef.current) cardRef.current.style.transform = "";
    onPointerCancel?.(e);
  }

  function handleMouseLeave(e: React.MouseEvent<HTMLDivElement>) {
    pressedRef.current = false;
    if (cardRef.current) {
      cardRef.current.style.transform = "";
      cardRef.current.style.setProperty("--glare-opacity", "0.14");
    }
    onMouseLeave?.(e);
  }

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      className={`will-change-transform transition-[transform,border-color,box-shadow] duration-200 ease-out ${className}`}
      style={disabled ? { transform: "none" } : undefined}
      {...rest}
    >
      {children}
      {glare && !disabled && (
        <div
          className="pointer-events-none absolute inset-0 z-30 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
          style={{
            background:
              "radial-gradient(240px circle at var(--mx, 50%) var(--my, 35%), rgba(255,255,255,var(--glare-opacity, 0.14)), transparent 70%)",
          }}
        />
      )}
    </div>
  );
}
