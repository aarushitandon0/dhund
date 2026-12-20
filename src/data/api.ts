/**
 * Dhundh live API layer (backend/API.md).
 *
 * Used by `/app` and, through the captured `story.json` adapter in
 * `dhundh.ts`, by the landing page.
 */
import type { LngLat, Stop } from './dhundh';

const API_URL = (import.meta.env?.VITE_API_URL ?? '').trim().replace(/\/+$/, '');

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
  /** Definitions this city really has (e.g. ["A","B","P"]); missing on older APIs. */
  definitions?: string[];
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

export interface WirePlace {
  id: string;
  name: string | null;
  kind: 'hospital' | 'fuel' | 'pharmacy' | string;
  hours_tagged_24_7: boolean;
  lat: number;
  lon: number;
  at_m: number;
  /** Road distance from the route to the nearest road point, or null over 400 m. */
  road_access_m?: number | null;
}

export interface WireRoadNameRun {
  from_index: number;
  to_index: number;
  name: string;
}

export interface WireFastest {
  minutes: number;
  distance_m: number;
  longest_gap_m: number;
  geometry: LngLat[];
  road_names?: WireRoadNameRun[] | null;
  gap_segment: WireGapSegment;
  stops_along: WireStopAlong[];
  near_spans?: [number, number][];
  places?: WirePlace[];
  places_reachable?: number;
  backup_gap_m?: number;
  backup_worst_place_id?: string | null;
  place_spans?: Record<string, [number, number][]> | null;
}

export interface WireOption {
  limit_m: number;
  feasible: boolean;
  minutes: number | null;
  extra_minutes: number | null;
  distance_m: number | null;
  longest_gap_m: number | null;
  geometry: LngLat[] | null;
  road_names?: WireRoadNameRun[] | null;
  gap_segment: WireGapSegment | null;
  stops_along: WireStopAlong[] | null;
  near_spans?: [number, number][] | null;
  places?: WirePlace[] | null;
  places_reachable?: number | null;
  backup_gap_m?: number | null;
  backup_worst_place_id?: string | null;
  place_spans?: Record<string, [number, number][]> | null;
  corridor_used_km: number | null;
}

export interface WireHelpRoute {
  minutes: number;
  extra_minutes: number;
  distance_m: number;
  longest_gap_m: number;
  geometry: LngLat[];
  road_names?: WireRoadNameRun[] | null;
  gap_segment: WireGapSegment;
  stops_along: WireStopAlong[];
  near_spans?: [number, number][];
  places?: WirePlace[];
  places_reachable?: number;
  backup_gap_m?: number;
  backup_worst_place_id?: string | null;
  place_spans?: Record<string, [number, number][]> | null;
  corridor_used_km: number | null;
}

export interface WireBackupRoute extends WireHelpRoute {
  limit_m: number;
}

export interface WireRecommended {
  path: string;
  minutes: number;
  extra_minutes: number;
  distance_m: number;
  extra_distance_m: number;
  longest_gap_m: number;
  fastest_longest_gap_m: number;
  backup_gap_m: number | null;
  places: number;
  spots: number;
  changed: boolean;
}

export interface WireLeftOutPlace {
  id: string;
  name: string | null;
  status: string;
  time: string;
}

export interface WireDispatch {
  status: string;
  pause_below_m: number;
  visibility_m: number | null;
  station_name: string | null;
  observed_at: string | null;
}

