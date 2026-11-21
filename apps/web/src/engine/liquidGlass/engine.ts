import { computeSurfaceOptics } from './optics';
import { qualityTierController } from './qualityTier';
import { createSpringState, stepSpring } from './spring';
import type {
  GlassSurfaceConfig,
  PointerFieldState,
  SpringPreset,
  SpringState,
  SurfaceRectLike,
} from './types';

export interface SpringHandle {
  setTarget: (target: number) => void;
  jump: (value: number) => void;
  impulse: (velocity: number) => void;
  setPreset: (preset: SpringPreset) => void;
  getState: () => Readonly<SpringState>;
  dispose: () => void;
}

export interface MultiSpringHandle<K extends string> {
  setTargets: (targets: Partial<Record<K, number>>) => void;
  jump: (values: Partial<Record<K, number>>) => void;
  setPreset: (preset: SpringPreset) => void;
  getStates: () => Record<K, Readonly<SpringState>>;
  dispose: () => void;
}

interface SpringChannel {
  id: string;
  state: SpringState;
  preset: SpringPreset;
  onWrite: (state: SpringState) => void;
  dirty: boolean;
}

interface MultiSpringChannel {
  id: string;
  keys: string[];
  states: Record<string, SpringState>;
  preset: SpringPreset;
  onWrite: (states: Record<string, SpringState>) => void;
  dirty: boolean;
}

interface RegisteredSurface {
  element: HTMLElement;
  config: Required<GlassSurfaceConfig>;
  pressed: boolean;
  scaleSpring: SpringState;
  magnetXSpring: SpringState;
  magnetYSpring: SpringState;
  cachedRect: SurfaceRectLike | null;
  rectDirty: boolean;
  opticsDirty: boolean;
}

const DEFAULT_SURFACE_CONFIG: Required<GlassSurfaceConfig> = {
  kind: 'vessel',
  specular: true,
  magnetismPx: 0,
  maxTiltDeg: 0,
  attenuationRadiusPx: 420,
  gelPress: false,
  spring: 'snappy',
  disabled: false,
};

