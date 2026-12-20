/**
 * One selected route, one set of trip numbers, for every view.
 *
 * The Planner, map labels, Rider view, Customer view, "For apps" and the trip
 * line all read the same plan and the same selection and derive their numbers
 * through this module, so the pickup, drop, route, minutes, gap and arrival
 * can never disagree between views.
 */
import type { AppPlan, GapSelection, PlanRoute } from '../data/api.ts';
import {
  buildPaths,
  defaultSelection,
  formatBackupLimit,
  isBackupSelection,
  isHelpSelection,
  pathForSelection,
  selectRoute,
} from '../data/api.ts';
import { formatClock12, type TripTimeMode } from './clock.ts';
import { formatLimit } from './format.ts';
import { formatVisibilityM } from './fogBands.ts';

function geometryKey(geom: readonly [number, number][]): string {
  let out = '';
  for (const p of geom) out += `${p[0]},${p[1]};`;
  return out;
}

/** Same road geometry (the route the rider sees on the map). */
export function sameRoute(a: PlanRoute, b: PlanRoute): boolean {
  if (a === b) return true;
  if (a.geometry.length !== b.geometry.length) return false;
  return geometryKey(a.geometry) === geometryKey(b.geometry);
}

/**
 * The selection that picks the route recommended under the company rule.
 * Uses `plan.recommended.path` from the API; falls back to the old default
 * (tightest limit within `maxExtra`) on older APIs that have no `recommended`.
 */
export function recommendedSelection(plan: AppPlan, maxExtra = 6): GapSelection {
  const rec = plan.recommended;
  if (!rec) return defaultSelection(plan, maxExtra);
  const p = rec.path;
  if (p === 'fastest') return 'fastest';
  if (/^\d+$/.test(p)) {
    const n = Number(p);
    if (plan.options.some((o) => o.limitM === n && o.feasible)) return n;
  }
  if (/^help-\d+$/.test(p) || /^backup-\d+$/.test(p)) return p as GapSelection;
  return 'fastest';
}

/** Held for new orders? Never while a ride is already running. */
export function isHeld(plan: AppPlan | null, rideActive: boolean): boolean {
  return Boolean(plan && !rideActive && plan.dispatch?.status === 'hold');
}

/** The held sentence, e.g. "Orders are paused for thick fog. Airport visibility: 200 m." */
export function heldMessage(plan: AppPlan | null): string | null {
  const d = plan?.dispatch;
  if (!d || d.status !== 'hold') return null;
  if (typeof d.visibility_m !== 'number' || !Number.isFinite(d.visibility_m)) {
    return 'Orders are paused for thick fog.';
  }
  return `Orders are paused for thick fog. Airport visibility: ${formatVisibilityM(d.visibility_m)}.`;
}

export interface TripViewArgs {
  plan: AppPlan;
  gapSel: GapSelection;
  departureMin: number;
  /** Company rule: extra minutes allowed. */
  deliveryExtra: number;
  rideActive: boolean;
  /** True when the rider picked a route by hand in the Planner. */
  chosenByHand: boolean;
  pickupName: string | null;
  dropName: string | null;
  /** "demo" keeps the fixed 6:00 AM departure; "live" (the default) departs now. */
  timeMode?: TripTimeMode;
}

export interface TripView {
  pickupName: string;
  dropName: string;
  /** Full route name for the trip line, e.g. "Dhundh · 1 km limit". */
  routeName: string;
  /** Short route name, e.g. "Fastest", "Dhundh" or "Path E". */
  routeLabel: string;
  minutes: number;
  gapM: number;
  distanceKm: number;
  arrivalMin: number;
  /** Arrival in India time, e.g. "6:14 PM". */
  arrivalClock: string;
  /** Departure in India time, e.g. "6:00 AM". */
  departureClock: string;
  /** "Demo · departs 6:00 AM" or "Depart now · 5:31 PM". */
  departureLabel: string;
  held: boolean;
  heldText: string | null;
  chosenByHand: boolean;
  recommendedSelection: GapSelection;
  recommendedMinutes: number | null;
  recommendedGapM: number | null;
  /** Selected route adds more minutes than the company rule allows. */
  breaksRule: boolean;
  /** Selected route is not the route the company rule recommends. */
  differsFromRecommended: boolean;
}

export function computeTripView({
  plan,
  gapSel,
  departureMin,
  deliveryExtra,
  rideActive,
  chosenByHand,
  pickupName,
  dropName,
  timeMode = 'live',
}: TripViewArgs): TripView {
  const sel = selectRoute(plan, gapSel);
  const paths = buildPaths(plan);
  const path = pathForSelection(paths, gapSel);
  const routeName =
    isHelpSelection(gapSel) || isBackupSelection(gapSel)
      ? path
        ? `Path ${path.letter}${isBackupSelection(gapSel) && path.backupLimitM ? ` · holds ${formatBackupLimit(path.backupLimitM)}` : ''}`
        : 'Dhundh'
      : sel.isFastest
        ? 'Fastest'
        : typeof gapSel === 'number'
          ? `Dhundh · ${formatLimit(gapSel)} limit`
          : 'Dhundh';
  const routeLabel =
    (isHelpSelection(gapSel) || isBackupSelection(gapSel)) && path
      ? `Path ${path.letter}`
      : sel.isFastest
        ? 'Fastest'
        : 'Dhundh';

  const recSel = recommendedSelection(plan, deliveryExtra);
  const recRoute = selectRoute(plan, recSel).route;
  const rec = plan.recommended;
  const held = isHeld(plan, rideActive);
  const arrivalMin = departureMin + sel.route.minutes;
  const departureClock = formatClock12(departureMin);
  const departureLabel =
    timeMode === 'demo' ? `Demo · departs ${departureClock}` : `Depart now · ${departureClock}`;

  return {
    pickupName: pickupName ?? 'Pickup',
    dropName: dropName ?? 'Drop',
    routeName,
    routeLabel,
    minutes: sel.route.minutes,
    gapM: sel.route.longestGapM,
    distanceKm: sel.route.distanceKm,
    arrivalMin,
    arrivalClock: formatClock12(arrivalMin),
    departureClock,
    departureLabel,
    held,
    heldText: held ? heldMessage(plan) : null,
    chosenByHand: chosenByHand && !sameRoute(sel.route, recRoute),
    recommendedSelection: recSel,
    recommendedMinutes: rec ? rec.minutes : null,
    recommendedGapM: rec ? rec.longest_gap_m : null,
    breaksRule: sel.extraMinutes > deliveryExtra + 1e-9,
    differsFromRecommended: !sameRoute(sel.route, recRoute),
  };
}

/** Canonical data-* attributes a test (or a screen reader) can read from any view. */
export function tripDataAttrs(view: TripView): Record<string, string> {
  const attrs: Record<string, string> = {
    'data-pickup': view.pickupName,
    'data-drop': view.dropName,
    'data-route': view.routeLabel,
    'data-route-name': view.routeName,
    'data-minutes': String(Math.round(view.minutes * 10) / 10),
    'data-gap-m': String(Math.round(view.gapM)),
    'data-arrival': view.arrivalClock,
    'data-departure-label': view.departureLabel,
    'data-held': view.held ? 'true' : 'false',
    'data-chosen-by-hand': view.chosenByHand ? 'true' : 'false',
    'data-breaks-rule': view.breaksRule ? 'true' : 'false',
  };
  if (view.held) delete attrs['data-arrival'];
  return attrs;
}