export interface WireReport {
  place_id: string;
  status: string;
  time: string;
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
  partial?: boolean;
  help_routes?: WireHelpRoute[];
  help_partial?: boolean;
  backup_routes?: WireBackupRoute[];
  backup_partial?: boolean;
  recommended?: WireRecommended;
  places_left_out?: WireLeftOutPlace[];
  reports_unavailable?: boolean;
  dispatch?: WireDispatch | null;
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

/** Shown for a trip over the 8 km straight-line limit, a too_far reply, or a 503/504 timeout. */
export const TOO_LONG_MESSAGE = 'This trip is too long to plan. Try a pickup and drop closer together.';

const FALLBACK_MESSAGE: Record<ApiErrorCode, string> = {
  too_far: TOO_LONG_MESSAGE,
  outside_area: 'That point is outside the city. Pick a place inside the city.',
  no_road_nearby:
    'This place is more than 300 m from a mapped road, so Dhundh can\'t plan from it. Pick another place or set it on the map.',
  invalid_request: 'Something in that request was not valid. Pick the places again.',
  unknown_city: 'Dhundh does not cover that city yet.',
  no_route: 'No mapped road route connects those two points. Try a different pair of places.',
  internal: 'The router hit an unexpected problem. Try again in a moment.',
  network: 'Could not reach the Dhundh API. Check your connection and try again.',
  timeout: TOO_LONG_MESSAGE,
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
    return new ApiError('timeout', TOO_LONG_MESSAGE);
  }
  return new ApiError('network');
}

function errorFromBody(status: number, body: unknown): ApiError {
  // API Gateway answers 503 or 504 when the router times out on a long trip.
  if (status === 503 || status === 504) return new ApiError('too_far', TOO_LONG_MESSAGE, status);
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
      throw new ApiError('timeout', TOO_LONG_MESSAGE);
    }
    // offline, DNS or CORS failure: the only case that says "Can't reach the route planner"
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
// GET /health (cached once; used only to decide the "on AWS Lambda" wording)
// ---------------------------------------------------------------------------

interface WireHealth {
  ok: boolean;
  region: string;
  cities_loaded: string[];
  /** Added later (e.g. "conditions"); missing on older deployments. */
  features?: string[];
  /** "sam-local" when the handler runs under `sam local`; missing otherwise. */
  runtime?: string;
}

export interface WireConditions {
  station: string | null;
  station_name: string | null;
  observed_at: string | null;
  visibility_m: number | null;
  at_least: boolean | null;
  weather: string | null;
  /** Added later; missing on older deployments. */
  temperature_c?: number | null;
  dewpoint_c?: number | null;
  humidity_pct?: number | null;
}

/** GET /conditions (measured airport visibility; null fields on upstream failure). */
export function getConditions(city: string, timeoutMs = 4000): Promise<WireConditions> {
  return fetchJson<WireConditions>(
    `/conditions?city=${encodeURIComponent(city)}`,
    { method: 'GET', headers: { accept: 'application/json' } },
    timeoutMs,
  );
}

let healthPromise: Promise<WireHealth> | null = null;

export function getHealth(): Promise<WireHealth> {
  if (!healthPromise) {
    healthPromise = fetchJson<WireHealth>('/health', { method: 'GET', headers: { accept: 'application/json' } }).catch(
      (e) => {
        healthPromise = null;
        throw e;
      },
    );
  }
  return healthPromise;
}

