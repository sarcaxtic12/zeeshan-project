import { useEffect, useMemo, useRef } from 'react';
import { liquidGlassEngine } from './engine';
import type { GlassSurfaceConfig } from './types';

export interface SpecularPressHandlers {
  onPointerDown: () => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onPointerCancel: () => void;
  onBlur: () => void;
}

export interface UseSpecularSurfaceResult<T extends HTMLElement> {
  ref: React.MutableRefObject<T | null>;
  pressHandlers: SpecularPressHandlers;
}

/**
 * Registers a GlassVessel, GlassOrb, or interactive glass surface with the
 * singleton LiquidGlassEngine for pointer-tracked Fresnel specular highlights,
 * optional orb magnetism (<= 3px), and optional gel-press rebound.
 */
export function useSpecularSurface<T extends HTMLElement = HTMLDivElement>(
  config: GlassSurfaceConfig = {},
): UseSpecularSurfaceResult<T> {
  const ref = useRef<T | null>(null);
  const {
    kind = 'vessel',
    specular = true,
    magnetismPx = 0,
    maxTiltDeg = 0,
    attenuationRadiusPx = 420,
    gelPress = false,
    spring = 'snappy',
    disabled = false,
  } = config;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return liquidGlassEngine.registerSurface(el, {
      kind,
      specular,
      magnetismPx,
      maxTiltDeg,
      attenuationRadiusPx,
      gelPress,
      spring,
      disabled,
    });
  }, [
    kind,
    specular,
    magnetismPx,
    maxTiltDeg,
    attenuationRadiusPx,
    gelPress,
    spring,
    disabled,
  ]);

  const pressHandlers = useMemo<SpecularPressHandlers>(() => {
    const release = () => {
      const el = ref.current;
      if (el && gelPress && !disabled) {
        liquidGlassEngine.setSurfacePressed(el, false);
      }
    };
    return {
      onPointerDown: () => {
        const el = ref.current;
        if (el && gelPress && !disabled) {
          liquidGlassEngine.setSurfacePressed(el, true);
        }
      },
      onPointerUp: release,
      onPointerLeave: release,
      onPointerCancel: release,
      onBlur: release,
    };
  }, [gelPress, disabled]);

  return { ref, pressHandlers };
}
