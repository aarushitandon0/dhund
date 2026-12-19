import type Lenis from 'lenis';

let instance: Lenis | null = null;

export function setLenis(l: Lenis | null) {
  instance = l;
}

/** Gentle ease in and out for the 1.4 s ride-entry scroll. */
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function maxScrollY(): number {
  return Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
}

let cancelActive: (() => void) | null = null;

/**
 * Scroll to a vertical position over `duration` seconds with an ease in/out.
 * The visitor keeps control: any wheel, touch or scroll-key input stops the
 * transition immediately and leaves them where they are. Reduced motion jumps
 * straight there.
 */
export function scrollToY(top: number, duration = 1.4): void {
  cancelActive?.();
  cancelActive = null;
  const target = Math.max(0, Math.min(maxScrollY(), Math.round(top)));
  if (prefersReducedMotion()) {
    window.scrollTo(0, target);
    return;
  }

  interface LenisLike {
    isStopped: boolean;
    scrollTo: (target: number, opts?: Record<string, unknown>) => void;
    animate?: { stop: () => void };
    isScrolling?: false | 'smooth' | 'native';
    animatedScroll?: number;
    targetScroll?: number;
  }
  const lenis = instance as unknown as LenisLike | null;

  if (lenis && !lenis.isStopped) {
    let done = false;
    const cleanup = () => {
      window.removeEventListener('wheel', onUser, true);
      window.removeEventListener('touchstart', onUser, true);
      window.removeEventListener('keydown', onKey, true);
      if (cancelActive === cancel) cancelActive = null;
    };
    const cancel = () => {
      if (done) return;
      done = true;
      cleanup();
      // Stop the programmatic tween and sync Lenis to where the page is now,
      // so the visitor's own scroll takes over from this point.
      lenis.animate?.stop();
      lenis.isScrolling = false;
      const now = window.scrollY;
      lenis.animatedScroll = now;
      lenis.targetScroll = now;
    };
    const onUser = () => cancel();
    const onKey = (e: KeyboardEvent) => {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(e.key)) cancel();
    };
    window.addEventListener('wheel', onUser, { capture: true, passive: true });
    window.addEventListener('touchstart', onUser, { capture: true, passive: true });
    window.addEventListener('keydown', onKey, { capture: true });
    cancelActive = cancel;
    lenis.scrollTo(target, {
      duration,
      easing: easeInOutCubic,
      lock: false,
      force: true,
      onComplete: () => {
        done = true;
        cleanup();
      },
    });
    return;
  }

  // Fallback (no Lenis, e.g. before it mounts): animate with rAF, cancelable too.
  const from = window.scrollY;
  const start = performance.now();
  let raf = 0;
  let done = false;
  const cleanup = () => {
    window.removeEventListener('wheel', onUser, true);
    window.removeEventListener('touchstart', onUser, true);
    window.removeEventListener('keydown', onKey, true);
    if (cancelActive === cancel) cancelActive = null;
  };
  const cancel = () => {
    if (done) return;
    done = true;
    if (raf) cancelAnimationFrame(raf);
    cleanup();
  };
  const onUser = () => cancel();
  const onKey = (e: KeyboardEvent) => {
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(e.key)) cancel();
  };
  window.addEventListener('wheel', onUser, { capture: true, passive: true });
  window.addEventListener('touchstart', onUser, { capture: true, passive: true });
  window.addEventListener('keydown', onKey, { capture: true });
  cancelActive = cancel;
  const step = (now: number) => {
    if (done) return;
    const p = Math.min(1, (now - start) / (duration * 1000));
    window.scrollTo(0, from + (target - from) * easeInOutCubic(p));
    if (p < 1) raf = requestAnimationFrame(step);
    else {
      done = true;
      cleanup();
    }
  };
  raf = requestAnimationFrame(step);
}

export function scrollToTarget(target: string | number, opts?: { offset?: number; duration?: number }) {
  const duration = opts?.duration ?? 1.4;
  if (typeof target === 'number') {
    scrollToY(target, duration);
    return;
  }
  const el = document.querySelector(target) as HTMLElement | null;
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY + (opts?.offset ?? 0);
  scrollToY(top, duration);
}

/** The top of the animated ride story (step 01 fully visible). */
export function scrollToRideStart(duration = 1.4): void {
  const el = document.getElementById('ride');
  if (!el) return;
  scrollToY(el.getBoundingClientRect().top + window.scrollY, duration);
}

/** The "Three ideas. One route." section. */
export function scrollToHowItWorks(duration = 1.4): void {
  const el = document.getElementById('how-it-works');
  if (!el) return;
  scrollToY(el.getBoundingClientRect().top + window.scrollY, duration);
}

/**
 * The top-bar "How it works" button:
 * - from the hero or from below the ride story: ride into the start of the
 *   ride story (step 01)
 * - from inside the ride story: go on to "Three ideas. One route."
 */
export function goToHowItWorks(): void {
  const ride = document.getElementById('ride');
  if (!ride) {
    scrollToHowItWorks();
    return;
  }
  const rect = ride.getBoundingClientRect();
  const insideRideStory = rect.top <= 1 && rect.bottom > 1;
  if (insideRideStory) scrollToHowItWorks();
  else scrollToRideStart();
}