/** True for a real AWS region code such as `ap-southeast-2`; false for `local` or blank. */
export function isAwsRegion(region: string | null | undefined): boolean {
  return typeof region === 'string' && /^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(region);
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

function planKey(
  city: string,
  pickup: LatLon,
  drop: LatLon,
  definition: string,
  maxExtraMinutes?: number,
  pauseBelowM?: number,
): string {
  const extra = maxExtraMinutes === undefined ? '' : `:mx${maxExtraMinutes}`;
  const pause = pauseBelowM === undefined ? '' : `:pb${pauseBelowM}`;
  return `${city}:${definition}:${pickup.lat.toFixed(5)},${pickup.lon.toFixed(5)}:${drop.lat.toFixed(5)},${drop.lon.toFixed(5)}${extra}${pause}`;
}

/** Forget cached plans (e.g. after a report changes what the router should return). */
export function clearPlanCache(): void {
  planCache.clear();
}

/** Wire-format POST /plan. Coordinates are rounded to 5 decimals before leaving the browser. */
export async function getPlan(
  city: string,
  pickup: LatLon,
  drop: LatLon,
  definition: 'A' | 'B' | 'P' = 'B',
  maxExtraMinutes?: number,
  pauseBelowM?: number,
): Promise<WirePlan> {
  const p = { lat: roundCoord(pickup.lat, 5), lon: roundCoord(pickup.lon, 5) };
  const d = { lat: roundCoord(drop.lat, 5), lon: roundCoord(drop.lon, 5) };
  if (![p.lat, p.lon, d.lat, d.lon].every(Number.isFinite)) {
    throw new ApiError('invalid_request');
  }
  const key = planKey(city, p, d, definition, maxExtraMinutes, pauseBelowM);
  const hit = planCache.get(key);
  if (hit) {
    planCache.delete(key);
    planCache.set(key, hit);
    return hit;
  }
  const body: Record<string, unknown> = { city, pickup: p, drop: d, definition };
  if (maxExtraMinutes !== undefined) body.max_extra_minutes = maxExtraMinutes;
  if (pauseBelowM !== undefined) body.pause_below_m = pauseBelowM;
  const wire = await fetchJson<WirePlan>('/plan', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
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
// Rider reports
// ---------------------------------------------------------------------------

export async function getReports(city: string): Promise<WireReport[]> {
  const res = await fetchJson<{ city: string; reports: WireReport[] }>(
    `/reports?city=${encodeURIComponent(city)}`,
    { method: 'GET', headers: { accept: 'application/json' } },
    5000,
  );
  return Array.isArray(res.reports) ? res.reports : [];
}

export async function postReport(
  city: string,
  placeId: string,
  status: 'open' | 'closed' | 'no_entry',
): Promise<WireReport> {
  const res = await fetchJson<{ city: string; place_id: string; status: string; time: string }>(
    '/reports',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ city, place_id: placeId, status }),
    },
    5000,
  );
  return { place_id: res.place_id, status: res.status, time: res.time };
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

export interface PlanPlace {
  id: string;
  name: string | null;
  kind: string;
  hoursTagged247: boolean;
  coord: LngLat;
  atM: number;
  /** Road distance in metres from the route to the road point nearest the place; null over 400 m. */
  roadAccessM: number | null;
}

export interface PlanRoute {
  minutes: number;
  distanceM: number;
  distanceKm: number;
  longestGapM: number;
  geometry: LngLat[];
  /** Road name for the segment starting at each geometry point (last entry ignored). */
  roadNames: (string | null)[];
  gapSegment: LngLat[];
  gapStartM: number;
  gapEndM: number;
  stopsAlong: PlanStopAlong[];
  /** null for old-format data (no `places` field in the response). */
  places: PlanPlace[] | null;
  /** Places with roadAccessM at most 300 m; null for old-format data. */
  placesReachable: number | null;
  nearSpans: [number, number][];
  /** null for old-format data (no `backup_gap_m` field in the response). */
  backupGapM: number | null;
  backupWorstPlaceId: string | null;
  /** place id -> stretches [from_m, to_m] where the path is within reach of it. */
  placeSpans: Record<string, [number, number][]> | null;
}

export interface PlanBackupRoute extends PlanRoute {
  limitM: number;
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
  roadNames: (string | null)[];
  gapSegment: LngLat[];
  gapStartM: number | null;
  gapEndM: number | null;
  stopsAlong: PlanStopAlong[];
  places: PlanPlace[] | null;
  placesReachable: number | null;
  nearSpans: [number, number][];
  backupGapM: number | null;
  backupWorstPlaceId: string | null;
  placeSpans: Record<string, [number, number][]> | null;
  corridorUsedKm: number | null;
}

export interface LeftOutPlace {
  id: string;
  name: string | null;
  status: string;
  time: string;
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
  partial: boolean;
  helpRoutes: PlanRoute[];
  helpPartial: boolean;
  backupRoutes: PlanBackupRoute[];
  backupPartial: boolean;
  recommended: WireRecommended | null;
  placesLeftOut: LeftOutPlace[];
  reportsUnavailable: boolean;
  dispatch: WireDispatch | null;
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

function adaptPlaces(list: WirePlace[] | null | undefined): PlanPlace[] | null {
  if (!Array.isArray(list)) return null;
  return list.map((p) => ({
    id: p.id,
    name: p.name ?? null,
    kind: p.kind,
    hoursTagged247: Boolean(p.hours_tagged_24_7),
    coord: [p.lon, p.lat] as LngLat,
    atM: p.at_m,
    roadAccessM:
      typeof p.road_access_m === 'number' && Number.isFinite(p.road_access_m) ? p.road_access_m : null,
  }));
}

function adaptReachable(n: number | null | undefined): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/** Places within this many metres along the route count as one spot. */
export const SPOT_SEPARATION_M = 200;

/**
 * Separate spots along a route: walk the places in order of `atM`; the first
 * place starts spot 1, and a place starts a new spot only when it is at least
 * 200 m along the route from the place that started the current spot.
 * Returns null for old-format data (no `places` field).
 */
export function countSeparateSpots(places: readonly { atM: number }[] | null | undefined): number | null {
  if (places === null || places === undefined) return null;
  if (places.length === 0) return 0;
  const sorted = [...places].sort((a, b) => a.atM - b.atM);
  let spots = 1;
  let spotStartM = sorted[0].atM;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].atM - spotStartM >= SPOT_SEPARATION_M) {
      spots += 1;
      spotStartM = sorted[i].atM;
    }
  }
  return spots;
}

