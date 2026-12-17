/**
 * Dhundh live API layer (backend/API.md).
 *
 * Used by `/app` and, through the captured `story.json` adapter in
 * `dhundh.ts`, by the landing page.
 */
import type { LngLat, Stop } from './dhundh';

const API_URL = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '');

export function apiBaseUrl(): string {
  return API_URL;
}

// ---------------------------------------------------------------------------
// Wire types (backend/API.md)
// ---------------------------------------------------------------------------

export interface CityPreset {
  name: string;
  lat: number;
  lon: number;
}

export interface BlindspotSummary {
  city: string;
  definition: string;
  label: string;
  total_road_length_m: number;
  share_within_m: Record<string, number>;
  roads_with_no_counting_stop_within_3km: number;
  longest_roads_no_stop_within_3km: {
    name: string;
    highway: string;
    length_m: number;
    dist_m: number;
    lat: number;
    lon: number;
  }[];
  tiles: { count: number; total_gzip_bytes: number; largest_file: string; largest_gzip_bytes: number };
}

export interface CityInfo {
  id: string;
  name: string;
  /** [min_lon, min_lat, max_lon, max_lat] */
  bbox: [number, number, number, number];
  center: { lat: number; lon: number };
  definition_label: string;
  limits_m: number[];
  presets: CityPreset[];
  default_trip: { pickup: string; drop: string };
  max_trip_m: number;
  blindspot_summary: BlindspotSummary;
}

export interface WireStop {
  lat: number;
  lon: number;
  kind: 'hospital' | 'fuel' | 'pharmacy' | string;
  name: string;
  hours_confirmed: boolean;
}

export interface WireStopAlong {
  at_m: number;
  name: string;
  kind: 'hospital' | 'fuel' | 'pharmacy' | string;
  hours_confirmed: boolean;
}

export interface WireGapSegment {
  start_m: number;
  end_m: number;
  geometry: LngLat[];
}

export interface WireFastest {
  minutes: number;
  distance_m: number;
  longest_gap_m: number;
  geometry: LngLat[];
  gap_segment: WireGapSegment;
  stops_along: WireStopAlong[];
}

export interface WireOption {
  limit_m: number;
  feasible: boolean;
  minutes: number | null;
  extra_minutes: number | null;
  distance_m: number | null;
  longest_gap_m: number | null;
  geometry: LngLat[] | null;
  gap_segment: WireGapSegment | null;
  stops_along: WireStopAlong[] | null;
  corridor_used_km: number | null;
}

export interface WirePlan {
  city: string;
  definition: string;
  definition_label: string;
  straight_line_m: number;
  limits_m: number[];
  fastest: WireFastest;
  options: WireOption[];
  stops: WireStop[];
  corridor_km_used: number | null;
  computed_ms: number;
  cold_start: boolean;
}

interface WireCities {
  cities: CityInfo[];
  computed_ms: number;
  cold_start: boolean;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type ApiErrorCode =
  | 'too_far'
  | 'outside_area'
  | 'no_road_nearby'
  | 'invalid_request'
  | 'unknown_city'
  | 'no_route'
  | 'internal'
  | 'network'
  | 'timeout'
  | 'unknown';

const FALLBACK_MESSAGE: Record<ApiErrorCode, string> = {
  too_far: 'Dhundh plans delivery trips up to 8 km.',
  outside_area: 'That point is outside the city. Pick a place inside the city.',
  no_road_nearby: 'There is no mapped road within 300 m of that point. Pick a point closer to a road.',
  invalid_request: 'Something in that request was not valid. Pick the places again.',
  unknown_city: 'Dhundh does not cover that city yet.',
  no_route: 'No mapped road route connects those two points. Try a different pair of places.',
  internal: 'The router hit an unexpected problem. Try again in a moment.',
  network: 'Could not reach the Dhundh API. Check your connection and try again.',
  timeout: 'The router took too long to answer. Try again.',
  unknown: 'Something went wrong while planning. Try again.',
};

export class ApiError extends Error {
  code: ApiErrorCode;
  status: number | null;
  constructor(code: ApiErrorCode, message?: string, status: number | null = null) {
    super(message && message.trim() ? message : FALLBACK_MESSAGE[code]);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export function toApiError(e: unknown): ApiError {
  if (e instanceof ApiError) return e;
  if (e instanceof DOMException && e.name === 'AbortError') {
    return new ApiError('timeout');
  }
  return new ApiError('network');
}

function errorFromBody(status: number, body: unknown): ApiError {
  const obj = (body ?? {}) as { error?: string; message?: string };
  const code = (obj.error ?? 'unknown') as ApiErrorCode;
  const known: ApiErrorCode[] = [
    'too_far',
    'outside_area',
    'no_road_nearby',
    'invalid_request',
    'unknown_city',
    'no_route',
    'internal',
  ];
  if (known.includes(code)) {
    // too_far: plain-words copy for the card; every other code shows the API's message.
    if (code === 'too_far') return new ApiError(code, FALLBACK_MESSAGE.too_far, status);
    return new ApiError(code, obj.message, status);
  }
  return new ApiError('unknown', obj.message, status);
}

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

const TIMEOUT_MS = 35_000;

async function fetchJson<T>(path: string, init: RequestInit, timeoutMs = TIMEOUT_MS): Promise<T> {
  if (!API_URL) {
    throw new ApiError('network', 'The Dhundh API URL is not configured (VITE_API_URL).');
  }
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, signal: ctrl.signal });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new ApiError('timeout');
    }
    throw new ApiError('network');
  } finally {
    window.clearTimeout(timer);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    throw errorFromBody(res.status, body);
  }
  if (body === null) {
    throw new ApiError('unknown', 'The router sent a reply Dhundh could not read.');
  }
  return body as T;
}

