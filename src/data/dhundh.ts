/**
 * Dhundh data layer.
 *
 * The router API does not exist yet, so every function in this module reads
 * clearly-labelled SAMPLE data from `sample.json`. Screens must show the
 * `SAMPLE DATA` tag wherever a map or result is drawn while `isSampleData()`
 * is true.
 */
import raw from './sample.json';
import { distanceToLine, haversine, lineLength, pointAtDistance } from '../lib/geo';
import type { LngLat } from '../lib/geo';

export type { LngLat };
export type StopKind = 'hospital' | 'fuel_24h' | 'pharmacy_24h';

export interface Place {
  name: string;
  coord: LngLat;
}

export interface Stop {
  id: string;
  name: string;
  kind: StopKind;
  coord: LngLat;
}

export interface RouteResult {
  id: string;
  limitM?: number;
  geometry: LngLat[];
  distanceKm: number;
  durationMin: number;
  longestGapM: number;
  gapSegment: LngLat[];
  gapMidpoint: LngLat;
}

export interface GapOption {
  limitM: number;
  routeId: string;
}

export interface RoutePlan {
  pickup: Place;
  drop: Place;
  gapLimitM: number;
  fastest: RouteResult;
  dhundh: RouteResult;
  /** Minutes added by Dhundh's route compared with the fastest route. */
  extraMinutes: number;
  /** Arrival time as minutes after midnight. */
  fastestArrivalMin: number;
  arrivalMin: number;
  departureLabel: string;
  stops: Stop[];
  gapOptions: GapOption[];
  area: string;
  sample: true;
  sampleNote: string;
}

export interface BlindRoad {
  coords: LngLat[];
  dist: number;
  road: string;
}

export interface BlindSpots {
  roads: BlindRoad[];
  suggestion: {
    coord: LngLat;
    label: string;
    area: string;
    sampleTripsHelpedPerDay: number;
    sampleGapBeforeM: number;
    sampleGapAfterM: number;
  };
  thresholds: { nearM: number; farM: number };
  sample: true;
}

export interface RiderSnapshot {
  /** Progress along Dhundh's route, 0..1, that the snapshot was taken at. */
  progress: number;
  position: LngLat;
  nextStop: Stop | null;
  /** Distance in metres along the route to the next mapped stop. */
  distanceToNextStopM: number;
  remainingMin: number;
  arrivalMin: number;
}

interface SampleData {
  meta: {
    tag: string;
    area: string;
    note: string;
    departureLabel: string;
    departureMinutes: number;
    nearRadiusM: number;
    visibilityStartM: number;
    visibilityEndM: number;
    stopRoadRadiusM: number;
  };
  pickup: Place;
  drop: Place;
  stops: Stop[];
  fastestRoute: RouteResult;
  dhundhRoutes: Record<string, RouteResult>;
  gapOptions: GapOption[];
  defaultLimitM: number;
  blindSpots: Omit<BlindSpots, 'sample'>;
}

const data = raw as unknown as SampleData;

/** True while the screens are reading sample data instead of the router API. */
export function isSampleData(): boolean {
  return true;
}

export function getSampleInfo() {
  return { tag: data.meta.tag, area: data.meta.area, note: data.meta.note };
}

/** Pickup and drop places for the sample corridor. */
export async function getPlaces(): Promise<{ pickup: Place; drop: Place }> {
  return { pickup: data.pickup, drop: data.drop };
}

/** Gap-limit steps offered by the slider, loosest first. */
export async function getGapLimits(): Promise<GapOption[]> {
  return data.gapOptions;
}

export function getDefaultGapLimit(): number {
  return data.defaultLimitM;
}

export function getStops(): Stop[] {
  return data.stops;
}

function pickGapOption(gapLimitM: number): GapOption {
  let best = data.gapOptions[0];
  let bestDiff = Infinity;
  for (const o of data.gapOptions) {
    const diff = Math.abs(o.limitM - gapLimitM);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = o;
    }
  }
  return best;
}

/**
 * Routes for a trip: the fastest route and Dhundh's route for the given gap
 * limit. The sample corridor has one fixed pickup and drop, so the place
 * arguments are accepted for the future API but do not change the result.
 */
export async function getRoutes(pickup: Place, drop: Place, gapLimitM: number): Promise<RoutePlan> {
  const option = pickGapOption(gapLimitM);
  const dhundh = data.dhundhRoutes[option.routeId];
  const fastest = data.fastestRoute;
  const departure = data.meta.departureMinutes;
  return {
    pickup,
    drop,
    gapLimitM: option.limitM,
    fastest,
    dhundh,
    extraMinutes: Math.max(0, dhundh.durationMin - fastest.durationMin),
    fastestArrivalMin: departure + fastest.durationMin,
    arrivalMin: departure + dhundh.durationMin,
    departureLabel: data.meta.departureLabel,
    stops: data.stops,
    gapOptions: data.gapOptions,
    area: data.meta.area,
    sample: true,
    sampleNote: data.meta.note,
  };
}

/** Blind-spot roads (sample) with distance to the nearest mapped stop. */
export async function getBlindSpots(pickup: Place, drop: Place): Promise<BlindSpots> {
  void pickup;
  void drop;
  return { ...data.blindSpots, sample: true };
}

/** Longest distance (metres) from a blind-spot road to the nearest mapped stop. */
export function getBlindSpotMaxM(): number {
  return data.blindSpots.roads.reduce((m, r) => Math.max(m, r.dist), 0);
}

