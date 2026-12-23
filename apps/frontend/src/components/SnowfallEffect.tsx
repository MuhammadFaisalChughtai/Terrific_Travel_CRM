import React, { useEffect, useRef, useState } from "react";
import { useThemeStore } from "../store/theme.store";

interface Snowflake {
  x: number;
  y: number;
  size: number;
  speedY: number;
  speedX: number;
  driftPhase: number;
  driftSpeed: number;
  opacity: number;
  spriteIdx: number;
}

/**
 * Active throughout December (month 11) and January 1–4 (month 0, date < 5).
 * Automatically turns off starting January 5th (00:00 local time).
 */
function isSnowSeason(now: Date = new Date()): boolean {
  const month = now.getMonth(); // 0 = Jan, 11 = Dec
  const day = now.getDate(); // 1..31
  return month === 11 || (month === 0 && day < 5);
}

/**
 * Pre-renders a crisp 6-arm crystal snowflake once onto a tiny offscreen canvas
 * so each animation frame only does a cheap drawImage() call.
 */
function createSnowflakeSprite(variant: number, isDark: boolean): HTMLCanvasElement {
  const spriteSize = 28;
  const offscreen = document.createElement("canvas");
  offscreen.width = spriteSize;
  offscreen.height = spriteSize;
  const sctx = offscreen.getContext("2d");
  if (!sctx) return offscreen;

  const cx = spriteSize / 2;
  const cy = spriteSize / 2;
  const r = 10.5;

  sctx.translate(cx, cy);
  sctx.strokeStyle = isDark ? "#ffffff" : "#6ea8e0";
  sctx.lineWidth = 1.4;
  sctx.lineCap = "round";

  const b1Pos = r * 0.52;
  const b1Len = r * 0.34;
  const b2Pos = r * 0.78;
  const b2Len = r * 0.22;

  sctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rot = (x: number, y: number): [number, number] => [
      x * cos - y * sin,
      x * sin + y * cos,
    ];

    // Main arm
    const [ex, ey] = rot(0, -r);
    sctx.moveTo(0, 0);
    sctx.lineTo(ex, ey);

    // Primary V-branches
    const [p1x, p1y] = rot(0, -b1Pos);
    const [l1x, l1y] = rot(-b1Len * 0.72, -(b1Pos + b1Len * 0.72));
    const [r1x, r1y] = rot(b1Len * 0.72, -(b1Pos + b1Len * 0.72));
    sctx.moveTo(p1x, p1y);
    sctx.lineTo(l1x, l1y);
    sctx.moveTo(p1x, p1y);
    sctx.lineTo(r1x, r1y);

    // Secondary tip V-branches on variants 1 & 2
    if (variant !== 0) {
      const [p2x, p2y] = rot(0, -b2Pos);
      const [l2x, l2y] = rot(-b2Len * 0.72, -(b2Pos + b2Len * 0.72));
      const [r2x, r2y] = rot(b2Len * 0.72, -(b2Pos + b2Len * 0.72));
      sctx.moveTo(p2x, p2y);
      sctx.lineTo(l2x, l2y);
      sctx.moveTo(p2x, p2y);
      sctx.lineTo(r2x, r2y);
    }
  }
  sctx.stroke();

  // Inner hexagon on variant 2
  if (variant === 2) {
    const hr = r * 0.28;
    sctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const angle = (Math.PI / 3) * i;
      const hx = Math.cos(angle) * hr;
      const hy = Math.sin(angle) * hr;
      if (i === 0) sctx.moveTo(hx, hy);
      else sctx.lineTo(hx, hy);
    }
    sctx.closePath();
    sctx.stroke();
  }

  return offscreen;
}

export const SnowfallEffect: React.FC = () => {
  const theme = useThemeStore((state) => state.theme);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [active, setActive] = useState<boolean>(() => isSnowSeason());

  // Re-check every 10 minutes so an open tab automatically stops on Jan 5th
  useEffect(() => {
    const interval = window.setInterval(() => {
      setActive(isSnowSeason());
    }, 10 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!active) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const isDark = theme === "dark";

    // Pre-render 3 snowflake sprites once (zero path drawing during animation)
    const sprites = [
      createSnowflakeSprite(0, isDark),
      createSnowflakeSprite(1, isDark),
      createSnowflakeSprite(2, isDark),
    ];

    let width = window.innerWidth;
    let height = window.innerHeight;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      // Use 1x pixel buffer for minimal GPU/memory overhead
      canvas.width = width;
      canvas.height = height;
    };

    resize();
    window.addEventListener("resize", resize, { passive: true });

    const flakeCount = Math.min(34, Math.max(20, Math.floor(width / 48)));
    const createFlake = (randomY: boolean): Snowflake => ({
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -20 - Math.random() * 40,
      size: 10 + Math.random() * 10,
      speedY: 0.45 + Math.random() * 0.85,
      speedX: (Math.random() - 0.5) * 0.28,
      driftPhase: Math.random() * Math.PI * 2,
      driftSpeed: 0.012 + Math.random() * 0.016,
      opacity: isDark ? 0.35 + Math.random() * 0.45 : 0.4 + Math.random() * 0.4,
      spriteIdx: Math.floor(Math.random() * sprites.length),
    });

    const flakes: Snowflake[] = Array.from({ length: flakeCount }, () =>
      createFlake(true),
    );

    let animationId = 0;
    let lastDrawTime = performance.now();
    const FRAME_INTERVAL = 1000 / 30; // Smooth 30fps cap for near-zero CPU usage

    const render = (now: number) => {
      animationId = window.requestAnimationFrame(render);
      if (document.hidden) {
        lastDrawTime = now;
        return;
      }

      const elapsed = now - lastDrawTime;
      if (elapsed < FRAME_INTERVAL) return;

      const dt = Math.min(elapsed / 16.667, 3);
      lastDrawTime = now - (elapsed % FRAME_INTERVAL);

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.driftPhase += f.driftSpeed * dt;
        f.y += f.speedY * dt;
        f.x += (f.speedX + Math.sin(f.driftPhase) * 0.4) * dt;

        if (f.y > height + 20) {
          flakes[i] = createFlake(false);
          continue;
        }
        if (f.x > width + 20) f.x = -16;
        if (f.x < -20) f.x = width + 16;

        ctx.globalAlpha = f.opacity;
        ctx.drawImage(sprites[f.spriteIdx], f.x, f.y, f.size, f.size);
      }
      ctx.globalAlpha = 1;
    };

    animationId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(animationId);
      window.removeEventListener("resize", resize);
    };
  }, [active, theme]);

  if (!active) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[9999] print:hidden"
    />
  );
};