// ---------------------------------------------------------------------------
// GET /cities (cached once)
// ---------------------------------------------------------------------------

let citiesPromise: Promise<CityInfo[]> | null = null;

export function getCities(): Promise<CityInfo[]> {
  if (!citiesPromise) {
    citiesPromise = fetchJson<WireCities>('/cities', { method: 'GET', headers: { accept: 'application/json' } })
      .then((r) => r.cities)
      .catch((e) => {
        citiesPromise = null;
        throw e;
      });
  }
  return citiesPromise;
}

// ---------------------------------------------------------------------------
// POST /plan (last 20 cached by city + rounded coordinates)
// ---------------------------------------------------------------------------

export function roundCoord(v: number, decimals: number): number {
  const k = 10 ** decimals;
  return Math.round(v * k) / k;
}

export interface LatLon {
  lat: number;
  lon: number;
}

const PLAN_CACHE_LIMIT = 20;
const planCache = new Map<string, WirePlan>();

function planKey(city: string, pickup: LatLon, drop: LatLon): string {
  return `${city}:${pickup.lat.toFixed(5)},${pickup.lon.toFixed(5)}:${drop.lat.toFixed(5)},${drop.lon.toFixed(5)}`;
}

/** Wire-format POST /plan. Coordinates are rounded to 5 decimals before leaving the browser. */
export async function getPlan(city: string, pickup: LatLon, drop: LatLon): Promise<WirePlan> {
  const p = { lat: roundCoord(pickup.lat, 5), lon: roundCoord(pickup.lon, 5) };
  const d = { lat: roundCoord(drop.lat, 5), lon: roundCoord(drop.lon, 5) };
  if (![p.lat, p.lon, d.lat, d.lon].every(Number.isFinite)) {
    throw new ApiError('invalid_request');
  }
  const key = planKey(city, p, d);
  const hit = planCache.get(key);
  if (hit) {
    planCache.delete(key);
    planCache.set(key, hit);
    return hit;
  }
  const wire = await fetchJson<WirePlan>('/plan', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ city, pickup: p, drop: d, definition: 'B' }),
  });
  planCache.set(key, wire);
  while (planCache.size > PLAN_CACHE_LIMIT) {
    const oldest = planCache.keys().next().value;
    if (oldest === undefined) break;
    planCache.delete(oldest);
  }
  return wire;
}

// ---------------------------------------------------------------------------
// Adapter: wire plan -> "fastest route" + "options per limit"
// ---------------------------------------------------------------------------

export interface AppStop extends Stop {
  hoursConfirmed: boolean;
}

export interface PlanStopAlong {
  atM: number;
  name: string;
  kind: string;
  hoursConfirmed: boolean;
}

export interface PlanRoute {
  minutes: number;
  distanceM: number;
  distanceKm: number;
  longestGapM: number;
  geometry: LngLat[];
  gapSegment: LngLat[];
  gapStartM: number;
  gapEndM: number;
  stopsAlong: PlanStopAlong[];
}

export interface PlanOption {
  limitM: number;
  feasible: boolean;
  minutes: number | null;
  extraMinutes: number | null;
  distanceM: number | null;
  distanceKm: number | null;
  longestGapM: number | null;
  geometry: LngLat[];
  gapSegment: LngLat[];
  gapStartM: number | null;
  gapEndM: number | null;
  stopsAlong: PlanStopAlong[];
  corridorUsedKm: number | null;
}

export interface AppPlan {
  city: string;
  cityName: string;
  definition: string;
  definitionLabel: string;
  straightLineM: number;
  limitsM: number[];
  fastest: PlanRoute;
  options: PlanOption[];
  stops: AppStop[];
  corridorKmUsed: number | null;
  computedMs: number;
  coldStart: boolean;
}

function adaptAlong(list: WireStopAlong[] | null | undefined): PlanStopAlong[] {
  return (list ?? []).map((s) => ({
    atM: s.at_m,
    name: s.name,
    kind: s.kind,
    hoursConfirmed: Boolean(s.hours_confirmed),
  }));
}

function stopKind(kind: string): Stop['kind'] {
  if (kind === 'hospital') return 'hospital';
  if (kind === 'fuel') return 'fuel_24h';
  return 'pharmacy_24h';
}

