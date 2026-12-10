import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_CUSTOM_THEME,
  cn,
  uxFocusRing,
  uxMotion,
  uxRadius,
} from '../../design-system';
import {
  hexToRgb,
  hsvToRgb,
  normalizeHexColor,
  rgbToHex,
  rgbToHsv,
  type HsvColor,
} from '../../lib/customTheme';

export interface HexColorWheelProps {
  value: string;
  onChange: (hex: string) => void;
  label?: string;
  size?: number;
  className?: string;
}

export const HexColorWheel: React.FC<HexColorWheelProps> = ({
  value,
  onChange,
  label = 'Color',
  size = 196,
  className,
}) => {
  const normalizedValue =
    normalizeHexColor(value) ?? DEFAULT_CUSTOM_THEME.accent;
  const [hsv, setHsv] = useState<HsvColor>(() =>
    rgbToHsv(hexToRgb(normalizedValue)),
  );
  const [hexDraft, setHexDraft] = useState<string>(normalizedValue);
  const [hexInvalid, setHexInvalid] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wheelBoxRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);
  const hsvRef = useRef<HsvColor>(hsv);
  hsvRef.current = hsv;

  // Sync external color updates (e.g., tier switch, starter swatch, Auto-Match, Auto-Balance)
  useEffect(() => {
    const currentHex = rgbToHex(hsvToRgb(hsvRef.current));
    if (currentHex !== normalizedValue) {
      const nextHsv = rgbToHsv(hexToRgb(normalizedValue));
      // Preserve last hue when value is achromatic so slider drags feel natural
      setHsv((prev) => ({
        h: nextHsv.s < 0.005 ? prev.h : nextHsv.h,
        s: nextHsv.s,
        v: nextHsv.v,
      }));
    }
    setHexDraft(normalizedValue);
    setHexInvalid(false);
  }, [normalizedValue]);

  // Paint the circular 360° Hue + radial Saturation disc at the active brightness (V)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
      return;
    }
    const ctx = canvas.getContext?.('2d');
    if (!ctx || typeof ctx.createImageData !== 'function') return;

    const dpr =
      typeof window !== 'undefined' && window.devicePixelRatio
        ? Math.min(window.devicePixelRatio, 2)
        : 1;
    const pixelSize = Math.round(size * dpr);
    if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
      canvas.width = pixelSize;
      canvas.height = pixelSize;
    }

    const imageData = ctx.createImageData(pixelSize, pixelSize);
    const data = imageData.data;
    const radius = pixelSize / 2;
    const v = hsv.v;

    for (let y = 0; y < pixelSize; y += 1) {
      const dy = y - radius;
      for (let x = 0; x < pixelSize; x += 1) {
        const dx = x - radius;
        const dist = Math.hypot(dx, dy);
        const offset = (y * pixelSize + x) * 4;
        if (dist > radius) {
          data[offset + 3] = 0;
          continue;
        }

        const sat = Math.min(1, dist / radius);
        let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (hue < 0) hue += 360;
        const rgb = hsvToRgb({ h: hue, s: sat, v });
        data[offset] = rgb.r;
        data[offset + 1] = rgb.g;
        data[offset + 2] = rgb.b;
        // Soft anti-aliased outer edge
        const edgeDelta = radius - dist;
        data[offset + 3] =
          edgeDelta < 1 ? Math.max(0, Math.round(edgeDelta * 255)) : 255;
      }
    }

    ctx.putImageData(imageData, 0, 0);
  }, [size, hsv.v]);

  const commitHsv = useCallback(
    (next: HsvColor) => {
      const clamped: HsvColor = {
        h: ((next.h % 360) + 360) % 360,
        s: Math.min(1, Math.max(0, next.s)),
        v: Math.min(1, Math.max(0, next.v)),
      };
      setHsv(clamped);
      const nextHex = rgbToHex(hsvToRgb(clamped));
      setHexDraft(nextHex);
      setHexInvalid(false);
      onChange(nextHex);
    },
    [onChange],
  );

  const updateFromClientPoint = useCallback(
    (clientX: number, clientY: number) => {
      const box = wheelBoxRef.current;
      if (!box) return;
      const rect = box.getBoundingClientRect();
      const radius = rect.width / 2;
      if (radius <= 0) return;

      const dx = clientX - (rect.left + radius);
      const dy = clientY - (rect.top + radius);
      const dist = Math.min(radius, Math.hypot(dx, dy));
      let hue = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (hue < 0) hue += 360;
      const sat = dist / radius;

      commitHsv({
        h: hue,
        s: sat,
        v: hsvRef.current.v,
      });
    },
    [commitHsv],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    isDraggingRef.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    updateFromClientPoint(e.clientX, e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const handleWheelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const hueStep = e.shiftKey ? 15 : 5;
    const satStep = e.shiftKey ? 0.1 : 0.04;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      commitHsv({ ...hsvRef.current, h: hsvRef.current.h + hueStep });
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      commitHsv({ ...hsvRef.current, h: hsvRef.current.h - hueStep });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      commitHsv({ ...hsvRef.current, s: hsvRef.current.s + satStep });
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      commitHsv({ ...hsvRef.current, s: hsvRef.current.s - satStep });
    }
  };

  const handleBrightnessChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const pct = Number(e.target.value);
    commitHsv({
      ...hsvRef.current,
      v: Number.isFinite(pct) ? pct / 100 : hsvRef.current.v,
    });
  };

  const handleHexInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setHexDraft(raw);
    const trimmed = raw.trim();
    const cleaned = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
    if (cleaned.length === 6) {
      const normalized = normalizeHexColor(trimmed);
      if (normalized) {
        setHexInvalid(false);
        const nextHsv = rgbToHsv(hexToRgb(normalized));
        setHsv((prev) => ({
          h: nextHsv.s < 0.005 ? prev.h : nextHsv.h,
          s: nextHsv.s,
          v: nextHsv.v,
        }));
        onChange(normalized);
        return;
      }
    }
    setHexInvalid(cleaned.length > 0 && !/^[0-9a-fA-F]{0,6}$/.test(cleaned));
  };

  const handleHexInputBlur = () => {
    const normalized = normalizeHexColor(hexDraft);
    if (normalized) {
      setHexDraft(normalized);
      setHexInvalid(false);
      onChange(normalized);
    } else {
      setHexDraft(normalizedValue);
      setHexInvalid(false);
    }
  };

  // Thumb position in percentage inside the circular wheel
  const thumbPosition = useMemo(() => {
    const angleRad = (hsv.h * Math.PI) / 180;
    const xPct = 50 + Math.cos(angleRad) * hsv.s * 50;
    const yPct = 50 + Math.sin(angleRad) * hsv.s * 50;
    return {
      left: `${xPct.toFixed(2)}%`,
      top: `${yPct.toFixed(2)}%`,
    };
  }, [hsv.h, hsv.s]);

  const brightnessGradient = useMemo(() => {
    const darkEnd = rgbToHex(0, 0, 0);
    const brightEnd = rgbToHex(hsvToRgb({ h: hsv.h, s: hsv.s, v: 1 }));
    return `linear-gradient(90deg, ${darkEnd} 0%, ${brightEnd} 100%)`;
  }, [hsv.h, hsv.s]);

  const brightnessPct = Math.round(hsv.v * 100);

  return (
    <div className={cn('flex flex-col items-center gap-3.5', className)}>
      {/* Circular Hue + Saturation Wheel */}
      <div
        ref={wheelBoxRef}
        role="application"
        tabIndex={0}
        aria-label={`${label} hue and saturation wheel`}
        aria-description="Drag on the wheel or use arrow keys to adjust hue and saturation"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleWheelKeyDown}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          touchAction: 'none',
        }}
        className={cn(
          'relative shrink-0 cursor-crosshair select-none rounded-full border border-[var(--border-strong)] bg-[var(--surface-low)] shadow-[var(--shadow-tile)]',
          uxFocusRing(),
        )}
      >
        <canvas
          ref={canvasRef}
          width={size}
          height={size}
          aria-hidden="true"
          className="block h-full w-full rounded-full"
        />
        <span
          aria-hidden="true"
          style={{
            left: thumbPosition.left,
            top: thumbPosition.top,
            backgroundColor: normalizedValue,
          }}
          className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--surface-lowest)] shadow-[var(--shadow-pill)] ring-2 ring-[var(--text-primary)]"
        />
      </div>

      {/* Brightness / Value Slider */}
      <div className="w-full space-y-1.5">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-[var(--text-secondary)]">
            Brightness
          </span>
          <span className="font-mono tabular-nums text-[var(--text-primary)]">
            {brightnessPct}%
          </span>
        </div>
        <div
          style={{ background: brightnessGradient }}
          className={cn(
            'relative flex h-7 w-full items-center border border-[var(--border-strong)] px-2',
            uxRadius('pill'),
          )}
        >
          <input
            type="range"
            min={0}
            max={100}
            value={brightnessPct}
            onChange={handleBrightnessChange}
            aria-label={`${label} brightness`}
            className={cn(
              'h-4 w-full cursor-pointer appearance-none bg-transparent accent-[var(--accent)]',
              uxFocusRing(),
            )}
          />
        </div>
      </div>

      {/* Direct Hex Code Input */}
      <div className="w-full space-y-1">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            style={{ backgroundColor: normalizedValue }}
            className="h-9 w-9 shrink-0 rounded-full border border-[var(--border-strong)] shadow-[var(--shadow-tile)]"
          />
          <input
            type="text"
            value={hexDraft}
            onChange={handleHexInputChange}
            onBlur={handleHexInputBlur}
            maxLength={7}
            spellCheck={false}
            autoComplete="off"
            aria-label="Hex color code"
            aria-invalid={hexInvalid}
            placeholder={DEFAULT_CUSTOM_THEME.accent}
            className={cn(
              'h-9 min-w-0 flex-1 rounded-full border bg-[var(--surface-input)] px-3.5 font-mono text-sm uppercase tracking-wider text-[var(--text-primary)] placeholder:text-[var(--text-muted)]',
              hexInvalid
                ? 'border-[var(--loss)]'
                : 'border-[var(--border-outline)]',
              uxMotion('micro'),
              uxFocusRing(),
            )}
          />
        </div>
        {hexInvalid && (
          <p className="text-xs font-medium text-[var(--loss-text)]">
            Enter a valid 6-digit hex code.
          </p>
        )}
      </div>
    </div>
  );
};
