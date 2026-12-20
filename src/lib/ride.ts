import type { LngLat } from '../data/dhundh';
import { haversine, offsetPoint } from './geo.ts';

/** A route geometry with cumulative distance per vertex, built once per ride. */
export interface RideLine {
  coords: LngLat[];
  /** Metres along the line at each vertex. */
  cum: number[];
  /** Total length along the geometry in metres. */
  total: number;
}

export function buildRideLine(coords: LngLat[]): RideLine {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(cum[i - 1] + haversine(coords[i - 1], coords[i]));
  }
  return { coords, cum, total: cum[cum.length - 1] ?? 0 };
}

/** Largest vertex index i with cum[i] <= d, clamped so i + 1 exists. */
function segmentIndex(line: RideLine, d: number): number {
  const { cum } = line;
  if (cum.length < 2) return 0;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid - 1;
  }
  return Math.min(lo, cum.length - 2);
}

/** Point at distance d (metres) along the line, binary search + interpolation. */
export function pointAt(line: RideLine, d: number): LngLat {
  const { coords, cum } = line;
  if (coords.length === 0) return [0, 0];
  if (coords.length === 1) return coords[0];
  const dd = Math.max(0, Math.min(line.total, d));
  const i = segmentIndex(line, dd);
  const seg = cum[i + 1] - cum[i] || 1;
  const t = (dd - cum[i]) / seg;
  const a = coords[i];
  const b = coords[i + 1];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Compass bearing (degrees clockwise from north) from a to b. */
export function bearingBetween(a: LngLat, b: LngLat): number {
  const p1 = (a[1] * Math.PI) / 180;
  const p2 = (b[1] * Math.PI) / 180;
  const dl = ((b[0] - a[0]) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) * (180 / Math.PI) + 360) % 360;
}

/** Heading (compass bearing) of the line at distance d. */
export function bearingAt(line: RideLine, d: number): number {
  const { coords, cum } = line;
  if (coords.length < 2) return 0;
  const dd = Math.max(0, Math.min(line.total, d));
  let i = segmentIndex(line, dd);
  while (i < coords.length - 2 && cum[i + 1] - cum[i] < 0.01) i++;
  return bearingBetween(coords[i], coords[i + 1]);
}

/** Shortest signed angular difference from `from` to `to`, in (-180, 180]. */
export function shortestAngle(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

/** Move `current` toward `target` by `alpha` (0..1) along the shortest arc. */
export function smoothAngle(current: number, target: number, alpha: number): number {
  return (current + shortestAngle(current, target) * alpha + 360) % 360;
}

/** Sub-line between two distances (metres), using the precomputed cumulative lengths. */
export function sliceWithCum(line: RideLine, fromM: number, toM: number): LngLat[] {
  const { coords, cum } = line;
  if (coordsSafe(coords)) return [];
  const total = line.total;
  const from = Math.max(0, Math.min(total, fromM));
  const to = Math.max(from, Math.min(total, toM));
  if (to - from < 0.5) return [];
  const out: LngLat[] = [pointAt(line, from)];
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= from + 0.5) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < coords.length && cum[i] < to - 0.5; i++) out.push(coords[i]);
  out.push(pointAt(line, to));
  return out;
}

function coordsSafe(coords: LngLat[]): boolean {
  return coords.length < 2;
}

/** Fan polygon ahead of the rider: `lengthM` long, `halfAngleDeg` either side of heading. */
export function headlightCone(
  pos: LngLat,
  headingDeg: number,
  lengthM = 80,
  halfAngleDeg = 25,
  steps = 8,
): LngLat[] {
  const pts: LngLat[] = [pos];
  const start = headingDeg - halfAngleDeg;
  for (let i = 0; i <= steps; i++) {
    const b = start + (2 * halfAngleDeg * i) / steps;
    pts.push(offsetPoint(pos, lengthM, b));
  }
  pts.push(pos);
  return pts;
}

/** Distances in the HUD are rounded to 10 m. */
export function round10(m: number): number {
  return Math.max(0, Math.round(m / 10) * 10);
}

export interface RouteProjection {
  /** Distance along the route to the nearest point, in metres. */
  alongM: number;
  /** Straight-line distance from the position to the route, in metres. */
  distanceM: number;
  /** The nearest point on the route. */
  point: LngLat;
}

/**
 * Nearest point on a route polyline to a position (local flat projection).
 * Used by live follow mode to split the route into covered and remaining.
 */
