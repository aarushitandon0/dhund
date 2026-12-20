export type LngLat = [number, number];

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres between two [lng, lat] points. */
export function haversine(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Cumulative distance in metres at each vertex of a line. */
export function cumulativeLengths(coords: LngLat[]): number[] {
  const out = [0];
  for (let i = 1; i < coords.length; i++) out.push(out[i - 1] + haversine(coords[i - 1], coords[i]));
  return out;
}

export function lineLength(coords: LngLat[]): number {
  const c = cumulativeLengths(coords);
  return c[c.length - 1] ?? 0;
}

/** Point at a given distance (metres) along a line. */
export function pointAtDistance(coords: LngLat[], distance: number): LngLat {
  if (coords.length === 0) return [0, 0];
  if (coords.length === 1) return coords[0];
  const cum = cumulativeLengths(coords);
  const total = cum[cum.length - 1];
  const d = Math.max(0, Math.min(total, distance));
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < d) i++;
  const seg = cum[i + 1] - cum[i] || 1;
  const t = (d - cum[i]) / seg;
  const a = coords[i];
  const b = coords[i + 1];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Sub-line between two distances (metres) along a line. */
export function sliceLine(coords: LngLat[], fromM: number, toM: number): LngLat[] {
  const cum = cumulativeLengths(coords);
  const total = cum[cum.length - 1] ?? 0;
  const from = Math.max(0, Math.min(total, fromM));
  const to = Math.max(from, Math.min(total, toM));
  if (to - from < 0.5) return [];
  const out: LngLat[] = [pointAtDistance(coords, from)];
  for (let i = 0; i < coords.length; i++) {
    if (cum[i] > from + 0.5 && cum[i] < to - 0.5) out.push(coords[i]);
  }
  out.push(pointAtDistance(coords, to));
  return out;
}

/** First `fraction` (0..1) of a line by distance. */
export function sliceLineFraction(coords: LngLat[], fraction: number): LngLat[] {
  const total = lineLength(coords);
  return sliceLine(coords, 0, total * Math.max(0, Math.min(1, fraction)));
}

/** Resample a line to exactly n points, evenly spaced by distance. */
export function resampleLine(coords: LngLat[], n: number): LngLat[] {
  const total = lineLength(coords);
  const out: LngLat[] = [];
  for (let i = 0; i < n; i++) {
    out.push(pointAtDistance(coords, total * (i / (n - 1 || 1))));
  }
  return out;
}

const M_PER_DEG = 111320;

/** Local equirectangular projection of a point into metres relative to `origin`. */
function localMetres(p: LngLat, origin: LngLat): [number, number] {
  const kx = Math.cos((origin[1] * Math.PI) / 180);
  return [(p[0] - origin[0]) * kx * M_PER_DEG, (p[1] - origin[1]) * M_PER_DEG];
}

/** Distance in metres from a point to a line (min over its segments). */
export function distanceToLine(point: LngLat, coords: LngLat[]): number {
  if (coords.length === 0) return Infinity;
  if (coords.length === 1) return haversine(point, coords[0]);
  let best = Infinity;
  const [px, py] = [0, 0];
  const a = localMetres(coords[0], point);
  let ax = a[0];
  let ay = a[1];
  for (let i = 1; i < coords.length; i++) {
    const b = localMetres(coords[i], point);
    const bx = b[0];
    const by = b[1];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const d = Math.hypot(px - cx, py - cy);
    if (d < best) best = d;
    ax = bx;
    ay = by;
  }
  return best;
}

/** Point `metres` away from `coord` along a compass bearing (degrees clockwise from north). */
export function offsetPoint(coord: LngLat, metres: number, bearingDeg = 0): LngLat {
  const br = (bearingDeg * Math.PI) / 180;
  const dLat = (metres * Math.cos(br)) / M_PER_DEG;
  const dLng = (metres * Math.sin(br)) / (M_PER_DEG * Math.cos((coord[1] * Math.PI) / 180));
  return [coord[0] + dLng, coord[1] + dLat];
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

/** Linear interpolation between two points. */
export function lerpLngLat(a: LngLat, b: LngLat, t: number): LngLat {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
}

/** Morph between two lines (resampled to the same point count). */
export function morphLines(from: LngLat[], to: LngLat[], t: number, n = 220): LngLat[] {
  const a = resampleLine(from, n);
  const b = resampleLine(to, n);
  return a.map((p, i) => lerpLngLat(p, b[i], t));
}

/** GeoJSON bounds for a set of [lng, lat] points. */
export function boundsOf(coords: LngLat[]): [[number, number], [number, number]] {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const c of coords) {
    if (c[0] < minLng) minLng = c[0];
    if (c[1] < minLat) minLat = c[1];
    if (c[0] > maxLng) maxLng = c[0];
    if (c[1] > maxLat) maxLat = c[1];
  }
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

/** The straight-line trip limit the API and the frontend share: 8 km. */
export const MAX_TRIP_M = 8000;

/** True when the straight-line distance between two points is over the trip limit. */
export function isTooFar(a: LngLat, b: LngLat, maxTripM = MAX_TRIP_M): boolean {
  return haversine(a, b) > maxTripM;
}
