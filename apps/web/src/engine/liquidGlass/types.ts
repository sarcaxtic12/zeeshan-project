export type SpringPresetName = 'droplet' | 'vessel' | 'snappy' | 'sheet';

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
  precision?: number;
  velocityThreshold?: number;
}

export type SpringPreset = SpringPresetName | SpringConfig;

export interface SpringState {
  position: number;
  velocity: number;
  target: number;
  settled: boolean;
}

export type QualityTier = 'ultra' | 'balanced' | 'reduced';
export type QualityTierPreference = 'auto' | QualityTier;

export type GlassSurfaceKind =
  | 'vessel'
  | 'orb'
  | 'pill'
  | 'dock'
  | 'sheet'
  | 'button'
  | 'bubble';

export interface GlassSurfaceConfig {
  kind?: GlassSurfaceKind;
  /** Track pointer-relative Fresnel specular highlights. Defaults to true. */
  specular?: boolean;
  /** Maximum subtle magnetic lean toward pointer in px (clamped <= 3px). */
  magnetismPx?: number;
  /** Subtle surface specular tilt angle in degrees (clamped <= 2.5deg). */
  maxTiltDeg?: number;
  /** Pointer proximity attenuation radius in px. Defaults to 420. */
  attenuationRadiusPx?: number;
  /** Enable spring gel-press squash & rebound. Defaults to false. */
  gelPress?: boolean;
  /** Spring preset for gel-press / magnetic rebound. */
  spring?: SpringPreset;
  /** Disable dynamic optical tracking for this surface. */
  disabled?: boolean;
}

export interface PointerFieldState {
  x: number;
  y: number;
  smoothX: number;
  smoothY: number;
  vx: number;
  vy: number;
  speed: number;
  active: boolean;
  pointerType: 'mouse' | 'touch' | 'pen' | 'unknown';
  scrollY: number;
  scrollVelocity: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface SurfaceRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DropletRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ThemeAppearance = 'daylight' | 'twilight';
export type MarketMood = 'bullish' | 'bearish' | 'neutral' | 'volatile';
