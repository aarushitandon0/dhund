/**
 * One shared clock for every view.
 *
 * All three cities are in India, so every time shown in the app is India
 * Standard Time (Asia/Kolkata, UTC+5:30, no daylight saving), whatever time
 * zone the visitor's browser is set to. Times are formatted like "5:31 PM".
 *
 * Demo mode keeps the fixed 6:00 AM departure for the Lucknow demo trip.
 * Live mode (every other trip) departs now.
 */

/** India Standard Time is UTC+5:30 all year. */
export const IST_OFFSET_MIN = 5 * 60 + 30;

/** Demo mode departure: 6:00 AM. */
export const DEMO_DEPARTURE_MIN = 6 * 60;

export type TripTimeMode = 'demo' | 'live';

/** Minutes after midnight in India time for an epoch time (ms). */
export function istMinutesOfDay(ms: number): number {
  const total = Math.floor(ms / 60000) + IST_OFFSET_MIN;
  return ((total % 1440) + 1440) % 1440;
}

/** Minutes after midnight -> "5:31 PM". Wraps past midnight (1447 -> "12:07 AM"). */
export function formatClock12(minutesAfterMidnight: number): string {
  const total = ((Math.round(minutesAfterMidnight) % 1440) + 1440) % 1440;
  const h24 = Math.floor(total / 60);
  const m = total % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** Epoch time (ms) -> "5:31 PM" in India time. */
export function formatIstClock(ms: number): string {
  return formatClock12(istMinutesOfDay(ms));
}

/** Epoch time (ms) -> "5:31 PM IST" in India time. */
export function formatIstClockWithZone(ms: number): string {
  return `${formatIstClock(ms)} IST`;
}

/** ISO timestamp -> "5:00 PM" in India time, or null when it cannot be read. */
export function formatIstIso(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return formatIstClock(ms);
}

/**
 * Age of a reading in plain words: "reading from 3 hours ago" when it is more
 * than two hours old, otherwise null.
 */
export function staleReadingText(observedIso: string | null | undefined, nowMs: number): string | null {
  if (!observedIso) return null;
  const obs = Date.parse(observedIso);
  if (!Number.isFinite(obs)) return null;
  const ageMs = nowMs - obs;
  if (ageMs <= 2 * 60 * 60 * 1000) return null;
  const hours = Math.floor(ageMs / (60 * 60 * 1000));
  if (hours >= 1) return `reading from ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const mins = Math.max(1, Math.floor(ageMs / 60000));
  return `reading from ${mins} min ago`;
}

export interface TripClock {
  mode: TripTimeMode;
  /** Minutes after midnight in India time when the trip departs. */
  departureMin: number;
  /** "Demo · departs 6:00 AM" or "Depart now · 5:31 PM". */
  departureLabel: string;
  /** Arrival minutes after midnight for a route taking `minutes`. */
  arrivalMin: (minutes: number) => number;
  /** Arrival clock, e.g. "6:14 PM", for a route taking `minutes`. */
  arrivalClock: (minutes: number) => string;
}

/**
 * The trip's departure and arrival times for the current mode.
 * Demo: departs 6:00 AM. Live: departs now, in India time.
 */
export function tripClock(mode: TripTimeMode, nowMs: number): TripClock {
  const departureMin = mode === 'demo' ? DEMO_DEPARTURE_MIN : istMinutesOfDay(nowMs);
  const departureLabel =
    mode === 'demo'
      ? `Demo · departs ${formatClock12(departureMin)}`
      : `Depart now · ${formatClock12(departureMin)}`;
  return {
    mode,
    departureMin,
    departureLabel,
    arrivalMin: (minutes: number) => departureMin + minutes,
    arrivalClock: (minutes: number) => formatClock12(departureMin + minutes),
  };
}
