import React, { useEffect, useRef } from 'react';
import { useFestiveAmbiance, FestiveIntensity } from '../../contexts/FestiveAmbianceContext';

interface SnowfallOverlayProps {
  intensity?: FestiveIntensity;
}

interface Snowflake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  driftAmp: number;
  driftFreq: number;
  phase: number;
  alpha: number;
  layer: 0 | 1 | 2;
}

export const SnowfallOverlay: React.FC<SnowfallOverlayProps> = ({ intensity: propIntensity }) => {
  const { isFestive, prefersReducedMotion, intensity: ctxIntensity } = useFestiveAmbiance();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeIntensity = propIntensity ?? ctxIntensity;

  useEffect(() => {
    if (!isFestive || prefersReducedMotion) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    window.addEventListener('resize', resize);

    // Full atmospheric snowfall (~35 flakes) on Landing/Home;
    // 80% reduction (~7 flakes) and 0.15 max opacity inside clinical & billing modules
    const isClinical = activeIntensity === 'clinical';
    const particleCount = isClinical ? 7 : 36;

    const createFlake = (randomY: boolean): Snowflake => {
      const layer = (Math.floor(Math.random() * 3) as 0 | 1 | 2);
      const radiusByLayer = [1.2 + Math.random() * 0.9, 2.0 + Math.random() * 1.1, 3.0 + Math.random() * 1.4];
      const speedByLayer = [0.35 + Math.random() * 0.25, 0.55 + Math.random() * 0.35, 0.8 + Math.random() * 0.45];
      const alphaByLayer = isClinical
        ? [0.09, 0.12, 0.15]
        : [0.32 + Math.random() * 0.18, 0.5 + Math.random() * 0.2, 0.68 + Math.random() * 0.22];

      return {
        x: Math.random() * width,
        y: randomY ? Math.random() * height : -10 - Math.random() * 40,
        radius: radiusByLayer[layer],
        speedY: isClinical ? speedByLayer[layer] * 0.65 : speedByLayer[layer],
        driftAmp: 0.25 + layer * 0.2 + Math.random() * 0.25,
        driftFreq: 0.004 + Math.random() * 0.006,
        phase: Math.random() * Math.PI * 2,
        alpha: alphaByLayer[layer],
        layer,
      };
    };

    const flakes: Snowflake[] = Array.from({ length: particleCount }, () => createFlake(true));

    let tick = 0;
    const render = () => {
      tick += 1;
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.speedY;
        f.x += Math.sin(tick * f.driftFreq + f.phase) * f.driftAmp;

        if (f.y > height + 12) {
          flakes[i] = createFlake(false);
          continue;
        }
        if (f.x < -12) f.x = width + 12;
        if (f.x > width + 12) f.x = -12;

        ctx.beginPath();
        const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius * 1.8);
        grad.addColorStop(0, `rgba(241, 248, 255, ${f.alpha})`);
        grad.addColorStop(0.55, `rgba(219, 234, 254, ${f.alpha * 0.65})`);
        grad.addColorStop(1, 'rgba(219, 234, 254, 0)');
        ctx.fillStyle = grad;
        ctx.arc(f.x, f.y, f.radius * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }

      animationFrameId = window.requestAnimationFrame(render);
    };

    animationFrameId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(animationFrameId);
      window.removeEventListener('resize', resize);
    };
  }, [isFestive, prefersReducedMotion, activeIntensity]);

  if (!isFestive || prefersReducedMotion) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 pointer-events-none z-[40] print:hidden"
    />
  );
};