export function adaptPlan(wire: WirePlan, cityName = ''): AppPlan {
  const f = wire.fastest;
  const fastest: PlanRoute = {
    minutes: f.minutes,
    distanceM: f.distance_m,
    distanceKm: f.distance_m / 1000,
    longestGapM: f.longest_gap_m,
    geometry: f.geometry ?? [],
    gapSegment: f.gap_segment?.geometry ?? [],
    gapStartM: f.gap_segment?.start_m ?? 0,
    gapEndM: f.gap_segment?.end_m ?? f.longest_gap_m,
    stopsAlong: adaptAlong(f.stops_along),
  };
  const options: PlanOption[] = wire.options.map((o) => {
    const feasible = Boolean(o.feasible) && o.geometry !== null && o.minutes !== null;
    return {
      limitM: o.limit_m,
      feasible,
      minutes: feasible ? o.minutes : null,
      extraMinutes: feasible ? o.extra_minutes : null,
      distanceM: feasible ? o.distance_m : null,
      distanceKm: feasible && o.distance_m !== null ? o.distance_m / 1000 : null,
      longestGapM: feasible ? o.longest_gap_m : null,
      geometry: feasible ? (o.geometry ?? []) : [],
      gapSegment: feasible ? (o.gap_segment?.geometry ?? []) : [],
      gapStartM: feasible ? (o.gap_segment?.start_m ?? null) : null,
      gapEndM: feasible ? (o.gap_segment?.end_m ?? null) : null,
      stopsAlong: feasible ? adaptAlong(o.stops_along) : [],
      corridorUsedKm: feasible ? o.corridor_used_km : null,
    };
  });
  const stops: AppStop[] = wire.stops.map((s) => ({
    id: `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`,
    name: s.name,
    kind: stopKind(s.kind),
    coord: [s.lon, s.lat] as LngLat,
    hoursConfirmed: Boolean(s.hours_confirmed),
  }));
  return {
    city: wire.city,
    cityName,
    definition: wire.definition,
    definitionLabel: wire.definition_label,
    straightLineM: wire.straight_line_m,
    limitsM: wire.limits_m,
    fastest,
    options,
    stops,
    corridorKmUsed: wire.corridor_km_used,
    computedMs: wire.computed_ms,
    coldStart: Boolean(wire.cold_start),
  };
}

/** Gap-limit selection: the "Fastest" step or a limit in metres. */
export type GapSelection = number | 'fastest';

export function optionAsRoute(o: PlanOption): PlanRoute | null {
  if (!o.feasible || o.minutes === null || o.distanceM === null || o.longestGapM === null) return null;
  return {
    minutes: o.minutes,
    distanceM: o.distanceM,
    distanceKm: o.distanceM / 1000,
    longestGapM: o.longestGapM,
    geometry: o.geometry,
    gapSegment: o.gapSegment,
    gapStartM: o.gapStartM ?? 0,
    gapEndM: o.gapEndM ?? o.longestGapM,
    stopsAlong: o.stopsAlong,
  };
}

export interface SelectedOption {
  selection: GapSelection;
  route: PlanRoute;
  isFastest: boolean;
  extraMinutes: number;
  limitM: number | null;
  feasible: boolean;
}

/** Read the selected slider step as a route, falling back to the fastest route. */
export function selectRoute(plan: AppPlan, selection: GapSelection): SelectedOption {
  if (selection !== 'fastest') {
    const opt = plan.options.find((o) => o.limitM === selection);
    const route = opt ? optionAsRoute(opt) : null;
    if (opt && route) {
      return {
        selection,
        route,
        isFastest: false,
        extraMinutes: opt.extraMinutes ?? Math.max(0, route.minutes - plan.fastest.minutes),
        limitM: opt.limitM,
        feasible: true,
      };
    }
  }
  return {
    selection: 'fastest',
    route: plan.fastest,
    isFastest: true,
    extraMinutes: 0,
    limitM: null,
    feasible: true,
  };
}

/**
 * Default slider step: the tightest feasible limit whose extra_minutes is at
 * most `maxExtra` (6 for `/app`, 5 for the landing page); if none, "Fastest".
 */
export function defaultSelection(plan: AppPlan, maxExtra = 6): GapSelection {
  let best: GapSelection = 'fastest';
  let bestLimit = Infinity;
  for (const o of plan.options) {
    if (!o.feasible || o.extraMinutes === null) continue;
    if (o.extraMinutes <= maxExtra && o.limitM < bestLimit) {
      bestLimit = o.limitM;
      best = o.limitM;
    }
  }
  return best;
}

/** Feasible limits are a prefix of limits_m (large to small); return the last feasible index. */
export function lastFeasibleIndex(plan: AppPlan): number {
  let last = -1;
  plan.options.forEach((o, i) => {
    if (o.feasible) last = i;
  });
  return last;
}

export function insideBbox(coord: LngLat, bbox: [number, number, number, number]): boolean {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return coord[0] >= minLon && coord[0] <= maxLon && coord[1] >= minLat && coord[1] <= maxLat;
}

export function formatSharePercent(share: number): string {
  const pct = share * 100;
  return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(2)}%`;
}
