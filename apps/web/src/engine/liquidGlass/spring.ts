import type {
  SpringConfig,
  SpringPreset,
  SpringPresetName,
  SpringState,
} from './types';

export const SPRING_PRESETS: Record<SpringPresetName, Required<SpringConfig>> =
  {
    /** Bouncy organic liquid gel (underdamped zeta ~0.56) */
    droplet: {
      stiffness: 320,
      damping: 20,
      mass: 1.0,
      precision: 0.01,
      velocityThreshold: 0.05,
    },
    /** Calm architectural glass vessel mass (gently damped zeta ~0.81) */
    vessel: {
      stiffness: 190,
      damping: 24,
      mass: 1.15,
      precision: 0.01,
      velocityThreshold: 0.05,
    },
    /** Responsive pill switch & gel-press haptic rebound (stiffness 380, damping 22) */
    snappy: {
      stiffness: 380,
      damping: 22,
      mass: 1.0,
      precision: 0.01,
      velocityThreshold: 0.05,
    },
    /** Fluid floating modal / sheet motion */
    sheet: {
      stiffness: 240,
      damping: 26,
      mass: 1.05,
      precision: 0.01,
      velocityThreshold: 0.05,
    },
  };

const MAX_FRAME_DT = 0.064; // Cap frame dt at ~15fps equivalent for numerical stability
const MAX_SUBSTEP_DT = 1 / 240; // ~4.16ms RK4 substep guarantees stability at high stiffness

export function resolveSpringConfig(
  preset: SpringPreset = 'vessel',
): Required<SpringConfig> {
  if (typeof preset === 'string') {
    return SPRING_PRESETS[preset] ?? SPRING_PRESETS.vessel;
  }
  return {
    stiffness: Math.max(1, preset.stiffness),
    damping: Math.max(0.1, preset.damping),
    mass: Math.max(0.1, preset.mass),
    precision: preset.precision ?? 0.01,
    velocityThreshold: preset.velocityThreshold ?? 0.05,
  };
}

export function getDampingRatio(preset: SpringPreset): number {
  const cfg = resolveSpringConfig(preset);
  return cfg.damping / (2 * Math.sqrt(cfg.stiffness * cfg.mass));
}

export function createSpringState(
  initialPosition: number,
  target: number = initialPosition,
  velocity = 0,
): SpringState {
  const settled =
    Math.abs(target - initialPosition) <= 0.001 && Math.abs(velocity) <= 0.005;
  return {
    position: settled ? target : initialPosition,
    velocity: settled ? 0 : velocity,
    target,
    settled,
  };
}

function rk4Substep(
  x: number,
  v: number,
  target: number,
  k: number,
  c: number,
  m: number,
  h: number,
): [number, number] {
  const accel = (pos: number, vel: number) => (-k * (pos - target) - c * vel) / m;

  const k1x = v;
  const k1v = accel(x, v);

  const k2x = v + 0.5 * h * k1v;
  const k2v = accel(x + 0.5 * h * k1x, v + 0.5 * h * k1v);

  const k3x = v + 0.5 * h * k2v;
  const k3v = accel(x + 0.5 * h * k2x, v + 0.5 * h * k2v);

  const k4x = v + h * k3v;
  const k4v = accel(x + h * k3x, v + h * k3v);

  const nextX = x + (h / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
  const nextV = v + (h / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);

  return [nextX, nextV];
}

/**
 * Advances a damped harmonic oscillator by `dtSeconds` using sub-stepped RK4.
 * Pure & deterministic — safe to call from rAF loops or unit tests.
 */
export function stepSpring(
  state: SpringState,
  preset: SpringPreset,
  dtSeconds: number,
): SpringState {
  const cfg = resolveSpringConfig(preset);

  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return state;
  }

  if (
    state.settled &&
    Math.abs(state.target - state.position) <= cfg.precision &&
    Math.abs(state.velocity) <= cfg.velocityThreshold
  ) {
    return state;
  }

  const clampedDt = Math.min(dtSeconds, MAX_FRAME_DT);
  const substeps = Math.max(1, Math.ceil(clampedDt / MAX_SUBSTEP_DT));
  const h = clampedDt / substeps;

  let x = state.position;
  let v = state.velocity;

  for (let i = 0; i < substeps; i++) {
    [x, v] = rk4Substep(x, v, state.target, cfg.stiffness, cfg.damping, cfg.mass, h);
  }

  const displacement = Math.abs(state.target - x);
  const speed = Math.abs(v);

  if (displacement <= cfg.precision && speed <= cfg.velocityThreshold) {
    return {
      position: state.target,
      velocity: 0,
      target: state.target,
      settled: true,
    };
  }

  return {
    position: x,
    velocity: v,
    target: state.target,
    settled: false,
  };
}

/**
 * Deterministic multi-step spring trajectory helper (useful for diagnostics & tests).
 */
export function simulateSpring(
  from: number,
  to: number,
  preset: SpringPreset,
  durationSeconds: number,
  stepSeconds = 1 / 60,
): SpringState[] {
  const steps = Math.max(1, Math.ceil(durationSeconds / stepSeconds));
  const frames: SpringState[] = [];
  let current = createSpringState(from, to);
  frames.push(current);

  for (let i = 0; i < steps; i++) {
    current = stepSpring(current, preset, stepSeconds);
    frames.push(current);
  }

  return frames;
}