function adaptSpans(list: [number, number][] | null | undefined): [number, number][] {
  if (!Array.isArray(list)) return [];
  return list.map((s) => [s[0], s[1]] as [number, number]);
}

function adaptPlaceSpans(
  spans: Record<string, [number, number][]> | null | undefined,
): Record<string, [number, number][]> | null {
  if (!spans || typeof spans !== 'object' || Array.isArray(spans)) return null;
  const out: Record<string, [number, number][]> = {};
  for (const [id, list] of Object.entries(spans)) {
    if (!Array.isArray(list)) continue;
    out[id] = list
      .filter((s) => Array.isArray(s) && s.length >= 2)
      .map((s) => [Number(s[0]), Number(s[1])] as [number, number]);
  }
  return out;
}

interface BackupFields {
  backupGapM: number | null;
  backupWorstPlaceId: string | null;
  placeSpans: Record<string, [number, number][]> | null;
}

function adaptBackupFields(w: {
  backup_gap_m?: number | null;
  backup_worst_place_id?: string | null;
  place_spans?: Record<string, [number, number][]> | null;
}): BackupFields {
  const has = typeof w.backup_gap_m === 'number' && Number.isFinite(w.backup_gap_m);
  return {
    backupGapM: has ? (w.backup_gap_m as number) : null,
    backupWorstPlaceId: has && typeof w.backup_worst_place_id === 'string' ? w.backup_worst_place_id : null,
    placeSpans: has ? adaptPlaceSpans(w.place_spans) : null,
  };
}

function stopKind(kind: string): Stop['kind'] {
  if (kind === 'hospital') return 'hospital';
  if (kind === 'fuel') return 'fuel_24h';
  if (kind === 'parking') return 'parking';
  return 'pharmacy_24h';
}

/** Road name for each geometry segment from the additive `road_names` runs. */
export function adaptRoadNames(
  runs: WireRoadNameRun[] | null | undefined,
  geometry: LngLat[],
): (string | null)[] {
  const out: (string | null)[] = new Array(geometry.length).fill(null);
  if (!runs || geometry.length < 2) return out;
  for (const r of runs) {
    if (!r || typeof r.name !== 'string' || !r.name.trim()) continue;
    const from = Math.max(0, Math.min(geometry.length - 1, Math.floor(r.from_index)));
    const to = Math.max(from, Math.min(geometry.length - 1, Math.floor(r.to_index)));
    for (let i = from; i < to; i++) out[i] = r.name.trim();
  }
  return out;
}