export function projectOnRoute(line: RideLine, pos: LngLat): RouteProjection {
  const { coords, cum } = line;
  if (coords.length === 0) return { alongM: 0, distanceM: Infinity, point: pos };
  if (coords.length === 1) {
    return { alongM: 0, distanceM: haversine(pos, coords[0]), point: coords[0] };
  }
  const lat0 = (pos[1] * Math.PI) / 180;
  const kx = 111320 * Math.cos(lat0);
  const ky = 110540;
  const px = pos[0] * kx;
  const py = pos[1] * ky;
  let best: RouteProjection = { alongM: 0, distanceM: Infinity, point: coords[0] };
  for (let i = 0; i < coords.length - 1; i++) {
    const a = coords[i];
    const b = coords[i + 1];
    const ax = a[0] * kx;
    const ay = a[1] * ky;
    const bx = b[0] * kx;
    const by = b[1] * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const seg2 = dx * dx + dy * dy;
    let t = seg2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / seg2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + dx * t;
    const qy = ay + dy * t;
    const dist = Math.hypot(px - qx, py - qy);
    if (dist < best.distanceM) {
      const segLen = cum[i + 1] - cum[i];
      best = {
        alongM: cum[i] + segLen * t,
        distanceM: dist,
        point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
      };
    }
  }
  return best;
}

/**
 * Is a rider off the planned route? A poor-accuracy fix is never treated as
 * proof of being off-route; the threshold grows with the reported accuracy.
 */
export function isOffRoute(distanceM: number, accuracyM: number): boolean {
  if (!Number.isFinite(distanceM) || !Number.isFinite(accuracyM)) return false;
  if (accuracyM > 120) return false;
  const threshold = Math.max(45, Math.min(accuracyM, 90) * 1.2 + 20);
  return distanceM > threshold;
}

/** A heading is reliable enough to rotate the map only when moving with a good fix. */
export function isHeadingReliable(
  heading: number | null | undefined,
  speedMps: number | null | undefined,
  accuracyM: number,
): boolean {
  return (
    typeof heading === 'number' &&
    Number.isFinite(heading) &&
    typeof speedMps === 'number' &&
    Number.isFinite(speedMps) &&
    speedMps >= 1.5 &&
    accuracyM <= 100
  );
}

/** Closed polygon around a point for the live accuracy circle. */
export function accuracyCircle(center: LngLat, radiusM: number, steps = 48): LngLat[] {
  const r = Math.max(1, radiusM);
  const pts: LngLat[] = [];
  for (let i = 0; i < steps; i++) {
    pts.push(offsetPoint(center, r, (360 * i) / steps));
  }
  pts.push(pts[0]);
  return pts;
}

/** Plain-words stop kind for the HUD. */
export function stopKindLabel(kind: string): string {
  if (kind === 'hospital') return 'hospital';
  if (kind === 'fuel') return 'fuel station';
  if (kind === 'pharmacy') return 'pharmacy';
  return kind;
}

/** Distance left along the route (metres) from an along-route position. */
export function remainingAlongRoute(line: RideLine, alongM: number): number {
  const total = Math.max(0, line.total);
  return Math.max(0, total - Math.max(0, Math.min(total, alongM)));
}

/**
 * Minutes left from the route's own speed model for the remaining part:
 * the route's minutes are spread evenly over its distance.
 */
export function minutesForDistance(totalMinutes: number, remainingM: number, totalM: number): number {
  if (!(totalM > 0) || !(totalMinutes > 0)) return 0;
  const left = Math.max(0, Math.min(totalM, remainingM));
  return totalMinutes * (left / totalM);
}

/** Off-route rule for live rides: more than 60 m from the route, 3 readings in a row. */
export const OFF_ROUTE_M = 60;
export const OFF_ROUTE_READINGS = 3;
/** Within this many metres of the drop counts as arrived. */
export const ARRIVAL_M = 40;
/** Accuracy worse than this shows "Location is approximate". */
export const POOR_ACCURACY_M = 100;

/** True when a live reading is more than 60 m from the planned route. */
export function beyondRoute(distanceM: number): boolean {
  return Number.isFinite(distanceM) && distanceM > OFF_ROUTE_M;
}

/** Next off-route streak after one reading, and whether it means off the route. */
export function offRouteStreak(
  streak: number,
  distanceM: number,
  accuracyM: number,
): { streak: number; offRoute: boolean } {
  // A very poor fix is not proof of being off the route.
  const beyond = accuracyM <= POOR_ACCURACY_M && beyondRoute(distanceM);
  const next = beyond ? streak + 1 : 0;
  return { streak: next, offRoute: next >= OFF_ROUTE_READINGS };
}

/** Arrived: within 40 m of the drop. */
export function arrivedAtDrop(distanceToDropM: number, remainingAlongM: number): boolean {
  return (
    (Number.isFinite(distanceToDropM) && distanceToDropM <= ARRIVAL_M) ||
    (Number.isFinite(remainingAlongM) && remainingAlongM <= ARRIVAL_M)
  );
}