function nowTimestamp(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export class LiquidGlassEngine {
  private surfaces = new Map<HTMLElement, RegisteredSurface>();
  private springs = new Map<string, SpringChannel>();
  private multiSprings = new Map<string, MultiSpringChannel>();

  private rafId: number | null = null;
  private lastTickMs: number | null = null;
  private listenersBound = false;
  private pointerDirty = false;
  private nextId = 1;

  private pointer: PointerFieldState = {
    x: 0,
    y: 0,
    smoothX: 0,
    smoothY: 0,
    vx: 0,
    vy: 0,
    speed: 0,
    active: false,
    pointerType: 'unknown',
    scrollY: 0,
    scrollVelocity: 0,
    viewportWidth: 1280,
    viewportHeight: 800,
  };

  private handlePointerMove = (event: PointerEvent): void => {
    const prevX = this.pointer.active ? this.pointer.x : event.clientX;
    const prevY = this.pointer.active ? this.pointer.y : event.clientY;
    this.pointer.x = event.clientX;
    this.pointer.y = event.clientY;

    if (!this.pointer.active) {
      this.pointer.smoothX = event.clientX;
      this.pointer.smoothY = event.clientY;
    }

    this.pointer.active = true;
    const pType = event.pointerType;
    this.pointer.pointerType =
      pType === 'mouse' || pType === 'touch' || pType === 'pen'
        ? pType
        : 'unknown';

    const dx = event.clientX - prevX;
    const dy = event.clientY - prevY;
    this.pointer.vx = dx * 60;
    this.pointer.vy = dy * 60;
    this.pointer.speed = Math.hypot(this.pointer.vx, this.pointer.vy);
    this.pointerDirty = true;

    for (const surface of this.surfaces.values()) {
      surface.opticsDirty = true;
    }

    if (this.surfaces.size > 0) {
      this.wake();
    }
  };

  private handlePointerLeave = (): void => {
    if (!this.pointer.active) return;
    this.pointer.active = false;
    this.pointer.vx = 0;
    this.pointer.vy = 0;
    this.pointer.speed = 0;
    this.pointerDirty = true;

    for (const surface of this.surfaces.values()) {
      surface.opticsDirty = true;
      surface.magnetXSpring = {
        ...surface.magnetXSpring,
        target: 0,
        settled: Math.abs(surface.magnetXSpring.position) < 0.01,
      };
      surface.magnetYSpring = {
        ...surface.magnetYSpring,
        target: 0,
        settled: Math.abs(surface.magnetYSpring.position) < 0.01,
      };
    }

    if (this.surfaces.size > 0) {
      this.wake();
    }
  };

  private handleScroll = (): void => {
    if (typeof window === 'undefined') return;
    const nextScrollY = window.scrollY || 0;
    const delta = nextScrollY - this.pointer.scrollY;
    this.pointer.scrollY = nextScrollY;
    this.pointer.scrollVelocity = delta * 30;

    for (const surface of this.surfaces.values()) {
      surface.rectDirty = true;
      surface.opticsDirty = true;
    }

    if (this.surfaces.size > 0 || Math.abs(this.pointer.scrollVelocity) > 1) {
      this.wake();
    }
  };

  private handleResize = (): void => {
    if (typeof window === 'undefined') return;
    this.pointer.viewportWidth = window.innerWidth || 1280;
    this.pointer.viewportHeight = window.innerHeight || 800;
    for (const surface of this.surfaces.values()) {
      surface.rectDirty = true;
      surface.opticsDirty = true;
    }
  };

  private handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      this.pauseLoop();
    } else if (this.hasPendingWork()) {
      this.wake();
    }
  };

  private ensureGlobalListeners(): void {
    if (this.listenersBound || typeof window === 'undefined') return;
    this.listenersBound = true;
    this.pointer.viewportWidth = window.innerWidth || 1280;
    this.pointer.viewportHeight = window.innerHeight || 800;
    this.pointer.scrollY = window.scrollY || 0;

    window.addEventListener('pointermove', this.handlePointerMove, {
      passive: true,
    });
    window.addEventListener('pointerleave', this.handlePointerLeave, {
      passive: true,
    });
    window.addEventListener('scroll', this.handleScroll, { passive: true });
    window.addEventListener('resize', this.handleResize, { passive: true });
    if (typeof document !== 'undefined') {
      document.addEventListener(
        'visibilitychange',
        this.handleVisibilityChange,
        { passive: true },
      );
    }
  }

  private detachGlobalListeners(): void {
    if (!this.listenersBound || typeof window === 'undefined') return;
    this.listenersBound = false;
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerleave', this.handlePointerLeave);
    window.removeEventListener('scroll', this.handleScroll);
    window.removeEventListener('resize', this.handleResize);
    if (typeof document !== 'undefined') {
      document.removeEventListener(
        'visibilitychange',
        this.handleVisibilityChange,
      );
    }
  }

  public isSleeping(): boolean {
    return this.rafId === null;
  }

  public getPointerField(): Readonly<PointerFieldState> {
    return this.pointer;
  }

  public registerSurface(
    element: HTMLElement,
    config?: GlassSurfaceConfig,
  ): () => void {
    this.ensureGlobalListeners();

    const merged: Required<GlassSurfaceConfig> = {
      ...DEFAULT_SURFACE_CONFIG,
      ...config,
    };

    const surface: RegisteredSurface = {
      element,
      config: merged,
      pressed: false,
      scaleSpring: createSpringState(1, 1),
      magnetXSpring: createSpringState(0, 0),
      magnetYSpring: createSpringState(0, 0),
      cachedRect: null,
      rectDirty: true,
      opticsDirty: true,
    };

    this.surfaces.set(element, surface);
    // Write calm resting CSS vars synchronously so first paint has zero pop
    this.writeRestingOptics(element);

    return () => {
      this.surfaces.delete(element);
      if (this.isIdleEmpty()) {
        this.pauseLoop();
      }
    };
  }

  public updateSurfaceConfig(
    element: HTMLElement,
    patch: Partial<GlassSurfaceConfig>,
  ): void {
    const surface = this.surfaces.get(element);
    if (!surface) return;
    surface.config = { ...surface.config, ...patch };
    surface.opticsDirty = true;
  }

  public setSurfacePressed(element: HTMLElement, pressed: boolean): void {
    const surface = this.surfaces.get(element);
    if (!surface || surface.pressed === pressed) return;
    surface.pressed = pressed;
    if (!surface.config.gelPress) return;

    const targetScale = pressed ? 0.965 : 1;
    if (qualityTierController.getEffectiveTier() === 'reduced') {
      surface.scaleSpring = createSpringState(targetScale, targetScale);
      this.applySurfaceTransform(surface);
      return;
    }

    surface.scaleSpring = {
      ...surface.scaleSpring,
      target: targetScale,
      settled: false,
    };
    this.wake();
  }

  public registerSpring(
    id: string | undefined,
    initial: number,
    preset: SpringPreset,
    onWrite: (state: SpringState) => void,
  ): SpringHandle {
    this.ensureGlobalListeners();
    const channelId = id || `lg-spring-${this.nextId++}`;
    const channel: SpringChannel = {
      id: channelId,
      state: createSpringState(initial, initial),
      preset,
      onWrite,
      dirty: false,
    };
    this.springs.set(channelId, channel);

    return {
      setTarget: (target: number) => {
        if (!Number.isFinite(target)) return;
        if (qualityTierController.getEffectiveTier() === 'reduced') {
          channel.state = createSpringState(target, target);
          channel.dirty = false;
          channel.onWrite(channel.state);
          return;
        }
        if (
          Math.abs(channel.state.target - target) < 1e-6 &&
          channel.state.settled
        ) {
          return;
        }
        channel.state = {
          ...channel.state,
          target,
          settled: false,
        };
        channel.dirty = true;
        this.wake();
      },
      jump: (value: number) => {
        if (!Number.isFinite(value)) return;
        channel.state = createSpringState(value, value);
        channel.dirty = false;
        channel.onWrite(channel.state);
      },
      impulse: (velocity: number) => {
        if (!Number.isFinite(velocity)) return;
        if (qualityTierController.getEffectiveTier() === 'reduced') return;
        channel.state = {
          ...channel.state,
          velocity: channel.state.velocity + velocity,
          settled: false,
        };
        channel.dirty = true;
        this.wake();
      },
      setPreset: (nextPreset: SpringPreset) => {
        channel.preset = nextPreset;
      },
      getState: () => channel.state,
      dispose: () => {
        this.springs.delete(channelId);
        if (this.isIdleEmpty()) {
          this.pauseLoop();
        }
      },
    };
  }

  public registerMultiSpring<K extends string>(
    id: string | undefined,
    initial: Record<K, number>,
    preset: SpringPreset,
    onWrite: (states: Record<K, SpringState>) => void,
  ): MultiSpringHandle<K> {
    this.ensureGlobalListeners();
    const channelId = id || `lg-mspring-${this.nextId++}`;
    const keys = Object.keys(initial) as K[];
    const states: Record<string, SpringState> = {};
    for (const key of keys) {
      states[key] = createSpringState(initial[key], initial[key]);
    }

    const channel: MultiSpringChannel = {
      id: channelId,
      keys,
      states,
      preset,
      onWrite: onWrite as (states: Record<string, SpringState>) => void,
      dirty: false,
    };
    this.multiSprings.set(channelId, channel);

    return {
      setTargets: (targets: Partial<Record<K, number>>) => {
        const reduced =
          qualityTierController.getEffectiveTier() === 'reduced';
        let changed = false;

        for (const key of keys) {
          const nextTarget = targets[key];
          if (typeof nextTarget !== 'number' || !Number.isFinite(nextTarget)) {
            continue;
          }
          const current = channel.states[key];
          if (reduced) {
            channel.states[key] = createSpringState(nextTarget, nextTarget);
            changed = true;
          } else if (
            Math.abs(current.target - nextTarget) > 1e-6 ||
            !current.settled
          ) {
            channel.states[key] = {
              ...current,
              target: nextTarget,
              settled: false,
            };
            changed = true;
          }
        }

        if (!changed) return;
        if (reduced) {
          channel.dirty = false;
          channel.onWrite(channel.states);
          return;
        }
        channel.dirty = true;
        this.wake();
      },
      jump: (values: Partial<Record<K, number>>) => {
        for (const key of keys) {
          const val = values[key];
          if (typeof val === 'number' && Number.isFinite(val)) {
            channel.states[key] = createSpringState(val, val);
          }
        }
        channel.dirty = false;
        channel.onWrite(channel.states);
      },
      setPreset: (nextPreset: SpringPreset) => {
        channel.preset = nextPreset;
      },
      getStates: () => channel.states as Record<K, Readonly<SpringState>>,
      dispose: () => {
        this.multiSprings.delete(channelId);
        if (this.isIdleEmpty()) {
          this.pauseLoop();
        }
      },
    };
  }

  private isIdleEmpty(): boolean {
    return (
      this.surfaces.size === 0 &&
      this.springs.size === 0 &&
      this.multiSprings.size === 0
    );
  }

  private hasPendingWork(): boolean {
    for (const spring of this.springs.values()) {
      if (!spring.state.settled || spring.dirty) return true;
    }
    for (const ms of this.multiSprings.values()) {
      if (ms.dirty) return true;
      for (const key of ms.keys) {
        if (!ms.states[key].settled) return true;
      }
    }
    for (const surface of this.surfaces.values()) {
      if (
        !surface.scaleSpring.settled ||
        !surface.magnetXSpring.settled ||
        !surface.magnetYSpring.settled ||
        surface.opticsDirty
      ) {
        return true;
      }
    }
    if (
      this.pointerDirty ||
      Math.abs(this.pointer.scrollVelocity) >= 0.5 ||
      (this.pointer.active &&
        (Math.hypot(
          this.pointer.x - this.pointer.smoothX,
          this.pointer.y - this.pointer.smoothY,
        ) >= 0.25 ||
          this.pointer.speed >= 1))
    ) {
      return true;
    }
    return false;
  }

  public wake(): void {
    if (this.rafId !== null) return;
    if (typeof document !== 'undefined' && document.hidden) {
      return;
    }
    if (typeof requestAnimationFrame !== 'function') {
      return;
    }
    this.lastTickMs = nowTimestamp();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private pauseLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
    this.lastTickMs = null;
  }

  private loop = (timestampMs: number): void => {
    this.rafId = null;
    if (typeof document !== 'undefined' && document.hidden) {
      this.lastTickMs = null;
      return;
    }

    this.tick(timestampMs);

    if (
      this.hasPendingWork() &&
      !(typeof document !== 'undefined' && document.hidden) &&
      typeof requestAnimationFrame === 'function'
    ) {
      this.rafId = requestAnimationFrame(this.loop);
    } else {
      this.lastTickMs = null;
    }
  };

  /**
   * Executes one complete Read -> Physics -> Batched DOM Write frame.
   * Exposed publicly for deterministic testing and frame verification.
   */
  public tick(nowMs: number = nowTimestamp()): void {
    const rawDeltaMs =
      this.lastTickMs === null ? 16.667 : Math.max(0.5, nowMs - this.lastTickMs);
    this.lastTickMs = nowMs;

    qualityTierController.recordFrame(rawDeltaMs, nowMs);
    const tier = qualityTierController.getEffectiveTier();
    const dtSeconds = Math.min(rawDeltaMs / 1000, 0.064);

    // ------------------------------------------------------------------
    // PHASE 1: Smooth global pointer & scroll momentum
    // ------------------------------------------------------------------
    let pointerMovedThisFrame = this.pointerDirty;
    this.pointerDirty = false;

    if (this.pointer.active) {
      const follow = 1 - Math.exp(-dtSeconds * 24);
      const prevSmoothX = this.pointer.smoothX;
      const prevSmoothY = this.pointer.smoothY;
      this.pointer.smoothX += (this.pointer.x - this.pointer.smoothX) * follow;
      this.pointer.smoothY += (this.pointer.y - this.pointer.smoothY) * follow;

      const residual = Math.hypot(
        this.pointer.x - this.pointer.smoothX,
        this.pointer.y - this.pointer.smoothY,
      );
      if (residual < 0.25) {
        this.pointer.smoothX = this.pointer.x;
        this.pointer.smoothY = this.pointer.y;
      }

      const moved = Math.hypot(
        this.pointer.smoothX - prevSmoothX,
        this.pointer.smoothY - prevSmoothY,
      );
      if (moved > 0.05) {
        pointerMovedThisFrame = true;
      }

      // Exponentially damp instantaneous pointer velocity so engine auto-sleeps at rest
      const velDecay = Math.exp(-dtSeconds * 16);
      this.pointer.vx *= velDecay;
      this.pointer.vy *= velDecay;
      this.pointer.speed = Math.hypot(this.pointer.vx, this.pointer.vy);
      if (this.pointer.speed < 1) {
        this.pointer.vx = 0;
        this.pointer.vy = 0;
        this.pointer.speed = 0;
      }
    }

    if (Math.abs(this.pointer.scrollVelocity) > 0) {
      this.pointer.scrollVelocity *= Math.exp(-dtSeconds * 12);
      if (Math.abs(this.pointer.scrollVelocity) < 0.5) {
        this.pointer.scrollVelocity = 0;
      }
    }

    // ------------------------------------------------------------------
    // PHASE 2: Step physics channels & batched DOM rect reads
    // ------------------------------------------------------------------
    const springWrites: SpringChannel[] = [];
    for (const channel of this.springs.values()) {
      if (!channel.state.settled || channel.dirty) {
        channel.state = stepSpring(channel.state, channel.preset, dtSeconds);
        channel.dirty = false;
        springWrites.push(channel);
      }
    }

    const multiSpringWrites: MultiSpringChannel[] = [];
    for (const ms of this.multiSprings.values()) {
      let anyActive = ms.dirty;
      for (const key of ms.keys) {
        if (!ms.states[key].settled) {
          anyActive = true;
          ms.states[key] = stepSpring(ms.states[key], ms.preset, dtSeconds);
        }
      }
      if (anyActive) {
        ms.dirty = false;
        multiSpringWrites.push(ms);
      }
    }

    const surfaceOpticsWrites: Array<{
      surface: RegisteredSurface;
      pxPct: number;
      pyPct: number;
      rimAngleDeg: number;
      highlightAlpha: number;
      tiltXDeg: number;
      tiltYDeg: number;
    }> = [];
    const surfaceTransformWrites: RegisteredSurface[] = [];

    for (const surface of this.surfaces.values()) {
      const cfg = surface.config;
      const shouldUpdateOptics =
        !cfg.disabled &&
        cfg.specular &&
        tier !== 'reduced' &&
        (surface.opticsDirty || pointerMovedThisFrame);

      if (shouldUpdateOptics) {
        if (surface.rectDirty || !surface.cachedRect) {
          const r = surface.element.getBoundingClientRect();
          surface.cachedRect = {
            left: r.left,
            top: r.top,
            width: r.width,
            height: r.height,
          };
          surface.rectDirty = false;
        }
        surface.opticsDirty = false;

        if (
          surface.cachedRect &&
          surface.cachedRect.width > 0 &&
          surface.cachedRect.height > 0
        ) {
          const optics = computeSurfaceOptics(surface.cachedRect, this.pointer, {
            magnetismPx: tier === 'ultra' ? cfg.magnetismPx : 0,
            maxTiltDeg: tier === 'ultra' ? cfg.maxTiltDeg : 0,
            attenuationRadiusPx: cfg.attenuationRadiusPx,
          });
          surfaceOpticsWrites.push({
            surface,
            pxPct: optics.pxPct,
            pyPct: optics.pyPct,
            rimAngleDeg: optics.rimAngleDeg,
            highlightAlpha: optics.highlightAlpha,
            tiltXDeg: optics.tiltXDeg,
            tiltYDeg: optics.tiltYDeg,
          });

          if (cfg.magnetismPx > 0 && tier === 'ultra') {
            if (Math.abs(surface.magnetXSpring.target - optics.magnetX) > 0.02) {
              surface.magnetXSpring = {
                ...surface.magnetXSpring,
                target: optics.magnetX,
                settled: false,
              };
            }
            if (Math.abs(surface.magnetYSpring.target - optics.magnetY) > 0.02) {
              surface.magnetYSpring = {
                ...surface.magnetYSpring,
                target: optics.magnetY,
                settled: false,
              };
            }
          }
        }
      } else if (surface.opticsDirty) {
        surface.opticsDirty = false;
      }

      let transformChanged = false;
      if (!surface.scaleSpring.settled) {
        surface.scaleSpring = stepSpring(
          surface.scaleSpring,
          cfg.spring,
          dtSeconds,
        );
        transformChanged = true;
      }
      if (!surface.magnetXSpring.settled) {
        surface.magnetXSpring = stepSpring(
          surface.magnetXSpring,
          'vessel',
          dtSeconds,
        );
        transformChanged = true;
      }
      if (!surface.magnetYSpring.settled) {
        surface.magnetYSpring = stepSpring(
          surface.magnetYSpring,
          'vessel',
          dtSeconds,
        );
        transformChanged = true;
      }

      if (transformChanged) {
        surfaceTransformWrites.push(surface);
      }
    }

    // ------------------------------------------------------------------
    // PHASE 3: Batched DOM Write Commit (Zero layout interleaving)
    // ------------------------------------------------------------------
    for (const channel of springWrites) {
      channel.onWrite(channel.state);
    }

    for (const ms of multiSpringWrites) {
      ms.onWrite(ms.states);
    }

    for (const item of surfaceOpticsWrites) {
      const style = item.surface.element.style;
      style.setProperty('--lg-px', `${item.pxPct}%`);
      style.setProperty('--lg-py', `${item.pyPct}%`);
      style.setProperty('--lg-rim-angle', `${item.rimAngleDeg}deg`);
      style.setProperty('--lg-highlight-alpha', String(item.highlightAlpha));
      style.setProperty('--lg-tilt-x', `${item.tiltXDeg}deg`);
      style.setProperty('--lg-tilt-y', `${item.tiltYDeg}deg`);
    }

    for (const surface of surfaceTransformWrites) {
      this.applySurfaceTransform(surface);
    }
  }

  private writeRestingOptics(element: HTMLElement): void {
    const style = element.style;
    style.setProperty('--lg-px', '50%');
    style.setProperty('--lg-py', '18%');
    style.setProperty('--lg-rim-angle', '135deg');
    style.setProperty('--lg-highlight-alpha', '0.22');
    style.setProperty('--lg-tilt-x', '0deg');
    style.setProperty('--lg-tilt-y', '0deg');
  }

  private applySurfaceTransform(surface: RegisteredSurface): void {
    const mx = surface.magnetXSpring.position;
    const my = surface.magnetYSpring.position;
    const scale = surface.scaleSpring.position;
    const isIdentity =
      Math.abs(mx) < 0.01 &&
      Math.abs(my) < 0.01 &&
      Math.abs(scale - 1) < 0.0005;

    if (isIdentity) {
      surface.element.style.transform = '';
      return;
    }

    surface.element.style.transform = `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
  }

  public resetForTests(): void {
    this.pauseLoop();
    this.detachGlobalListeners();
    this.surfaces.clear();
    this.springs.clear();
    this.multiSprings.clear();
    this.pointerDirty = false;
    this.lastTickMs = null;
    this.pointer = {
      x: 0,
      y: 0,
      smoothX: 0,
      smoothY: 0,
      vx: 0,
      vy: 0,
      speed: 0,
      active: false,
      pointerType: 'unknown',
      scrollY: 0,
      scrollVelocity: 0,
      viewportWidth: 1280,
      viewportHeight: 800,
    };
  }
}

export const liquidGlassEngine = new LiquidGlassEngine();