export function adaptPlan(wire: WirePlan, cityName = ''): AppPlan {
  const f = wire.fastest;
  const fastest: PlanRoute = {
    minutes: f.minutes,
    distanceM: f.distance_m,
    distanceKm: f.distance_m / 1000,
    longestGapM: f.longest_gap_m,
    geometry: f.geometry ?? [],
    roadNames: adaptRoadNames(f.road_names, f.geometry ?? []),
    gapSegment: f.gap_segment?.geometry ?? [],
    gapStartM: f.gap_segment?.start_m ?? 0,
    gapEndM: f.gap_segment?.end_m ?? f.longest_gap_m,
    stopsAlong: adaptAlong(f.stops_along),
    places: adaptPlaces(f.places),
    placesReachable: adaptReachable(f.places_reachable),
    nearSpans: adaptSpans(f.near_spans),
    ...adaptBackupFields(f),
  };
  const options: PlanOption[] = wire.options.map((o) => {
    const feasible = Boolean(o.feasible) && o.geometry !== null && o.minutes !== null;
    const backup = feasible
      ? adaptBackupFields(o)
      : { backupGapM: null, backupWorstPlaceId: null, placeSpans: null };
    return {
      limitM: o.limit_m,
      feasible,
      minutes: feasible ? o.minutes : null,
      extraMinutes: feasible ? o.extra_minutes : null,
      distanceM: feasible ? o.distance_m : null,
      distanceKm: feasible && o.distance_m !== null ? o.distance_m / 1000 : null,
      longestGapM: feasible ? o.longest_gap_m : null,
      geometry: feasible ? (o.geometry ?? []) : [],
      roadNames: feasible ? adaptRoadNames(o.road_names, o.geometry ?? []) : [],
      gapSegment: feasible ? (o.gap_segment?.geometry ?? []) : [],
      gapStartM: feasible ? (o.gap_segment?.start_m ?? null) : null,
      gapEndM: feasible ? (o.gap_segment?.end_m ?? null) : null,
      stopsAlong: feasible ? adaptAlong(o.stops_along) : [],
      places: feasible ? adaptPlaces(o.places) : null,
      placesReachable: feasible ? adaptReachable(o.places_reachable) : null,
      nearSpans: feasible ? adaptSpans(o.near_spans) : [],
      ...backup,
      corridorUsedKm: feasible ? o.corridor_used_km : null,
    };
  });
  const adaptRoute = (h: WireHelpRoute): PlanRoute => ({
    minutes: h.minutes,
    distanceM: h.distance_m,
    distanceKm: h.distance_m / 1000,
    longestGapM: h.longest_gap_m,
    geometry: h.geometry ?? [],
    roadNames: adaptRoadNames(h.road_names, h.geometry ?? []),
    gapSegment: h.gap_segment?.geometry ?? [],
    gapStartM: h.gap_segment?.start_m ?? 0,
    gapEndM: h.gap_segment?.end_m ?? h.longest_gap_m,
    stopsAlong: adaptAlong(h.stops_along),
    places: adaptPlaces(h.places),
    placesReachable: adaptReachable(h.places_reachable),
    nearSpans: adaptSpans(h.near_spans),
    ...adaptBackupFields(h),
  });
  const helpRoutes: PlanRoute[] = (wire.help_routes ?? []).map(adaptRoute);
  const backupRoutes: PlanBackupRoute[] = (wire.backup_routes ?? []).map((b) => ({
    ...adaptRoute(b),
    limitM: b.limit_m,
  }));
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
    partial: Boolean(wire.partial),
    helpRoutes,
    helpPartial: Boolean(wire.help_partial),
    backupRoutes,
    backupPartial: Boolean(wire.backup_partial),
    recommended: wire.recommended ?? null,
    placesLeftOut: (wire.places_left_out ?? []).map((p) => ({
      id: p.id,
      name: p.name ?? null,
      status: p.status,
      time: p.time,
    })),
    reportsUnavailable: Boolean(wire.reports_unavailable),
    dispatch: wire.dispatch ?? null,
    computedMs: wire.computed_ms,
    coldStart: Boolean(wire.cold_start),
  };
}

