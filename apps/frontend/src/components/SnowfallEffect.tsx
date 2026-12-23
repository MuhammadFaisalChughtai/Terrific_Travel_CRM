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
  isCrystal: boolean;
  rotation: number;
  rotationSpeed: number;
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

    const flakeCount = Math.min(95, Math.max(45, Math.floor(width / 18)));
    const createFlake = (randomY: boolean): Snowflake => {
      const isCrystal = Math.random() < 0.22;
      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -12 - Math.random() * 40,
        radius: isCrystal ? 2.6 + Math.random() * 2.4 : 1.2 + Math.random() * 2.4,
        speedY: 0.45 + Math.random() * 1.15,
        speedX: (Math.random() - 0.5) * 0.35,
        driftPhase: Math.random() * Math.PI * 2,
        driftSpeed: 0.008 + Math.random() * 0.015,
        opacity: isDark ? 0.35 + Math.random() * 0.55 : 0.45 + Math.random() * 0.45,
        isCrystal,
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.015,
      };
    };

    const flakes: Snowflake[] = Array.from({ length: flakeCount }, () =>
      createFlake(true),
    );

    const drawCrystal = (f: Snowflake) => {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.rotation);
      ctx.strokeStyle = isDark
        ? `rgba(255, 255, 255, ${f.opacity})`
        : `rgba(125, 178, 228, ${f.opacity})`;
      ctx.lineWidth = 1;
      ctx.lineCap = "round";
      const r = f.radius;
      for (let i = 0; i < 6; i++) {
        ctx.rotate(Math.PI / 3);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -r);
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

        if (f.y > height + 12) {
          flakes[i] = createFlake(false);
          continue;
        }
        if (f.x > width + 12) f.x = -10;
        if (f.x < -12) f.x = width + 10;

        if (f.isCrystal) {
          drawCrystal(f);
        } else {
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fillStyle = isDark
            ? `rgba(255, 255, 255, ${f.opacity})`
            : `rgba(147, 197, 253, ${f.opacity})`;
          ctx.fill();

          if (!isDark) {
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.radius * 0.55, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, f.opacity + 0.25)})`;
            ctx.fill();
          }
        }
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
