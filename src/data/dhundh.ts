/**
 * Dhundh story data layer.
 *
 * Every function in this module reads the real data captured once from the
 * live router into `story.json` by `scripts/capture_story.py`. The landing
 * page makes no network calls at runtime. Plans are adapted through the same
 * `adaptPlan` / `selectRoute` / `defaultSelection` helpers `/app` uses.
 */
import raw from './story.json';
import {
  adaptPlan,
  defaultSelection,
  selectRoute,
  type AppPlan,
  type CityInfo,
  type BlindspotSummary,
  type PlanOption,
  type PlanRoute,
  type PlanStopAlong,
  type WirePlan,
  type LatLon,
} from './api';
import { distanceToLine, haversine, lineLength, pointAtDistance } from '../lib/geo';
import type { LngLat } from '../lib/geo';

export type { LngLat };
export type StopKind = 'hospital' | 'fuel_24h' | 'pharmacy_24h' | 'parking';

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
  stopsAlong: PlanStopAlong[];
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
  sample: boolean;
  sampleNote: string;
}

export interface BlindRoad {
  coords: LngLat[];
  dist: number;
  road: string;
}

export interface BlindSpots {
  city: string;
  shareWithinM: Record<string, number>;
  maxDistM: number;
  longestRoad: {
    name: string;
    highway: string;
    lengthM: number;
    distM: number;
    coord: LngLat;
  } | null;
  thresholds: { nearM: number; farM: number };
  sample: false;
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

interface StoryTrip {
  city: string;
  pickup_name: string;
  drop_name: string;
  pickup: LatLon;
  drop: LatLon;
  plan: WirePlan;
}

interface StoryFile {
  meta: {
    captured_at: string;
    api_host: string;
    note: string;
    story_round_trip_check: boolean;
  };
  cities: { cities: CityInfo[]; computed_ms: number; cold_start: boolean };
  trips: { story: StoryTrip; delhi: StoryTrip };
}

const story = raw as unknown as StoryFile;

const STORY_CITY_ID = 'lucknow';
const DELHI_CITY_ID = 'delhi';
const STORY_DEPARTURE_LABEL = '6:00 AM';
const STORY_DEPARTURE_MIN = 6 * 60;
const DEFAULT_MAX_EXTRA_MIN = 5;
// Illustrative visibility counter for the opening (labelled in the footer).
const VISIBILITY_START_M = 1000;
const VISIBILITY_END_M = 50;

const storyCity = story.cities.cities.find((c) => c.id === STORY_CITY_ID) ?? null;
const delhiCity = story.cities.cities.find((c) => c.id === DELHI_CITY_ID) ?? null;

const storyAppPlan: AppPlan = adaptPlan(story.trips.story.plan, storyCity?.name ?? 'Lucknow');

const storyPickup: Place = {
  name: story.trips.story.pickup_name,
  coord: [story.trips.story.pickup.lon, story.trips.story.pickup.lat],
};
const storyDrop: Place = {
  name: story.trips.story.drop_name,
  coord: [story.trips.story.drop.lon, story.trips.story.drop.lat],
};

function storyDefaultLimit(plan: AppPlan): number {
  const sel = defaultSelection(plan, DEFAULT_MAX_EXTRA_MIN);
  if (typeof sel === 'number') return sel;
  const feasible = plan.options.filter((o) => o.feasible);
  return feasible.length > 0 ? feasible[feasible.length - 1].limitM : 0;
}

const DEFAULT_LIMIT_M = storyDefaultLimit(storyAppPlan);

/** True while the screens are reading sample data instead of the router API. */
export function isSampleData(): boolean {
  return false;
}

export function getSampleInfo() {
  return { tag: '', area: storyAppPlan.cityName, note: story.meta.note };
}

export function getStoryMeta() {
  return {
    capturedAt: story.meta.captured_at,
    apiHost: story.meta.api_host,
    note: story.meta.note,
  };
}

/** Pickup and drop places for the story corridor (Lucknow, Hazratganj -> Mahanagar). */
export async function getPlaces(): Promise<{ pickup: Place; drop: Place }> {
  return { pickup: storyPickup, drop: storyDrop };
}

function feasibleOptions(plan: AppPlan): PlanOption[] {
  return plan.options.filter((o) => o.feasible);
}

/** Gap-limit steps offered by the slider: the feasible limits, loosest first. */
export async function getGapLimits(): Promise<GapOption[]> {
  return feasibleOptions(storyAppPlan).map((o) => ({ limitM: o.limitM, routeId: `limit-${o.limitM}` }));
}

export function getDefaultGapLimit(): number {
  return DEFAULT_LIMIT_M;
}

/** Three pills for Layer 01: loosest feasible, default, tightest feasible (from limits_m). */
export function getPillLimits(): number[] {
  const feasible = feasibleOptions(storyAppPlan).map((o) => o.limitM);
  if (feasible.length === 0) return [];
  const picks = [feasible[0], DEFAULT_LIMIT_M, feasible[feasible.length - 1]].filter((v) => feasible.includes(v));
  return Array.from(new Set(picks)).sort((a, b) => b - a);
}

function planStops(plan: AppPlan): Stop[] {
  return plan.stops.map((s) => ({ id: s.id, name: s.name, kind: s.kind, coord: s.coord }));
}

export function getStops(): Stop[] {
  return planStops(storyAppPlan);
}

function gapMidpoint(route: PlanRoute): LngLat {
  if (route.gapSegment.length >= 2) {
    return pointAtDistance(route.gapSegment, lineLength(route.gapSegment) / 2);
  }
  if (route.gapSegment.length === 1) return route.gapSegment[0];
  if (route.geometry.length >= 2) {
    return pointAtDistance(route.geometry, lineLength(route.geometry) / 2);
  }
  return route.geometry[0] ?? [0, 0];
}

function toRouteResult(route: PlanRoute, id: string, limitM?: number): RouteResult {
  return {
    id,
    limitM,
    geometry: route.geometry,
    distanceKm: route.distanceM / 1000,
    durationMin: route.minutes,
    longestGapM: route.longestGapM,
    gapSegment: route.gapSegment,
    gapMidpoint: gapMidpoint(route),
    stopsAlong: route.stopsAlong,
  };
}

function pickOption(plan: AppPlan, gapLimitM: number): PlanOption | null {
  let best: PlanOption | null = null;
  let bestDiff = Infinity;
  for (const o of plan.options) {
    const diff = Math.abs(o.limitM - gapLimitM);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = o;
    }
  }
  return best;
}