/**
 * A sample rider position along Dhundh's route and the next mapped stop ahead
 * of it, for the one-thumb rider view.
 */
export async function getRiderSnapshot(plan: RoutePlan, progress = 0.54): Promise<RiderSnapshot> {
  const geom = plan.dhundh.geometry;
  const total = lineLength(geom);
  const startD = total * Math.max(0, Math.min(1, progress));
  const position = pointAtDistance(geom, startD);
  const nearM = 150;

  // Walk forward along the route in 10 m steps until a mapped stop is within reach.
  for (let d = startD; d <= total; d += 10) {
    let best: Stop | null = null;
    let bestDist = Infinity;
    for (const s of plan.stops) {
      const dist = haversine(pointAtDistance(geom, d), s.coord);
      if (dist < bestDist) {
        bestDist = dist;
        best = s;
      }
    }
    if (best && bestDist <= nearM) {
      return {
        progress,
        position,
        nextStop: best,
        distanceToNextStopM: Math.round((d - startD + bestDist) / 10) * 10,
        remainingMin: plan.dhundh.durationMin * (1 - progress),
        arrivalMin: plan.arrivalMin,
      };
    }
  }
  return {
    progress,
    position,
    nextStop: null,
    distanceToNextStopM: 0,
    remainingMin: plan.dhundh.durationMin * (1 - progress),
    arrivalMin: plan.arrivalMin,
  };
}

// ---------------------------------------------------------------------------
// Story helpers (ride + sections)
// ---------------------------------------------------------------------------

export interface RouteStopInfo {
  stop: Stop;
  /** Within the radius of Dhundh's route. */
  onDhundh: boolean;
  /** Within the radius of the fastest route. */
  onFastest: boolean;
}

/** Mapped stops within `maxM` of either route, tagged with which route they are near. */
export function getStopRoadRadiusM(): number {
  return data.meta.stopRoadRadiusM;
}

export function getRouteStops(plan: RoutePlan, maxM = getStopRoadRadiusM()): RouteStopInfo[] {
  const out: RouteStopInfo[] = [];
  for (const stop of plan.stops) {
    const onDhundh = distanceToLine(stop.coord, plan.dhundh.geometry) <= maxM;
    const onFastest = distanceToLine(stop.coord, plan.fastest.geometry) <= maxM;
    if (onDhundh || onFastest) out.push({ stop, onDhundh, onFastest });
  }
  return out;
}

/** "FASTEST · 13.5 km · 19 min" / "DHUNDH · 16.4 km · 23 min" from the route data. */
export function getRouteLabel(kind: 'fastest' | 'dhundh', route: RouteResult): string {
  const name = kind === 'fastest' ? 'FASTEST' : 'DHUNDH';
  return `${name} · ${route.distanceKm.toFixed(1)} km · ${formatMinutes(route.durationMin)}`;
}

export interface RideStep {
  title: string;
  body: string;
}

/** Visibility range for the opening counter and the ride copy. */
export function getVisibility(): { startM: number; endM: number } {
  return { startM: data.meta.visibilityStartM, endM: data.meta.visibilityEndM };
}

/** Small label above the first ride card. */
export function getRideIntro(): string {
  const hour = Math.round(data.meta.departureMinutes / 60);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `A rider. A ${h12} ${suffix} order. Two routes.`;
}

/** The five ride cards with every number built from the route plan. */
export function getRideSteps(plan: RoutePlan): RideStep[] {
  const fastestMin = formatMinutes(plan.fastest.durationMin);
  const dhundhMin = formatMinutes(plan.dhundh.durationMin);
  const fastestGap = formatGap(plan.fastest.longestGapM);
  const dhundhGap = formatGap(plan.dhundh.longestGapM);
  const extra = Math.max(1, Math.round(plan.extraMinutes));
  const visEnd = data.meta.visibilityEndM;
  return [
    {
      title: 'The fastest route',
      body: `${fastestMin}. Quickest on the map. Look at the red stretch: ${fastestGap} with no mapped place to stop.`,
    },
    {
      title: 'In fog, that is the problem',
      body: `When you can see ${visEnd} metres, the right move is often to pull over. Here, there is nowhere to pull over.`,
    },
    {
      title: "Dhundh's route",
      body: `${dhundhMin}. The longest gap is ${dhundhGap}. Fuel, a pharmacy or a hospital is never far.`,
    },
    {
      title: 'What the extra minutes buy',
      body: `+${extra} min, and the longest gap drops from ${fastestGap} to ${dhundhGap}. Drag to choose your own trade-off.`,
    },
    {
      title: 'The customer knows',
      body: 'The arrival time moves with the route. The rider keeps going; the customer is not left guessing.',
    },
  ];
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

/** "500 m" / "3.9 km" — gaps are shown rounded to 10 m below 1 km. */
export function formatGap(m: number): string {
  const v = Math.max(0, m);
  if (v >= 1000) return `${(v / 1000).toFixed(1)} km`;
  return `${Math.round(v / 10) * 10} m`;
}

/** "1.5 km" / "800 m" — gap limits from the slider. */
export function formatLimit(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(m % 1000 === 0 ? 0 : 1)} km`;
  return `${m} m`;
}

export function formatMinutes(min: number): string {
  return `${Math.max(0, Math.round(min))} min`;
}

/** Minutes after midnight -> "6:14". */
export function formatClock(minutesAfterMidnight: number): string {
  const total = Math.round(minutesAfterMidnight);
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

export * from './api';