/** A help route has no gap limit; its selection is `help-<index>` into plan.helpRoutes. */
export type HelpSelection = `help-${number}`;

/** A backup route holds a limit if any one place is closed; `backup-<index>` into plan.backupRoutes. */
export type BackupSelection = `backup-${number}`;

/** Selection: the "Fastest" step, a gap limit in metres, a help route or a backup route. */
export type GapSelection = number | 'fastest' | HelpSelection | BackupSelection;

export function isHelpSelection(s: GapSelection): s is HelpSelection {
  return typeof s === 'string' && s.startsWith('help-');
}

export function isBackupSelection(s: GapSelection): s is BackupSelection {
  return typeof s === 'string' && s.startsWith('backup-');
}

export function optionAsRoute(o: PlanOption): PlanRoute | null {
  if (!o.feasible || o.minutes === null || o.distanceM === null || o.longestGapM === null) return null;
  return {
    minutes: o.minutes,
    distanceM: o.distanceM,
    distanceKm: o.distanceM / 1000,
    longestGapM: o.longestGapM,
    geometry: o.geometry,
    roadNames: o.roadNames,
    gapSegment: o.gapSegment,
    gapStartM: o.gapStartM ?? 0,
    gapEndM: o.gapEndM ?? o.longestGapM,
    stopsAlong: o.stopsAlong,
    places: o.places,
    placesReachable: o.placesReachable,
    nearSpans: o.nearSpans,
    backupGapM: o.backupGapM,
    backupWorstPlaceId: o.backupWorstPlaceId,
    placeSpans: o.placeSpans,
  };
}

export interface SelectedOption {
  selection: GapSelection;
  route: PlanRoute;
  isFastest: boolean;
  isHelp: boolean;
  isBackup: boolean;
  extraMinutes: number;
  limitM: number | null;
  feasible: boolean;
}

