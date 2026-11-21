import React, { useEffect, useRef } from 'react';
import { detectCurrentTheme } from './contrast';
import { liquidGlassEngine } from './engine';
import { useGlassQualityTier } from './qualityTier';
import type { MarketMood, ThemeAppearance } from './types';

export interface AmbientMistCanvasProps {
  theme?: ThemeAppearance;
  marketMood?: MarketMood;
  enabled?: boolean;
  className?: string;
}

interface MistBlob {
  baseX: number;
  baseY: number;
  radiusRatio: number;
  speedX: number;
  speedY: number;
  phase: number;
}

const MIST_BLOBS: readonly MistBlob[] = [
  { baseX: 0.22, baseY: 0.2, radiusRatio: 0.48, speedX: 0.09, speedY: 0.06, phase: 0.2 },
  { baseX: 0.78, baseY: 0.26, radiusRatio: 0.44, speedX: -0.07, speedY: 0.08, phase: 1.9 },
  { baseX: 0.52, baseY: 0.76, radiusRatio: 0.52, speedX: 0.06, speedY: -0.05, phase: 3.4 },
  { baseX: 0.16, baseY: 0.78, radiusRatio: 0.4, speedX: 0.05, speedY: -0.07, phase: 4.8 },
];

function getBlobPalette(
  theme: ThemeAppearance,
  mood: MarketMood,
): [string, string, string, string] {
  if (theme === 'twilight') {
    const moodTint =
      mood === 'bullish'
        ? 'rgba(67, 184, 140, 0.08)'
        : mood === 'bearish'
          ? 'rgba(227, 107, 100, 0.07)'
          : mood === 'volatile'
            ? 'rgba(216, 155, 68, 0.07)'
            : 'rgba(91, 151, 214, 0.09)';
    return [
      'rgba(74, 104, 146, 0.14)',
      'rgba(104, 132, 170, 0.11)',
      'rgba(60, 82, 118, 0.14)',
      moodTint,
    ];
  }

  // Daylight Mist: strictly subtle (opacity <= 0.18), pale cool silver, warm pearl, mineral sky
  const moodTint =
    mood === 'bullish'
      ? 'rgba(21, 128, 91, 0.06)'
      : mood === 'bearish'
        ? 'rgba(201, 66, 59, 0.05)'
        : mood === 'volatile'
          ? 'rgba(183, 114, 27, 0.055)'
          : 'rgba(176, 204, 232, 0.12)';
  return [
    'rgba(255, 255, 255, 0.18)',
    'rgba(196, 214, 235, 0.16)',
    'rgba(212, 224, 238, 0.14)',
    moodTint,
  ];
}

/**
 * Ultra-lightweight 0.25x resolution Canvas2D drifting glass-refraction mist backdrop.
 * - Ultra tier: 4 slow-drifting refractive blobs rendered at 0.25x CSS size (~24fps),
 *   subtly responding to scroll momentum and market mood, auto-paused on document.hidden.
 * - Balanced tier: zero-CPU static CSS gradient mist fallback.
 * - Reduced tier (or enabled=false): completely disabled (renders null).
 */
export const AmbientMistCanvas: React.FC<AmbientMistCanvasProps> = ({
  theme,
  marketMood = 'neutral',
  enabled = true,
  className = '',
}) => {
  const { effectiveTier } = useGlassQualityTier();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const resolvedTheme = theme ?? detectCurrentTheme();

  useEffect(() => {
    if (!enabled || effectiveTier !== 'ultra') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const isJsdom =
      typeof navigator !== 'undefined' &&
      typeof navigator.userAgent === 'string' &&
      navigator.userAgent.toLowerCase().includes('jsdom');
    if (isJsdom) return;

    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = canvas.getContext('2d', { alpha: true });
    } catch {
      ctx = null;
    }
    if (!ctx) return;

    let rafId: number | null = null;
    let lastDrawMs = 0;
    let scrollDrift = 0;
    let t = 0;
    const FRAME_INTERVAL_MS = 42; // ~24fps ultra-gentle calm mist drift

    const resize = () => {
      const vw = typeof window !== 'undefined' ? window.innerWidth || 1280 : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight || 800 : 800;
      // 0.25x resolution for near-zero GPU fill cost
      canvas.width = Math.max(160, Math.round(vw * 0.25));
      canvas.height = Math.max(90, Math.round(vh * 0.25));
    };

    resize();

    const draw = (nowMs: number) => {
      rafId = null;
      if (typeof document !== 'undefined' && document.hidden) return;

      if (nowMs - lastDrawMs >= FRAME_INTERVAL_MS) {
        const dt = Math.min((nowMs - (lastDrawMs || nowMs)) / 1000, 0.1);
        lastDrawMs = nowMs;
        t += dt;

        const pointer = liquidGlassEngine.getPointerField();
        const targetDrift = Math.max(
          -0.08,
          Math.min(0.08, pointer.scrollVelocity * 0.00018),
        );
        scrollDrift += (targetDrift - scrollDrift) * 0.08;

        const w = canvas.width;
        const h = canvas.height;
        const minDim = Math.min(w, h);
        const activeTheme = theme ?? detectCurrentTheme();
        const colors = getBlobPalette(activeTheme, marketMood);

        ctx!.clearRect(0, 0, w, h);

        for (let i = 0; i < MIST_BLOBS.length; i++) {
          const blob = MIST_BLOBS[i];
          const cx =
            (blob.baseX + Math.sin(t * blob.speedX + blob.phase) * 0.09) * w;
          const cy =
            (blob.baseY +
              Math.cos(t * blob.speedY + blob.phase) * 0.08 -
              scrollDrift) *
            h;
          const radius = Math.max(48, minDim * blob.radiusRatio);

          const grad = ctx!.createRadialGradient(cx, cy, 0, cx, cy, radius);
          grad.addColorStop(0, colors[i]);
          grad.addColorStop(1, 'rgba(255, 255, 255, 0)');

          ctx!.fillStyle = grad;
          ctx!.beginPath();
          ctx!.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx!.fill();
        }
      }

      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(draw);
      }
    };

    const start = () => {
      if (rafId !== null) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(draw);
      }
    };

    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        if (rafId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(rafId);
          rafId = null;
        }
      } else {
        start();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', resize, { passive: true });
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility, {
        passive: true,
      });
    }

    start();

    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', resize);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [enabled, effectiveTier, marketMood, theme]);

  if (!enabled || effectiveTier === 'reduced') {
    return null;
  }

  if (effectiveTier === 'balanced') {
    const colors = getBlobPalette(resolvedTheme, marketMood);
    return (
      <div
        aria-hidden="true"
        data-testid="ambient-mist-static"
        className={`pointer-events-none fixed inset-0 -z-10 ${className}`}
        style={{
          backgroundImage: `radial-gradient(45% 45% at 22% 20%, ${colors[0]}, transparent), radial-gradient(42% 42% at 78% 26%, ${colors[1]}, transparent), radial-gradient(48% 48% at 52% 76%, ${colors[3]}, transparent)`,
        }}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid="ambient-mist-canvas"
      className={`pointer-events-none fixed inset-0 -z-10 h-full w-full ${className}`}
      style={{
        filter: 'blur(36px)',
        transform: 'scale(1.06)',
      }}
    />
  );
};
