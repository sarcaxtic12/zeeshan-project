import type { PointerFieldState, SurfaceRectLike } from './types';

export interface SurfaceOpticsResult {
  /** Normalized horizontal pointer coordinate [0..1] (softly clamped to [-0.35..1.35]) */
  px: number;
  /** Normalized vertical pointer coordinate [0..1] */
  py: number;
  /** Percentage coordinate for CSS --lg-px */
  pxPct: number;
  /** Percentage coordinate for CSS --lg-py */
  pyPct: number;
  /** Pointer-relative Fresnel specular rim light angle in degrees [0..360) */
  rimAngleDeg: number;
  /** Distance-attenuated specular highlight intensity [0..1] */
  highlightAlpha: number;
  /** Subtle surface tilt around X axis (deg) */
  tiltXDeg: number;
  /** Subtle surface tilt around Y axis (deg) */
  tiltYDeg: number;
  /** Subtle orb magnetic horizontal offset (px, <= 3px) */
  magnetX: number;
  /** Subtle orb magnetic vertical offset (px, <= 3px) */
  magnetY: number;
}

export interface DropletDeformation {
  stretchX: number;
  stretchY: number;
  speed: number;
}

const MAX_ORB_MAGNETISM_PX = 3;
const MAX_TILT_DEG = 2.5;
const RESTING_HIGHLIGHT_ALPHA = 0.22;
const RESTING_RIM_ANGLE_DEG = 135;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Schlick Fresnel approximation for realistic grazing-angle glass edge reflectance.
 */
export function computeFresnelEdgeOpacity(
  normalizedRadius: number,
  baseReflectance = 0.14,
): number {
  const r = clamp(normalizedRadius, 0, 1);
  return clamp(baseReflectance + (1 - baseReflectance) * Math.pow(r, 3), 0, 1);
}

/**
 * Computes pointer-relative Fresnel rim angle, distance-attenuated highlight alpha,
 * subtle specular tilt, and bounded orb magnetism (<= 3px) for any glass surface.
 */
export function computeSurfaceOptics(
  rect: SurfaceRectLike,
  pointer: PointerFieldState,
  options?: {
    magnetismPx?: number;
    maxTiltDeg?: number;
    attenuationRadiusPx?: number;
  },
): SurfaceOpticsResult {
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);
  const attenuationRadius = Math.max(60, options?.attenuationRadiusPx ?? 420);
  const maxMagnetism = clamp(options?.magnetismPx ?? 0, 0, MAX_ORB_MAGNETISM_PX);
  const maxTilt = clamp(options?.maxTiltDeg ?? 0, 0, MAX_TILT_DEG);

  if (!pointer.active) {
    return {
      px: 0.5,
      py: 0.18,
      pxPct: 50,
      pyPct: 18,
      rimAngleDeg: RESTING_RIM_ANGLE_DEG,
      highlightAlpha: RESTING_HIGHLIGHT_ALPHA,
      tiltXDeg: 0,
      tiltYDeg: 0,
      magnetX: 0,
      magnetY: 0,
    };
  }

  const cx = rect.left + width * 0.5;
  const cy = rect.top + height * 0.5;
  const dx = pointer.smoothX - cx;
  const dy = pointer.smoothY - cy;

  // Distance from pointer to nearest surface edge (0 when hovering inside)
  const edgeDx = Math.max(0, Math.abs(dx) - width * 0.5);
  const edgeDy = Math.max(0, Math.abs(dy) - height * 0.5);
  const edgeDist = Math.hypot(edgeDx, edgeDy);

  // Smooth Gaussian-like radial falloff
  const normalizedEdge = edgeDist / attenuationRadius;
  const proximity = Math.exp(-normalizedEdge * normalizedEdge * 2.4);

  const rawPx = (pointer.smoothX - rect.left) / width;
  const rawPy = (pointer.smoothY - rect.top) / height;
  const px = clamp(rawPx, -0.35, 1.35);
  const py = clamp(rawPy, -0.35, 1.35);

  const angleRad = Math.atan2(dy, dx);
  const rimAngleDeg = ((angleRad * 180) / Math.PI + 450) % 360;

  // Normalized radial distance from center for Fresnel boost near edges
  const normCenterDist = Math.min(
    1,
    Math.hypot(dx / (width * 0.5), dy / (height * 0.5)),
  );
  const fresnelBoost = computeFresnelEdgeOpacity(normCenterDist, 0.25);

  const highlightAlpha = clamp(
    RESTING_HIGHLIGHT_ALPHA + proximity * (0.58 + fresnelBoost * 0.14),
    RESTING_HIGHLIGHT_ALPHA,
    0.94,
  );

  // Subtle tilt only when pointer is near/inside surface
  const insideNx = clamp(dx / (width * 0.5), -1, 1);
  const insideNy = clamp(dy / (height * 0.5), -1, 1);
  const tiltYDeg = insideNx * maxTilt * proximity;
  const tiltXDeg = -insideNy * maxTilt * proximity;

  // Orb magnetism: gentle radial pull strictly clamped <= 3px
  let magnetX = 0;
  let magnetY = 0;
  if (maxMagnetism > 0 && proximity > 0.05) {
    const dist = Math.hypot(dx, dy);
    if (dist > 0.001) {
      const pullRadius = Math.max(width, height) * 0.9;
      const pullRatio = clamp(dist / pullRadius, 0, 1);
      const strength = maxMagnetism * proximity * pullRatio;
      magnetX = (dx / dist) * strength;
      magnetY = (dy / dist) * strength;
      const magLen = Math.hypot(magnetX, magnetY);
      if (magLen > maxMagnetism) {
        const scale = maxMagnetism / magLen;
        magnetX *= scale;
        magnetY *= scale;
      }
    }
  }

  return {
    px,
    py,
    pxPct: Number((px * 100).toFixed(2)),
    pyPct: Number((py * 100).toFixed(2)),
    rimAngleDeg: Number(rimAngleDeg.toFixed(2)),
    highlightAlpha: Number(highlightAlpha.toFixed(3)),
    tiltXDeg: Number(tiltXDeg.toFixed(3)),
    tiltYDeg: Number(tiltYDeg.toFixed(3)),
    magnetX: Number(magnetX.toFixed(3)),
    magnetY: Number(magnetY.toFixed(3)),
  };
}

/**
 * Velocity-driven area-preserving liquid droplet squash & stretch along motion axis.
 * Matches V2 optical spec: horizontal stretch = 1 + min(|vx| * 0.00035, 0.28).
 */
export function computeDropletDeformation(
  vx: number,
  vy: number,
): DropletDeformation {
  const speed = Math.hypot(vx, vy);
  if (!Number.isFinite(speed) || speed < 1.5) {
    return { stretchX: 1, stretchY: 1, speed: 0 };
  }

  const absVx = Math.abs(vx);
  const absVy = Math.abs(vy);

  if (absVx >= absVy) {
    const stretchX = 1 + Math.min(absVx * 0.00035, 0.28);
    const stretchY = 1 / Math.sqrt(stretchX);
    return {
      stretchX: Number(stretchX.toFixed(4)),
      stretchY: Number(stretchY.toFixed(4)),
      speed: Number(speed.toFixed(2)),
    };
  }

  const stretchY = 1 + Math.min(absVy * 0.00035, 0.28);
  const stretchX = 1 / Math.sqrt(stretchY);
  return {
    stretchX: Number(stretchX.toFixed(4)),
    stretchY: Number(stretchY.toFixed(4)),
    speed: Number(speed.toFixed(2)),
  };
}
