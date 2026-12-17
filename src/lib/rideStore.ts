/**
 * Mutable store for the ride's 4 Hz HUD numbers. The ride loop writes into it
 * at most 4 times per second; the HUD and the phone mock-ups subscribe and
 * update their DOM nodes directly, so no React render happens per frame.
 */
export interface RideSnapshot {
  nextStopDistM: number | null;
  nextStopName: string | null;
  nextStopKind: string | null;
  /** Distance to the next mapped stop (or the end of the route when none ahead), rounded to 10 m. */
  gapAheadM: number;
  /** Gap limit the bar is measured against, from the plan. */
  limitM: number;
  remainingM: number;
  remainingMin: number;
  /** 0..1 along the route. */
  progress: number;
  arrived: boolean;
  /** "Passed: name" while the 2 s toast is showing. */
  toast: string | null;
  totalMinutes: number;
  longestGapM: number;
  /** Departure time + route minutes, e.g. "6:13". */
  arrivalClock: string;
}

export const EMPTY_RIDE: RideSnapshot = {
  nextStopDistM: null,
  nextStopName: null,
  nextStopKind: null,
  gapAheadM: 0,
  limitM: 0,
  remainingM: 0,
  remainingMin: 0,
  progress: 0,
  arrived: false,
  toast: null,
  totalMinutes: 0,
  longestGapM: 0,
  arrivalClock: '',
};

export interface RideStore {
  current: RideSnapshot;
  subscribe: (fn: (s: RideSnapshot) => void) => () => void;
}

export function createRideStore(initial: RideSnapshot = EMPTY_RIDE): {
  store: RideStore;
  set: (s: RideSnapshot) => void;
} {
  const subscribers = new Set<(s: RideSnapshot) => void>();
  const store: RideStore = {
    current: initial,
    subscribe(fn) {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
  };
  const set = (s: RideSnapshot) => {
    store.current = s;
    subscribers.forEach((fn) => fn(s));
  };
  return { store, set };
}