function buildRoutePlan(plan: AppPlan, pickup: Place, drop: Place, gapLimitM: number): RoutePlan {
  const option = pickOption(plan, gapLimitM);
  const selection = option && option.feasible ? option.limitM : 'fastest';
  const sel = selectRoute(plan, selection);
  const dhundh = toRouteResult(
    sel.route,
    selection === 'fastest' ? 'fastest' : `limit-${sel.limitM}`,
    sel.limitM ?? undefined,
  );
  const fastest = toRouteResult(plan.fastest, 'fastest');
  return {
    pickup,
    drop,
    gapLimitM: option ? option.limitM : gapLimitM,
    fastest,
    dhundh,
    extraMinutes: sel.extraMinutes,
    fastestArrivalMin: STORY_DEPARTURE_MIN + plan.fastest.minutes,
    arrivalMin: STORY_DEPARTURE_MIN + sel.route.minutes,
    departureLabel: STORY_DEPARTURE_LABEL,
    stops: planStops(plan),
    gapOptions: feasibleOptions(plan).map((o) => ({ limitM: o.limitM, routeId: `limit-${o.limitM}` })),
    area: plan.cityName,
    sample: false,
    sampleNote: story.meta.note,
  };
}

/**
 * Routes for the story trip: the fastest route and Dhundh's route for the
 * given gap limit, read from the captured live plan. The story corridor has
 * one fixed pickup and drop.
 */
export async function getRoutes(pickup: Place, drop: Place, gapLimitM: number): Promise<RoutePlan> {
  return buildRoutePlan(storyAppPlan, pickup, drop, gapLimitM);
}

/** Delhi's real blind-spot summary from GET /cities. */
export function getBlindSpotSummary(): BlindspotSummary | null {
  return delhiCity?.blindspot_summary ?? null;
}

export function getStoryCityCenter(): LngLat {
  if (storyCity) return [storyCity.center.lon, storyCity.center.lat];
  return storyPickup.coord;
}

export function getDelhiCityCenter(): LngLat {
  if (delhiCity) return [delhiCity.center.lon, delhiCity.center.lat];
  return [77.095, 28.64];
}

/** Blind-spot summary for Delhi (shares and the longest no-stop road). */
export async function getBlindSpots(pickup: Place, drop: Place): Promise<BlindSpots> {
  void pickup;
  void drop;
  const s = delhiCity?.blindspot_summary;
  const roads = s?.longest_roads_no_stop_within_3km ?? [];
  // the summary's longest no-stop road (longest by road length)
  const top = roads.reduce<(typeof roads)[number] | null>(
    (m, r) => (m === null || r.length_m > m.length_m ? r : m),
    null,
  );
  return {
    city: delhiCity?.name ?? 'Delhi',
    shareWithinM: s?.share_within_m ?? {},
    maxDistM: top?.dist_m ?? 0,
    longestRoad: top
      ? { name: top.name, highway: top.highway, lengthM: top.length_m, distM: top.dist_m, coord: [top.lon, top.lat] }
      : null,
    thresholds: { nearM: 300, farM: 1500 },
    sample: false,
  };
}

