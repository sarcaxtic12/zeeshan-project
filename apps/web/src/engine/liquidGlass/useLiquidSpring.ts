import { useCallback, useEffect, useMemo, useRef } from 'react';
import { liquidGlassEngine, type MultiSpringHandle } from './engine';
import type { SpringPreset } from './types';

export interface UseLiquidSpringOptions {
  preset?: SpringPreset;
  initialScale?: number;
  initialX?: number;
  initialY?: number;
  initialOpacity?: number;
  /** Scale applied on pointer press for gel-press compression. Defaults to 0.965. */
  pressScale?: number;
  /** Disable spring animations (jumps immediately). */
  disabled?: boolean;
}

export interface LiquidSpringTargets {
  scale?: number;
  x?: number;
  y?: number;
  opacity?: number;
}

export interface LiquidSpringPressHandlers {
  onPointerDown: () => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  onBlur: () => void;
}

export interface UseLiquidSpringResult<T extends HTMLElement> {
  ref: React.MutableRefObject<T | null>;
  setTarget: (targets: LiquidSpringTargets) => void;
  jump: (values: LiquidSpringTargets) => void;
  pressHandlers: LiquidSpringPressHandlers;
}

/**
 * Binds any DOM element ref to the LiquidGlassEngine physics oscillator.
 * Writes transform/opacity directly inside the engine's batched rAF commit pass
 * (zero per-frame React re-renders).
 */
export function useLiquidSpring<T extends HTMLElement = HTMLDivElement>(
  options: UseLiquidSpringOptions = {},
): UseLiquidSpringResult<T> {
  const {
    preset = 'snappy',
    initialScale = 1,
    initialX = 0,
    initialY = 0,
    initialOpacity = 1,
    pressScale = 0.965,
    disabled = false,
  } = options;

  const ref = useRef<T | null>(null);
  const handleRef = useRef<MultiSpringHandle<'scale' | 'x' | 'y' | 'opacity'> | null>(
    null,
  );
  const restingScaleRef = useRef<number>(initialScale);

  useEffect(() => {
    const handle = liquidGlassEngine.registerMultiSpring(
      undefined,
      {
        scale: initialScale,
        x: initialX,
        y: initialY,
        opacity: initialOpacity,
      },
      preset,
      (states) => {
        const el = ref.current;
        if (!el) return;
        const x = states.x.position;
        const y = states.y.position;
        const scale = states.scale.position;
        const opacity = states.opacity.position;

        const isIdentity =
          Math.abs(x) < 0.01 &&
          Math.abs(y) < 0.01 &&
          Math.abs(scale - 1) < 0.0005;

        el.style.transform = isIdentity
          ? ''
          : `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;

        if (Math.abs(opacity - 1) < 0.001) {
          el.style.opacity = '';
        } else {
          el.style.opacity = String(Math.max(0, Math.min(1, opacity)).toFixed(3));
        }
      },
    );

    handleRef.current = handle;
    return () => {
      handle.dispose();
      handleRef.current = null;
    };
    // Initial geometry creates the channel once; preset updates are synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    handleRef.current?.setPreset(preset);
  }, [preset]);

  const setTarget = useCallback(
    (targets: LiquidSpringTargets) => {
      if (typeof targets.scale === 'number') {
        restingScaleRef.current = targets.scale;
      }
      if (disabled) {
        handleRef.current?.jump(targets);
        return;
      }
      handleRef.current?.setTargets(targets);
    },
    [disabled],
  );

  const jump = useCallback((values: LiquidSpringTargets) => {
    if (typeof values.scale === 'number') {
      restingScaleRef.current = values.scale;
    }
    handleRef.current?.jump(values);
  }, []);

  const pressHandlers = useMemo<LiquidSpringPressHandlers>(() => {
    const release = () => {
      if (disabled) return;
      handleRef.current?.setTargets({ scale: restingScaleRef.current });
    };
    return {
      onPointerDown: () => {
        if (disabled) return;
        handleRef.current?.setTargets({ scale: pressScale });
      },
      onPointerUp: release,
      onPointerLeave: release,
      onPointerCancel: release,
      onBlur: release,
    };
  }, [disabled, pressScale]);

  return { ref, setTarget, jump, pressHandlers };
}
