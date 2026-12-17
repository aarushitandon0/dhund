import type { LngLat } from '../data/dhundh';
import { haversine, offsetPoint } from './geo';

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

/** Plain-words stop kind for the HUD. */
export function stopKindLabel(kind: string): string {
  if (kind === 'hospital') return 'hospital';
  if (kind === 'fuel') return 'fuel station';
  if (kind === 'pharmacy') return 'pharmacy';
  return kind;
}
