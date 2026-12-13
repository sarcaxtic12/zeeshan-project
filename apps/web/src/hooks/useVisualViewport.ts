import { useEffect } from 'react';

const IOS_BLUR_HEAL_DELAY_MS = 140;

function isTextInputElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName.toUpperCase();
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    (el as HTMLElement).isContentEditable
  );
}

/**
 * Tracks mobile software keyboard height and visual viewport height via rAF,
 * publishing `--keyboard-inset` and `--vv-height` on `document.documentElement`,
 * plus a 140ms iOS Safari blur scroll-heal pass (AC-12).
 */
export function useVisualViewport(): void {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const root = document.documentElement;
    const vv = window.visualViewport;
    let rafId: number | null = null;
    let blurTimer: ReturnType<typeof setTimeout> | null = null;

    const applyMetrics = () => {
      rafId = null;
      if (!vv) {
        root.style.setProperty('--keyboard-inset', '0px');
        root.style.setProperty('--vv-height', `${window.innerHeight}px`);
        return;
      }

      const layoutHeight = window.innerHeight;
      const vvHeight = Math.max(0, Math.round(vv.height));
      const keyboardInset = Math.max(
        0,
        Math.round(layoutHeight - vv.height - vv.offsetTop),
      );
      root.style.setProperty('--vv-height', `${vvHeight}px`);
      root.style.setProperty('--keyboard-inset', `${keyboardInset}px`);
    };

    const scheduleMetrics = () => {
      if (rafId !== null) return;
      if (typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(applyMetrics);
      } else {
        applyMetrics();
      }
    };

    const onFocusOut = (event: FocusEvent) => {
      if (!isTextInputElement(event.target as Element | null)) return;
      if (blurTimer !== null) clearTimeout(blurTimer);
      blurTimer = setTimeout(() => {
        blurTimer = null;
        scheduleMetrics();
        if (!isTextInputElement(document.activeElement)) {
          window.scrollTo({
            top: Math.max(0, window.scrollY),
            left: 0,
            behavior: 'auto',
          });
        }
      }, IOS_BLUR_HEAL_DELAY_MS);
    };

    applyMetrics();
    vv?.addEventListener('resize', scheduleMetrics);
    vv?.addEventListener('scroll', scheduleMetrics);
    window.addEventListener('resize', scheduleMetrics);
    document.addEventListener('focusout', onFocusOut);

    return () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      if (blurTimer !== null) clearTimeout(blurTimer);
      vv?.removeEventListener('resize', scheduleMetrics);
      vv?.removeEventListener('scroll', scheduleMetrics);
      window.removeEventListener('resize', scheduleMetrics);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);
}
