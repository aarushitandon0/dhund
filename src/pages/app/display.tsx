import { useEffect, useRef } from 'react';
import { easeOutCubic, lerp } from '../../lib/geo';

export interface PlannerDisplay {
  fastestGap: number;
  dhundhGap: number;
  extraMin: number;
  arrivalMin: number;
  fastestArrivalMin: number;
}

/**
 * A tiny mutable value store for the result numbers. The tween writes into it
 * and notifies subscribers, which update their DOM nodes directly — so the
 * 0.5 s route change never re-renders React per frame.
 */
export interface DisplayStore {
  current: PlannerDisplay;
  subscribe: (fn: (d: PlannerDisplay) => void) => () => void;
}

function createStore(initial: PlannerDisplay) {
  const subscribers = new Set<(d: PlannerDisplay) => void>();
  const store: DisplayStore = {
    current: initial,
    subscribe(fn) {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
  };
  const set = (d: PlannerDisplay) => {
    store.current = d;
    subscribers.forEach((fn) => fn(d));
  };
  return { store, set };
}

export function useTweenedDisplay(targets: PlannerDisplay, enabled: boolean): DisplayStore {
  const ref = useRef<ReturnType<typeof createStore> | null>(null);
  if (!ref.current) ref.current = createStore(targets);
  const { store, set } = ref.current;
  const key = `${targets.fastestGap},${targets.dhundhGap},${targets.extraMin},${targets.arrivalMin},${targets.fastestArrivalMin}`;
  const firstRef = useRef(true);

  useEffect(() => {
    if (!enabled || firstRef.current) {
      firstRef.current = false;
      set(targets);
      return;
    }
    const from = { ...store.current };
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - t0) / 500));
      const e = easeOutCubic(t);
      set({
        fastestGap: lerp(from.fastestGap, targets.fastestGap, e),
        dhundhGap: lerp(from.dhundhGap, targets.dhundhGap, e),
        extraMin: lerp(from.extraMin, targets.extraMin, e),
        arrivalMin: lerp(from.arrivalMin, targets.arrivalMin, e),
        fastestArrivalMin: lerp(from.fastestArrivalMin, targets.fastestArrivalMin, e),
      });
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  return store;
}

/** A text node that follows the display store without React re-renders. */
export function DisplayText({
  store,
  format,
  className,
}: {
  store: DisplayStore;
  format: (d: PlannerDisplay) => string;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = (d: PlannerDisplay) => {
      el.textContent = format(d);
    };
    apply(store.current);
    return store.subscribe(apply);
  }, [store, format]);
  return (
    <span ref={ref} className={className}>
      {format(store.current)}
    </span>
  );
}
