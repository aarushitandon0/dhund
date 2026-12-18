import { cumulativeLengths, distanceToLine, pointAtDistance, type LngLat } from './geo';

export interface LatLonPoint {
  lat: number;
  lon: number;
}

/** A selected waypoint on the road itself, with its distance along the route. */
export interface RouteWaypoint {
  coord: LngLat;
  atM: number;
}

/** How far from the fastest path (metres) a selected-path point must be to count as different. */
const DIFFER_M = 30;
/** Shortest differing stretch (metres along the route) worth a waypoint. */
const MIN_STRETCH_M = 80;
/** A waypoint this close (metres) to the origin or destination is skipped. */
const END_MARGIN_M = 30;
export const MAX_WAYPOINTS = 3;

function sameGeometry(a: LngLat[], b: LngLat[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i][0] - b[i][0]) > 1e-7 || Math.abs(a[i][1] - b[i][1]) > 1e-7) return false;
  }
  return true;
}

/**
 * Waypoints on the selected route: the middle of the longest stretches where
 * the selected path differs from the fastest path, in riding order, at most 3.
 * If the selected path is the fastest, returns none.
 */
export function chooseWaypoints(
  selected: LngLat[],
  fastest: LngLat[],
  maxWaypoints = MAX_WAYPOINTS,
  differM = DIFFER_M,
): RouteWaypoint[] {
  if (selected.length < 2 || fastest.length < 2) return [];
  if (sameGeometry(selected, fastest)) return [];
  const cum = cumulativeLengths(selected);
  const total = cum[cum.length - 1] ?? 0;
  if (total <= 0) return [];

  // Contiguous runs of selected-path vertices that are more than differM from the fastest path.
  const runs: { startM: number; endM: number; lengthM: number }[] = [];
  let runStart: number | null = null;
  let runEnd: number | null = null;
  const close = () => {
    if (runStart === null || runEnd === null) return;
    const startM = cum[runStart];
    const endM = cum[runEnd];
    if (endM - startM >= MIN_STRETCH_M) runs.push({ startM, endM, lengthM: endM - startM });
  };
  for (let i = 0; i < selected.length; i++) {
    const differs = distanceToLine(selected[i], fastest) > differM;
    if (differs) {
      if (runStart === null) runStart = i;
      runEnd = i;
    } else if (runStart !== null) {
      close();
      runStart = null;
      runEnd = null;
    }
  }
  close();
  if (runs.length === 0) return [];

  // Improve the choice once: when there are fewer than 3 differing stretches,
  // split the longest stretch in half until there are 3 (or a half is too short),
  // so the points pin the whole stretch instead of only its middle.
  let segments: { startM: number; endM: number; lengthM: number }[];
  if (runs.length >= maxWaypoints) {
    segments = [...runs].sort((a, b) => b.lengthM - a.lengthM).slice(0, Math.max(0, maxWaypoints));
  } else {
    segments = runs.map((r) => ({ ...r }));
    while (segments.length < maxWaypoints) {
      let longest = 0;
      for (let i = 1; i < segments.length; i++) {
        if (segments[i].lengthM > segments[longest].lengthM) longest = i;
      }
      const r = segments[longest];
      if (r.lengthM / 2 < MIN_STRETCH_M) break;
      const mid = (r.startM + r.endM) / 2;
      segments.splice(longest, 1, {
        startM: r.startM,
        endM: mid,
        lengthM: mid - r.startM,
      }, {
        startM: mid,
        endM: r.endM,
        lengthM: r.endM - mid,
      });
    }
  }
  const points: RouteWaypoint[] = [];
  for (const r of segments) {
    const mid = (r.startM + r.endM) / 2;
    if (mid < END_MARGIN_M || mid > total - END_MARGIN_M) continue;
    points.push({ coord: pointAtDistance(selected, mid), atM: mid });
  }
  points.sort((a, b) => a.atM - b.atM);
  return points;
}

function fmt(p: LatLonPoint): string {
  return `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
}

/**
 * Official Google Maps directions link (no key, no dir_action):
 * https://www.google.com/maps/dir/?api=1&origin=LAT,LON&destination=LAT,LON&waypoints=LAT,LON%7CLAT,LON&travelmode=two-wheeler
 */
export function googleMapsUrl(
  origin: LatLonPoint,
  destination: LatLonPoint,
  waypoints: LatLonPoint[],
  travelMode = 'two-wheeler',
): string {
  const wp = waypoints.slice(0, MAX_WAYPOINTS);
  let url =
    'https://www.google.com/maps/dir/?api=1' +
    `&origin=${fmt(origin)}` +
    `&destination=${fmt(destination)}`;
  if (wp.length > 0) url += `&waypoints=${wp.map(fmt).join('%7C')}`;
  url += `&travelmode=${travelMode}`;
  return url;
}

/** Coordinates from a route geometry point ([lon, lat]) as {lat, lon}. */
export function toLatLon(p: LngLat): LatLonPoint {
  return { lat: p[1], lon: p[0] };
}