/** The road farthest from a mapped place to stop across both cities, with its city name. */
export function getBlindSpotWorst(): { distM: number; city: string } | null {
  let best: { distM: number; city: string } | null = null;
  for (const c of story.cities.cities) {
    for (const r of c.blindspot_summary.longest_roads_no_stop_within_3km ?? []) {
      if (!best || r.dist_m > best.distM) best = { distM: r.dist_m, city: c.name };
    }
  }
  return best;
}

/** Longest distance (metres) from a no-stop road to the nearest mapped place to stop. */
export function getBlindSpotMaxM(): number {
  const s = delhiCity?.blindspot_summary;
  const roads = s?.longest_roads_no_stop_within_3km ?? [];
  const longest = roads.reduce<(typeof roads)[number] | null>(
    (m, r) => (m === null || r.length_m > m.length_m ? r : m),
    null,
  );
  return longest?.dist_m ?? 0;
}

function stopNearPoint(stops: Stop[], point: LngLat, name?: string): Stop | null {
  let best: Stop | null = null;
  let bestDist = Infinity;
  for (const s of stops) {
    if (name !== undefined && s.name !== name) continue;
    const d = haversine(point, s.coord);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  if (best === null && name !== undefined) return stopNearPoint(stops, point);
  return best;
}

/**
 * A simulated rider position along Dhundh's route and the next mapped stop
 * ahead of it (from the plan's `stops_along`), for the one-thumb rider view.
 */
export async function getRiderSnapshot(plan: RoutePlan, progress = 0.54): Promise<RiderSnapshot> {
  const geom = plan.dhundh.geometry;
  const total = lineLength(geom);
  const p = Math.max(0, Math.min(1, progress));
  const startD = total * p;
  const position = pointAtDistance(geom, startD);
  const remainingMin = plan.dhundh.durationMin * (1 - p);

  const along = [...plan.dhundh.stopsAlong].sort((a, b) => a.atM - b.atM);
  const next = along.find((s) => s.atM > startD + 1);
  if (next) {
    const stopPoint = pointAtDistance(geom, next.atM);
    const stop = stopNearPoint(plan.stops, stopPoint, next.name);
    return {
      progress: p,
      position,
      nextStop: stop,
      distanceToNextStopM: Math.max(0, Math.round((next.atM - startD) / 10) * 10),
      remainingMin,
      arrivalMin: plan.arrivalMin,
    };
  }
  return {
    progress: p,
    position,
    nextStop: null,
    distanceToNextStopM: 0,
    remainingMin,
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
  return 100;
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

/** "FASTEST · 4.4 km · 8 min" / "DHUNDH · 6.1 km · 13 min" from the route data. */
export function getRouteLabel(kind: 'fastest' | 'dhundh', route: RouteResult): string {
  const name = kind === 'fastest' ? 'FASTEST' : 'DHUNDH';
  return `${name} · ${route.distanceKm.toFixed(1)} km · ${formatMinutes(route.durationMin)}`;
}

export interface RideStep {
  title: string;
  body: string;
}

/** Visibility range for the opening counter and the ride copy (illustrative). */
export function getVisibility(): { startM: number; endM: number } {
  return { startM: VISIBILITY_START_M, endM: VISIBILITY_END_M };
}

/** Small label above the first ride card. */
export function getRideIntro(): string {
  const hour = Math.round(STORY_DEPARTURE_MIN / 60);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `A rider in ${storyAppPlan.cityName}. A ${h12} ${suffix} order. Two routes.`;
}

/** The five ride cards with every number built from the route plan. */
export function getRideSteps(plan: RoutePlan): RideStep[] {
  const fastestMin = Math.round(plan.fastest.durationMin);
  const fastestGap = formatGap(plan.fastest.longestGapM);
  const dhundhGap = formatGap(plan.dhundh.longestGapM);
  const extra = Math.max(1, Math.round(plan.extraMinutes));
  const extraText = extra === 1 ? '1 more minute' : `${extra} more minutes`;
  return [
    {
      title: 'One order. One rider. A city in fog.',
      body: `${plan.pickup.name} to ${plan.drop.name}, at 6 in the morning.`,
    },
    {
      title: `The fastest route: ${fastestMin} minutes.`,
      body: 'This is the route a speed-only planner picks.',
    },
    {
      title: 'What the fastest route leaves out.',
      body: `${fastestGap} without one mapped hospital, fuel station or pharmacy where a rider could pull in.`,
    },
    {
      title: 'What Dhundh finds.',
      body: `${extraText}, and the longest gap drops from ${fastestGap} to ${dhundhGap}.`,
    },
    {
      title: 'The full picture, before the engine starts.',
      body: 'Time, places to stop, visibility and air quality, side by side.',
    },
  ];
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

/** "450 m" / "2.8 km" — gaps are shown rounded to 10 m below 1 km. */
export function formatGap(m: number): string {
  const v = Math.max(0, m);
  if (v >= 1000) return `${(v / 1000).toFixed(1)} km`;
  return `${Math.round(v / 10) * 10} m`;
}

/** "1.5 km" / "800 m" — gap limits from the data. */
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
