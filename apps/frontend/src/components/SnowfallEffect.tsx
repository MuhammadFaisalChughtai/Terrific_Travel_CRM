import React, { useEffect, useRef, useState } from "react";
import { useThemeStore } from "../store/theme.store";

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  speedX: number;
  driftPhase: number;
  driftSpeed: number;
  opacity: number;
  rotation: number;
  rotationSpeed: number;
  variant: 0 | 1 | 2;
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

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener("resize", resize);

    const flakeCount = Math.min(75, Math.max(38, Math.floor(width / 22)));
    const createFlake = (randomY: boolean): Snowflake => {
      const radius = 3.5 + Math.random() * 5.5;
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -16 - Math.random() * 48,
        radius,
        speedY: 0.4 + Math.random() * 0.95,
        speedX: (Math.random() - 0.5) * 0.3,
        driftPhase: Math.random() * Math.PI * 2,
        driftSpeed: 0.008 + Math.random() * 0.014,
        opacity: isDark ? 0.35 + Math.random() * 0.5 : 0.42 + Math.random() * 0.43,
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.016,
        variant: (Math.floor(Math.random() * 3) as 0 | 1 | 2),
      };
    };

    const flakes: Snowflake[] = Array.from({ length: flakeCount }, () =>
      createFlake(true),
    );

    const drawSnowflake = (f: Snowflake) => {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.rotation);
      ctx.strokeStyle = isDark
        ? `rgba(255, 255, 255, ${f.opacity})`
        : `rgba(110, 168, 224, ${f.opacity})`;
      ctx.lineWidth = f.radius > 6.5 ? 1.2 : 0.95;
      ctx.lineCap = "round";

      const r = f.radius;
      const b1Pos = r * 0.52;
      const b1Len = r * 0.34;
      const b2Pos = r * 0.78;
      const b2Len = r * 0.22;

      for (let i = 0; i < 6; i++) {
        ctx.rotate(Math.PI / 3);
        // Main arm
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -r);

        // Primary V-branches
        ctx.moveTo(0, -b1Pos);
        ctx.lineTo(-b1Len * 0.72, -(b1Pos + b1Len * 0.72));
        ctx.moveTo(0, -b1Pos);
        ctx.lineTo(b1Len * 0.72, -(b1Pos + b1Len * 0.72));

        // Secondary tip V-branches on larger / detailed variants
        if (f.variant !== 0 && r > 5) {
          ctx.moveTo(0, -b2Pos);
          ctx.lineTo(-b2Len * 0.72, -(b2Pos + b2Len * 0.72));
          ctx.moveTo(0, -b2Pos);
          ctx.lineTo(b2Len * 0.72, -(b2Pos + b2Len * 0.72));
        }

        ctx.stroke();
      }

      // Delicate inner hexagon on variant 2 snowflakes
      if (f.variant === 2 && r > 5.5) {
        const hr = r * 0.28;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const angle = (Math.PI / 3) * i;
          const hx = Math.cos(angle) * hr;
          const hy = Math.sin(angle) * hr;
          if (i === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.stroke();
      }

      ctx.restore();
    };

    let animationId = 0;
    let lastTime = performance.now();

    const render = (now: number) => {
      animationId = window.requestAnimationFrame(render);
      if (document.hidden) {
        lastTime = now;
        return;
      }

      const dt = Math.min((now - lastTime) / 16.667, 2.5);
      lastTime = now;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.driftPhase += f.driftSpeed * dt;
        f.y += f.speedY * dt;
        f.x += (f.speedX + Math.sin(f.driftPhase) * 0.45) * dt;
        f.rotation += f.rotationSpeed * dt;

        if (f.y > height + 16) {
          flakes[i] = createFlake(false);
          continue;
        }
        if (f.x > width + 16) f.x = -14;
        if (f.x < -16) f.x = width + 14;

        drawSnowflake(f);
      }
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
