import { useCallback, useEffect, useRef } from 'react';
import { liquidGlassEngine, type MultiSpringHandle } from './engine';
import { computeDropletDeformation } from './optics';
import { qualityTierController } from './qualityTier';
import type { DropletRect, SpringPreset } from './types';

export interface UseDropletMorphOptions {
  containerRef: React.MutableRefObject<HTMLElement | null> | React.RefObject<HTMLElement>;
  activeKey: string;
  getItemElement: (key: string) => HTMLElement | null;
  preset?: SpringPreset;
  disabled?: boolean;
}

export interface UseDropletMorphResult {
  dropletRef: React.MutableRefObject<HTMLSpanElement | null>;
  syncGeometry: (immediate?: boolean) => void;
}

function measureRelativeRect(
  container: HTMLElement,
  item: HTMLElement,
): DropletRect | null {
  const cRect = container.getBoundingClientRect();
  const iRect = item.getBoundingClientRect();

  // Fallback to offset properties if jsdom/layout returns zeroed DOMRect
  if (iRect.width === 0 && item.offsetWidth > 0) {
    return {
      x: item.offsetLeft,
      y: item.offsetTop,
      width: item.offsetWidth,
      height: item.offsetHeight,
    };
  }

  if (iRect.width <= 0 || iRect.height <= 0) {
    return null;
  }

  return {
    x: iRect.left - cRect.left + container.scrollLeft,
    y: iRect.top - cRect.top + container.scrollTop,
    width: iRect.width,
    height: iRect.height,
  };
}

/**
 * Powers the liquid droplet active indicator across GlassPillDock and GlassSegmentedPill.
 * Smoothly glides between active pill targets with velocity-driven squash-and-stretch
 * mutated directly in LiquidGlassEngine's batched rAF commit pass (zero React re-renders).
 */
export function useDropletMorph(
  options: UseDropletMorphOptions,
): UseDropletMorphResult {
  const {
    containerRef,
    activeKey,
    getItemElement,
    preset = 'droplet',
    disabled = false,
  } = options;

  const dropletRef = useRef<HTMLSpanElement | null>(null);
  const springRef = useRef<MultiSpringHandle<'x' | 'y' | 'width' | 'height'> | null>(
    null,
  );
  const initializedRef = useRef(false);

  const writeDropletDom = useCallback(
    (
      x: number,
      y: number,
      width: number,
      height: number,
      vx: number,
      vy: number,
    ) => {
      const droplet = dropletRef.current;
      if (!droplet) return;

      if (width <= 0 || height <= 0) {
        droplet.style.opacity = '0';
        return;
      }

      const tier = qualityTierController.getEffectiveTier();
      const deform =
        tier === 'reduced' || disabled
          ? { stretchX: 1, stretchY: 1, speed: 0 }
          : computeDropletDeformation(vx, vy);

      droplet.style.opacity = '1';
      droplet.style.width = `${Math.max(1, width).toFixed(2)}px`;
      droplet.style.height = `${Math.max(1, height).toFixed(2)}px`;
      droplet.style.setProperty('--lg-stretch-x', String(deform.stretchX));
      droplet.style.setProperty('--lg-stretch-y', String(deform.stretchY));
      droplet.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${deform.stretchX}, ${deform.stretchY})`;
    },
    [disabled],
  );

  useEffect(() => {
    const handle = liquidGlassEngine.registerMultiSpring(
      undefined,
      { x: 0, y: 0, width: 0, height: 0 },
      preset,
      (states) => {
        writeDropletDom(
          states.x.position,
          states.y.position,
          states.width.position,
          states.height.position,
          states.x.velocity,
          states.y.velocity,
        );
      },
    );
    springRef.current = handle;

    return () => {
      handle.dispose();
      springRef.current = null;
      initializedRef.current = false;
    };
  }, [preset, writeDropletDom]);

  const syncGeometry = useCallback(
    (immediate = false) => {
      const container = containerRef.current;
      const item = getItemElement(activeKey);
      const spring = springRef.current;
      if (!container || !item || !spring) return;

      const rect = measureRelativeRect(container, item);
      if (!rect) return;

      const shouldJump =
        immediate ||
        disabled ||
        !initializedRef.current ||
        qualityTierController.getEffectiveTier() === 'reduced';

      initializedRef.current = true;

      if (shouldJump) {
        spring.jump(rect);
      } else {
        spring.setTargets(rect);
      }
    },
    [activeKey, containerRef, disabled, getItemElement],
  );

  useEffect(() => {
    syncGeometry(false);
    if (typeof requestAnimationFrame !== 'function') return;
    const raf = requestAnimationFrame(() => syncGeometry(false));
    return () => {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(raf);
      }
    };
  }, [activeKey, syncGeometry]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleResize = () => syncGeometry(true);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(handleResize);
      observer.observe(container);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', handleResize, { passive: true });
    }

    return () => {
      observer?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', handleResize);
      }
    };
  }, [containerRef, syncGeometry]);

  return { dropletRef, syncGeometry };
}
