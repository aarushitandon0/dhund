/**
 * Airport visibility bands -> suggested longest-gap limit.
 *
 * The band names follow the India Meteorological Department (IMD). The gap
 * limits are Dhundh's own suggested defaults, not an official standard.
 * Visibility is measured at the airport, not on each road, and never means a
 * route has better visibility or less fog.
 */

export type FogBandId = 'very_dense' | 'dense' | 'moderate' | 'shallow' | 'clear';

export interface FogBand {
  id: FogBandId;
  label: string;
  /** Inclusive lower bound in metres. */
  minM: number;
  /** Inclusive upper bound in metres (Infinity for clear). */
  maxM: number;
  rangeText: string;
  /** Dhundh's suggested default limit, or null for no limit. */
  defaultLimitM: number | null;
  /** Very dense fog also suggests holding new orders. */
  holdOrders: boolean;
}

export const FOG_BANDS: FogBand[] = [
  { id: 'very_dense', label: 'Very dense fog', minM: 0, maxM: 50, rangeText: '0–50 m', defaultLimitM: 1000, holdOrders: true },
  { id: 'dense', label: 'Dense fog', minM: 51, maxM: 200, rangeText: '51–200 m', defaultLimitM: 1000, holdOrders: false },
  { id: 'moderate', label: 'Moderate fog', minM: 201, maxM: 500, rangeText: '201–500 m', defaultLimitM: 1500, holdOrders: false },
  { id: 'shallow', label: 'Shallow fog', minM: 501, maxM: 1000, rangeText: '501–1000 m', defaultLimitM: 2000, holdOrders: false },
  { id: 'clear', label: 'Over 1000 m', minM: 1001, maxM: Infinity, rangeText: 'over 1000 m', defaultLimitM: null, holdOrders: false },
];

export type FogBandLimits = Record<FogBandId, number | null>;

export function defaultFogBandLimits(): FogBandLimits {
  const out = {} as FogBandLimits;
  for (const b of FOG_BANDS) out[b.id] = b.defaultLimitM;
  return out;
}

export function bandById(id: FogBandId): FogBand {
  return FOG_BANDS.find((b) => b.id === id) ?? FOG_BANDS[FOG_BANDS.length - 1];
}

/**
 * Band for a measured visibility in metres. Uses the stated band edges:
 * 50 -> very dense, 51 -> dense, 200 -> dense, 201 -> moderate,
 * 500 -> moderate, 501 -> shallow, 1000 -> shallow, 1001 -> clear.
 */
export function bandForVisibility(visibilityM: number): FogBand {
  const v = Number.isFinite(visibilityM) ? Math.max(0, visibilityM) : Infinity;
  if (v <= 50) return bandById('very_dense');
  if (v <= 200) return bandById('dense');
  if (v <= 500) return bandById('moderate');
  if (v <= 1000) return bandById('shallow');
  return bandById('clear');
}

/** "2 km" / "1.5 km" / "800 m" for a suggested limit. */
export function formatBandLimit(limitM: number | null): string {
  if (limitM === null) return 'no limit';
  if (limitM >= 1000) {
    const km = limitM / 1000;
    return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
  }
  return `${limitM} m`;
}

export interface ConditionsReading {
  station_name?: string | null;
  observed_at?: string | null;
  visibility_m?: number | null;
  at_least?: boolean | null;
}

export type ReadingFreshness =
  | { status: 'missing'; reason: string }
  | { status: 'old'; reason: string; ageMinutes: number }
  | { status: 'ok'; visibilityM: number; visibilityText: string };

export const READING_MAX_AGE_MS = 2 * 60 * 60 * 1000;

export function formatVisibilityM(visibilityM: number, atLeast = false): string {
  if (atLeast) return '10 km or more';
  if (visibilityM >= 1000) {
    const km = visibilityM / 1000;
    return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
  }
  return `${Math.round(visibilityM)} m`;
}

/**
 * Check a /conditions reply against the 2-hour freshness rule.
 * Missing readings and readings over 2 hours old never set a limit.
 */
export function checkReading(cond: ConditionsReading | null | undefined, nowMs: number): ReadingFreshness {
  if (!cond || typeof cond.visibility_m !== 'number' || !Number.isFinite(cond.visibility_m)) {
    return { status: 'missing', reason: 'No airport visibility reading right now, so no limit was set.' };
  }
  const obs = cond.observed_at ? Date.parse(cond.observed_at) : NaN;
  if (!Number.isFinite(obs)) {
    return { status: 'missing', reason: 'No airport visibility reading right now, so no limit was set.' };
  }
  const age = nowMs - obs;
  if (age > READING_MAX_AGE_MS) {
    return {
      status: 'old',
      ageMinutes: Math.floor(age / 60000),
      reason: 'The latest airport reading is more than 2 hours old, so no limit was set.',
    };
  }
  const atLeast = Boolean(cond.at_least);
  const visibilityM = atLeast ? Math.max(cond.visibility_m, 10000) : cond.visibility_m;
  return { status: 'ok', visibilityM, visibilityText: formatVisibilityM(cond.visibility_m, atLeast) };
}