/** Read the selected slider step, help route or backup route as a route, falling back to the fastest route. */
export function selectRoute(plan: AppPlan, selection: GapSelection): SelectedOption {
  if (isHelpSelection(selection)) {
    const idx = Number(selection.slice('help-'.length));
    const route = Number.isInteger(idx) ? plan.helpRoutes[idx] : undefined;
    if (route) {
      return {
        selection,
        route,
        isFastest: false,
        isHelp: true,
        isBackup: false,
        extraMinutes: Math.max(0, Math.round((route.minutes - plan.fastest.minutes) * 10) / 10),
        limitM: null,
        feasible: true,
      };
    }
  } else if (isBackupSelection(selection)) {
    const idx = Number(selection.slice('backup-'.length));
    const route = Number.isInteger(idx) ? plan.backupRoutes[idx] : undefined;
    if (route) {
      return {
        selection,
        route,
        isFastest: false,
        isHelp: false,
        isBackup: true,
        extraMinutes: Math.max(0, Math.round((route.minutes - plan.fastest.minutes) * 10) / 10),
        limitM: null,
        feasible: true,
      };
    }
  } else if (selection !== 'fastest') {
    const opt = plan.options.find((o) => o.limitM === selection);
    const route = opt ? optionAsRoute(opt) : null;
    if (opt && route) {
      return {
        selection,
        route,
        isFastest: false,
        isHelp: false,
        isBackup: false,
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
    isHelp: false,
    isBackup: false,
    extraMinutes: 0,
    limitM: null,
    feasible: true,
  };
}

/** "2.0 km" / "800 m" for a backup route's held limit. */
export function formatBackupLimit(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${m} m`;
}

export interface GapFromSpans {
  longestGapM: number;
  startM: number;
  endM: number;
}

/** Longest gap from a set of near-place stretches (metres along the route). */
export function gapFromSpans(spans: [number, number][], totalM: number): GapFromSpans {
  if (spans.length === 0) return { longestGapM: totalM, startM: 0, endM: totalM };
  const ordered = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const [f, t] of ordered) {
    const last = merged[merged.length - 1];
    if (last && f <= last[1]) {
      if (t > last[1]) last[1] = t;
    } else {
      merged.push([f, t]);
    }
  }
  let best = Math.max(0, merged[0][0]);
  let bestStart = 0;
  let bestEnd = merged[0][0];
  let prevEnd = merged[0][1];
  for (let i = 1; i < merged.length; i++) {
    const gap = merged[i][0] - prevEnd;
    if (gap > best) {
      best = gap;
      bestStart = prevEnd;
      bestEnd = merged[i][0];
    }
    if (merged[i][1] > prevEnd) prevEnd = merged[i][1];
  }
  const tail = totalM - prevEnd;
  if (tail > best) {
    best = tail;
    bestStart = prevEnd;
    bestEnd = totalM;
  }
  return { longestGapM: best, startM: bestStart, endM: bestEnd };
}

/**
 * The longest gap when one place on the route is closed, calculated in the
 * browser from `place_spans`. Returns null for old-format data or an unknown id.
 */
export function closedPlaceGap(route: PlanRoute, closedId: string): GapFromSpans | null {
  if (!route.placeSpans) return null;
  if (!(closedId in route.placeSpans)) return null;
  const spans: [number, number][] = [];
  for (const [id, list] of Object.entries(route.placeSpans)) {
    if (id === closedId) continue;
    for (const s of list) spans.push(s);
  }
  return gapFromSpans(spans, route.distanceM);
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

// ---------------------------------------------------------------------------
// Path comparison: the fastest route, every feasible option and every help
// route, exact duplicates merged (same coordinate list), sorted by minutes
// then smaller gap, with the fastest route always first.
// ---------------------------------------------------------------------------

export interface ComparisonPath {
  key: string;
  letter: string;
  route: PlanRoute;
  minutes: number;
  longestGapM: number;
  extraMinutes: number;
  /** null on old-format data (no `places` field in the response). */
  places: PlanPlace[] | null;
  placeCount: number;
  /** Separate spots along the route; null on old-format data. */
  spotCount: number | null;
  isFastest: boolean;
  /** Feasible limits whose route has exactly this coordinate list, tightest first. */
  limits: number[];
  helpIndex: number | null;
  backupIndex: number | null;
  /** Limit a backup route holds if any one place is closed; null otherwise. */
  backupLimitM: number | null;
  /** Selection that picks this path: 'fastest', the tightest limit, a help route or a backup route. */
  selection: GapSelection;
}

function geometryKey(geom: LngLat[]): string {
  return geom.map((p) => `${p[0]},${p[1]}`).join(';');
}

const pathsCache = new WeakMap<AppPlan, ComparisonPath[]>();

export function buildPaths(plan: AppPlan): ComparisonPath[] {
  const cached = pathsCache.get(plan);
  if (cached) return cached;
  interface Entry {
    key: string;
    route: PlanRoute;
    isFastest: boolean;
    limits: number[];
    helpIndex: number | null;
    backupIndex: number | null;
    backupLimitM: number | null;
  }
  const entries: Entry[] = [];
  const byKey = new Map<string, Entry>();
  const add = (
    route: PlanRoute,
    isFastest: boolean,
    limit: number | null,
    helpIndex: number | null,
    backupIndex: number | null = null,
    backupLimitM: number | null = null,
  ) => {
    const key = geometryKey(route.geometry);
    let e = byKey.get(key);
    if (!e) {
      e = { key, route, isFastest, limits: [], helpIndex, backupIndex, backupLimitM };
      byKey.set(key, e);
      entries.push(e);
    } else {
      if (isFastest) e.isFastest = true;
      if (helpIndex !== null && e.helpIndex === null && e.limits.length === 0 && !e.isFastest) {
        e.helpIndex = helpIndex;
      }
      if (backupIndex !== null && e.backupIndex === null) {
        e.backupIndex = backupIndex;
        e.backupLimitM = backupLimitM;
      }
    }
    if (limit !== null) e.limits.push(limit);
  };
  add(plan.fastest, true, null, null);
  for (const o of plan.options) {
    if (!o.feasible) continue;
    const r = optionAsRoute(o);
    if (r) add(r, false, o.limitM, null);
  }
  plan.helpRoutes.forEach((r, i) => add(r, false, null, i));
  plan.backupRoutes.forEach((r, i) => add(r, false, null, null, i, r.limitM));

  const fastestEntry = entries.find((e) => e.isFastest) ?? entries[0];
  const rest = entries
    .filter((e) => e !== fastestEntry)
    .sort((a, b) => a.route.minutes - b.route.minutes || a.route.longestGapM - b.route.longestGapM);
  const ordered = fastestEntry ? [fastestEntry, ...rest] : rest;

  const result = ordered.map((e, i) => {
    const letter = String.fromCharCode(65 + (i % 26));
    const limits = [...e.limits].sort((a, b) => a - b);
    const selection: GapSelection = e.isFastest
      ? 'fastest'
      : limits.length > 0
        ? limits[0]
        : e.helpIndex !== null
          ? (`help-${e.helpIndex}` as HelpSelection)
          : e.backupIndex !== null
            ? (`backup-${e.backupIndex}` as BackupSelection)
            : 'fastest';
    const places = e.route.places;
    const placeCount = places !== null ? places.length : e.route.stopsAlong.length;
    const spotCount = places !== null ? countSeparateSpots(places) : null;
    return {
      key: e.key,
      letter,
      route: e.route,
      minutes: e.route.minutes,
      longestGapM: e.route.longestGapM,
      extraMinutes: Math.max(0, Math.round((e.route.minutes - plan.fastest.minutes) * 10) / 10),
      places,
      placeCount,
      spotCount,
      isFastest: e.isFastest,
      limits,
      helpIndex: e.helpIndex,
      backupIndex: e.backupIndex,
      backupLimitM: e.backupLimitM,
      selection,
    };
  });
  pathsCache.set(plan, result);
  return result;
}

/** The comparison path that a selection (fastest, a limit, a help route or a backup route) points at. */
export function pathForSelection(paths: ComparisonPath[], selection: GapSelection): ComparisonPath | null {
  if (paths.length === 0) return null;
  if (selection === 'fastest') return paths.find((p) => p.isFastest) ?? paths[0];
  if (isHelpSelection(selection)) {
    const idx = Number(selection.slice('help-'.length));
    return paths.find((p) => p.helpIndex === idx) ?? paths.find((p) => p.isFastest) ?? paths[0];
  }
  if (isBackupSelection(selection)) {
    const idx = Number(selection.slice('backup-'.length));
    return paths.find((p) => p.backupIndex === idx) ?? paths.find((p) => p.isFastest) ?? paths[0];
  }
  return paths.find((p) => p.limits.includes(selection)) ?? paths.find((p) => p.isFastest) ?? paths[0];
}

export function insideBbox(coord: LngLat, bbox: [number, number, number, number]): boolean {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  return coord[0] >= minLon && coord[0] <= maxLon && coord[1] >= minLat && coord[1] <= maxLat;
}

export function formatSharePercent(share: number): string {
  const pct = share * 100;
  return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(2)}%`;
}