export interface LimitOption {
  limitM: number;
  feasible: boolean;
}

export interface ResolvedLimit {
  /** The limit to select, or null to leave the slider where it is (no limit suggested). */
  limitM: number | null;
  /** True when the suggested limit could not be met and the closest feasible one was used. */
  adjusted: boolean;
  /** True when no feasible limit exists at all; the fastest route stays selected. */
  fallbackFastest: boolean;
  /** The limit that was suggested before checking feasibility. */
  suggestedLimitM: number | null;
}

/** Pick the suggested limit, or the closest feasible one when it cannot be met. */
export function resolveLimit(suggestedLimitM: number | null, options: readonly LimitOption[]): ResolvedLimit {
  if (suggestedLimitM === null) {
    return { limitM: null, adjusted: false, fallbackFastest: false, suggestedLimitM: null };
  }
  const feasible = options.filter((o) => o.feasible);
  if (feasible.some((o) => o.limitM === suggestedLimitM)) {
    return { limitM: suggestedLimitM, adjusted: false, fallbackFastest: false, suggestedLimitM };
  }
  if (feasible.length === 0) {
    return { limitM: null, adjusted: true, fallbackFastest: true, suggestedLimitM };
  }
  // Closest by absolute difference; on a tie prefer the tighter (smaller) limit.
  let best = feasible[0].limitM;
  let bestDiff = Math.abs(best - suggestedLimitM);
  for (const o of feasible.slice(1)) {
    const diff = Math.abs(o.limitM - suggestedLimitM);
    if (diff < bestDiff || (diff === bestDiff && o.limitM < best)) {
      best = o.limitM;
      bestDiff = diff;
    }
  }
  return { limitM: best, adjusted: true, fallbackFastest: false, suggestedLimitM };
}

export interface FogSuggestion {
  band: FogBand;
  limitM: number | null;
  holdOrders: boolean;
}

/** Suggested limit for a band, using the company's edited band limits. */
export function suggestForBand(band: FogBand, limits: FogBandLimits): FogSuggestion {
  const edited = band.id in limits ? limits[band.id] : band.defaultLimitM;
  return { band, limitM: edited, holdOrders: band.holdOrders };
}

/** One-line reason for a live match, e.g. "Airport visibility 700 m, shallow fog. Limit set to 2 km." */
export function liveReasonLine(
  visibilityText: string,
  band: FogBand,
  resolved: ResolvedLimit,
): string {
  const bandName = band.id === 'clear' ? 'no fog' : band.label.toLowerCase();
  const head = `Airport visibility ${visibilityText}, ${bandName}.`;
  if (resolved.suggestedLimitM === null) {
    return `${head} No limit suggested.`;
  }
  if (resolved.fallbackFastest) {
    return `${head} No gap limit can be met on this trip, so the fastest route is shown.`;
  }
  if (resolved.adjusted) {
    return `${head} ${formatBandLimit(resolved.suggestedLimitM)} could not be met on this trip, so the limit is set to the closest one that can: ${formatBandLimit(resolved.limitM)}.`;
  }
  if (band.holdOrders) {
    return `${head} New orders would be held; still showing the ${formatBandLimit(resolved.limitM)} plan.`;
  }
  return `${head} Limit set to ${formatBandLimit(resolved.limitM)}.`;
}

/** One-line reason for a manual preview (not live weather). */
export function previewReasonLine(band: FogBand, resolved: ResolvedLimit): string {
  const name = band.id === 'clear' ? 'no fog limit' : band.label.toLowerCase();
  const head = `Preview only, not live: ${name} (${band.rangeText}).`;
  if (resolved.suggestedLimitM === null) return `${head} No limit suggested.`;
  if (resolved.fallbackFastest) {
    return `${head} No gap limit can be met on this trip, so the fastest route is shown.`;
  }
  if (resolved.adjusted) {
    return `${head} ${formatBandLimit(resolved.suggestedLimitM)} could not be met, so the limit is set to the closest one that can: ${formatBandLimit(resolved.limitM)}.`;
  }
  if (band.holdOrders) {
    return `${head} New orders would be held; showing the ${formatBandLimit(resolved.limitM)} plan.`;
  }
  return `${head} Limit set to ${formatBandLimit(resolved.limitM)}.`;
}
