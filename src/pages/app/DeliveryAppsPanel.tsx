import type { ReactNode } from 'react';
import type { ApiError, AppPlan, CityInfo, GapSelection, LatLon } from '../../data/api';
import { countSeparateSpots, roundCoord, selectRoute } from '../../data/api';
import { formatGap } from '../../data/dhundh';
import fleetRaw from '../../data/fleet_policy.json';
import pauseHistoryRaw from '../../data/pause_history.json';
import ApiErrorCard, { isUnreachable } from './ApiErrorCard';
import type { FieldValue } from './PlaceField';
import { FOG_BANDS, formatBandLimit, type FogBandLimits } from '../../lib/fogBands';
import { computeTripView, tripDataAttrs } from '../../lib/tripView';

const STEPS = [0, 2, 4, 6, 8, 10] as const;

const PAUSE_STEPS = [
  { value: 0, label: 'Off' },
  { value: 50, label: '50 m' },
  { value: 200, label: '200 m' },
  { value: 500, label: '500 m' },
  { value: 1000, label: '1 km' },
] as const;

interface PauseHistoryLimit {
  under_hours: number;
  mornings_affected: number;
  dates: string[];
}

interface PauseHistoryCity {
  station: string;
  station_name: string;
  hours_total: number;
  hours_with_reading: number;
  missing_hours: number;
  mornings_total: number;
  limits: Record<string, PauseHistoryLimit>;
}

interface PauseHistoryFile {
  generated_at: string;
  days: number;
  hours_ist: number[];
  limits_m: number[];
  cities: Record<string, PauseHistoryCity>;
}

const pauseHistory = pauseHistoryRaw as unknown as PauseHistoryFile;

function formatVisibility(m: number): string {
  if (m >= 1000) {
    const km = Number((m / 1000).toFixed(1));
    return `${km} km`;
  }
  return `${Math.round(m)} m`;
}

/** ISO timestamp -> "6:30 PM" in India Standard Time. */
function istClock(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const ist = new Date(ms + (5 * 60 + 30) * 60 * 1000);
  const h24 = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

interface FleetLimit {
  changed: number;
  nothing_better: number;
  avg_extra_minutes: number;
  avg_extra_km: number;
  median_gap_before: number;
  median_gap_after: number;
  p90_gap_before: number;
  p90_gap_after: number;
  median_backup_before: number;
  median_backup_after: number;
  median_spots_before: number;
  median_spots_after: number;
}

interface FleetCity {
  trips: number;
  no_route_pairs: number;
  redraws: number;
  out_of_range_draws: number;
  other_error_pairs: number;
  gap_limited_routes_broken: number;
  broken_with_backup_route: number;
  backup_extra_minutes_median: number | null;
  limits: Record<string, FleetLimit>;
}

interface FleetFile {
  seed: number;
  date: string;
  trips_per_city: number;
  definition: string;
  rule_limits_minutes: number[];
  cities: Record<string, FleetCity>;
}

const fleet = fleetRaw as unknown as FleetFile;

function fmtExtraMinutes(min: number): string {
  if (min >= 1) return String(Math.round(min));
  return min.toFixed(1);
}

function Card({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="rounded-xl border border-white/8 bg-white/[0.03] p-3">
      <div className="mono-label text-[12px] text-sky">{title}</div>
      <p className="mt-1.5 text-[14px] leading-snug text-frost">{children}</p>
    </div>
  );
}

export default function DeliveryAppsPanel({
  city,
  pickup,
  drop,
  departureMin,
  plan,
  loading,
  error,
  onRetry,
  extraMinutes,
  onExtraMinutes,
  pauseBelowM,
  onPauseBelowM,
  fogBandLimits,
  onFogBandLimits,
  gapSel,
  chosenByHand,
}: {
  city: CityInfo;
  pickup: FieldValue | null;
  drop: FieldValue | null;
  departureMin: number;
  plan: AppPlan | null;
  loading: boolean;
  error: ApiError | null;
  onRetry: () => void;
  extraMinutes: number;
  onExtraMinutes: (n: number) => void;
  pauseBelowM: number;
  onPauseBelowM: (n: number) => void;
  fogBandLimits: FogBandLimits;
  onFogBandLimits: (updater: (prev: FogBandLimits) => FogBandLimits) => void;
  gapSel: GapSelection;
  chosenByHand: boolean;
}) {
  const cityData = fleet.cities[city.id] ?? null;
  const limitData = cityData ? (cityData.limits[String(extraMinutes)] ?? null) : null;
  const rec = plan?.recommended ?? null;
  const dispatch = plan?.dispatch ?? null;
  const stepIndex = Math.max(0, STEPS.indexOf(extraMinutes as (typeof STEPS)[number]));
  const pauseStep = PAUSE_STEPS.find((p) => p.value === pauseBelowM) ?? PAUSE_STEPS[0];
  const pauseCity = pauseHistory.cities[city.id] ?? null;
  const pauseLimit = pauseBelowM > 0 && pauseCity ? (pauseCity.limits[String(pauseBelowM)] ?? null) : null;

  // The same selected route and numbers as the map, Planner, Rider, Customer and trip line.
  const view = plan
    ? computeTripView({
        plan,
        gapSel,
        departureMin,
        deliveryExtra: extraMinutes,
        rideActive: false,
        chosenByHand,
        pickupName: pickup?.name ?? null,
        dropName: drop?.name ?? null,
      })
    : null;
  const selected = plan ? selectRoute(plan, gapSel) : null;
  const selectedSpots = selected?.route.places ? countSeparateSpots(selected.route.places) : null;
  const held = Boolean(view?.held);

  const requestBody: {
    city: string;
    pickup: LatLon | null;
    drop: LatLon | null;
    definition: string;
    max_extra_minutes: number;
    pause_below_m?: number;
  } = {
    city: city.id,
    pickup: pickup
      ? { lat: roundCoord(pickup.coord[1], 5), lon: roundCoord(pickup.coord[0], 5) }
      : null,
    drop: drop ? { lat: roundCoord(drop.coord[1], 5), lon: roundCoord(drop.coord[0], 5) } : null,
    definition: plan?.definition ?? 'B',
    max_extra_minutes: extraMinutes,
  };
  if (pauseBelowM > 0) requestBody.pause_below_m = pauseBelowM;
  const responsePreview = rec
    ? dispatch
      ? { recommended: rec, dispatch }
      : { recommended: rec }
    : dispatch
      ? { dispatch }
      : null;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className="mb-2 text-[15px] leading-relaxed text-mist/85">
          For the delivery company: how many extra minutes it allows and when to pause new orders.
        </p>
        <h2 className="text-[20px] font-medium leading-snug text-frost">
          One rule for the app. One route for the rider.
        </h2>
        <p className="mt-1.5 text-[14px] leading-relaxed text-mist/75">
          The delivery app sends one limit. Dhundh answers with one route, before the rider leaves.
        </p>
      </div>

      <section aria-label="Fog pause rule">
        <span className="text-[15px] font-medium text-frost">
          Hold new orders when measured visibility is under
        </span>
        <div className="mt-2 grid grid-cols-5 gap-1.5" role="group" aria-label="Fog pause limit">
          {PAUSE_STEPS.map((p) => (
            <button
              key={p.value}
              type="button"
              aria-pressed={pauseBelowM === p.value}
              onClick={() => onPauseBelowM(p.value)}
              className={`mono-num rounded-lg border px-1 text-[13px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                pauseBelowM === p.value
                  ? 'border-sky/60 bg-sky/15 text-sky'
                  : 'border-white/10 text-mist hover:border-sky/40 hover:text-frost'
              }`}
              style={{ minHeight: 44 }}
            >
              {p.label}
            </button>
          ))}
        </div>
        {pauseBelowM > 0 && (
          <div className="mt-2.5 flex flex-col gap-1.5 rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-3 text-[13px] leading-snug">
            {dispatch ? (
              dispatch.status === 'unknown' ||
              dispatch.visibility_m === null ||
              !dispatch.observed_at ||
              !dispatch.station_name ? (
                <p className="text-frost">No recent airport report. The app should decide.</p>
              ) : (
                <p className="text-frost">
                  Now: {formatVisibility(dispatch.visibility_m)} at {dispatch.station_name},{' '}
                  {istClock(dispatch.observed_at)}.{' '}
                  {dispatch.status === 'hold' ? 'New orders would be held.' : 'New orders can go out.'}
                </p>
              )
            ) : loading ? (
              <p role="status" className="text-mist/80">
                Checking the latest airport report…
              </p>
            ) : (
              <p className="text-frost">No recent airport report. The app should decide.</p>
            )}
            {pauseLimit && pauseCity && (
              <p className="text-mist/80">
                In the last {pauseHistory.days} days, {pauseLimit.under_hours} of {pauseCity.hours_total} hours between
                5 and 9 AM were under {pauseStep.label} at this airport.
                {pauseCity.missing_hours > 0
                  ? ` Data was missing for ${pauseCity.missing_hours} of those hours.`
                  : ''}
              </p>
            )}
          </div>
        )}
        <p className="mt-2 text-[12px] leading-relaxed text-mist/70">
          This is the one control for holding orders. One airport reading for the whole city, not for each road. Riders
          should not lose pay for held time.
        </p>
      </section>

      <section aria-label="Fog bands and the gap limit">
        <h3 className="text-[15px] font-medium text-frost">Suggested gap limit for each fog band</h3>
        <p className="mt-1 text-[12px] leading-relaxed text-mist/70">
          Dhundh&rsquo;s suggested defaults, not an official standard. Only the band names follow the India
          Meteorological Department (IMD). Visibility is measured at the airport, not on each road; it never means a
          route has better visibility or less fog.
        </p>
        <ul className="mt-2.5 flex flex-col gap-1.5">
          {FOG_BANDS.map((b) => {
            const value = b.id in fogBandLimits ? fogBandLimits[b.id] : b.defaultLimitM;
            const options = Array.from(new Set([...(city.limits_m ?? []), ...(value !== null ? [value] : [])])).sort(
              (a, z) => z - a,
            );
            return (
              <li
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/8 bg-white/[0.02] px-2.5 py-2"
              >
                <div className="min-w-0">
                  <div className="text-[14px] text-frost">{b.label}</div>
                  <div className="mono-num text-[12px] text-mist/65">
                    {b.rangeText}
                    {b.holdOrders ? ' · suggests holding new orders (use the hold rule above)' : ''}
                  </div>
                </div>
                <select
                  aria-label={`${b.label} gap limit`}
                  value={value === null ? 'none' : String(value)}
                  onChange={(e) => {
                    const next = e.target.value === 'none' ? null : Number(e.target.value);
                    onFogBandLimits((prev) => ({ ...prev, [b.id]: next }));
                  }}
                  className="rounded-lg border border-white/12 bg-night/70 px-2.5 text-[13px] text-frost outline-none focus:border-sky/60"
                  style={{ minHeight: 40 }}
                >
                  <option value="none">No limit</option>
                  {options.map((m) => (
                    <option key={m} value={String(m)}>
                      {formatBandLimit(m)}
                    </option>
                  ))}
                </select>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label="Extra minutes allowed">
        <label htmlFor="delivery-extra-slider" className="text-[15px] font-medium text-frost">
          Extra minutes allowed on a foggy morning
        </label>
        <div className="mt-2 flex items-baseline justify-between gap-3">
          <span className="mono-label text-[12px] text-mist/75">Rule</span>
          <span className="mono-num text-[20px] font-medium text-sky">+{extraMinutes} min</span>
        </div>
        <input
          id="delivery-extra-slider"
          type="range"
          min={0}
          max={STEPS.length - 1}
          step={1}
          value={stepIndex}
          aria-label="Extra minutes allowed on a foggy morning"
          aria-valuetext={`${extraMinutes} extra minutes allowed`}
          onChange={(e) => {
            const v = STEPS[Number(e.target.value)];
            if (v !== undefined) onExtraMinutes(v);
          }}
          className="gap-slider mt-2 w-full"
          style={{ ['--fill' as string]: `${(stepIndex / (STEPS.length - 1)) * 100}%` }}
        />
        <div className="mt-1 grid grid-cols-6 gap-1.5">
          {STEPS.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={extraMinutes === s}
              onClick={() => onExtraMinutes(s)}
              className={`mono-num rounded-lg border px-1 text-[13px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                extraMinutes === s
                  ? 'border-sky/60 bg-sky/15 text-sky'
                  : 'border-white/10 text-mist hover:border-sky/40 hover:text-frost'
              }`}
              style={{ minHeight: 44 }}
            >
              {s}
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Simulated trips" className="holo rounded-xl p-4">
        {limitData && cityData ? (
          <>
            <div className="grid grid-cols-2 gap-x-4 gap-y-4">
              <div>
                <div className="mono-label text-[12px] text-mist/75">Trips with a better route</div>
                <div className="mono-num mt-1.5 text-[1.9rem] font-medium leading-none text-frost">
                  {limitData.changed} <span className="text-[1rem] text-mist/70">of {cityData.trips}</span>
                </div>
              </div>
              <div className="border-l border-white/10 pl-4">
                <div className="mono-label text-[12px] text-mist/75">Average extra time per trip</div>
                <div className="mono-num mt-1.5 text-[1.9rem] font-medium leading-none text-frost">
                  +{limitData.avg_extra_minutes.toFixed(1)} <span className="text-[1rem] text-mist/70">min</span>
                </div>
              </div>
              <div className="border-t border-white/10 pt-3.5">
                <div className="mono-label text-[12px] text-mist/75">Average extra distance per trip</div>
                <div className="mono-num mt-1.5 text-[1.9rem] font-medium leading-none text-frost">
                  +{limitData.avg_extra_km.toFixed(2)} <span className="text-[1rem] text-mist/70">km</span>
                </div>
              </div>
              <div className="border-l border-t border-white/10 pl-4 pt-3.5">
                <div className="mono-label text-[12px] text-mist/75">Typical longest gap: before → after</div>
                <div className="mono-num mt-1.5 text-[1.35rem] font-medium leading-tight text-gap">
                  {(limitData.median_gap_before / 1000).toFixed(1)} km →{' '}
                  {(limitData.median_gap_after / 1000).toFixed(1)} km
                </div>
              </div>
            </div>
            <p className="mt-3 text-[12px] leading-relaxed text-mist/70">
              {cityData.trips} simulated trips for {city.name}, not real orders. Measured without parking areas.
            </p>
          </>
        ) : (
          <p className="text-[14px] text-mist/75">
            No simulated-trip numbers for {city.name} yet, so none are shown.
          </p>
        )}
      </section>

      <section
        aria-label="Current trip under the rule"
        data-view="delivery"
        {...(view ? tripDataAttrs(view) : {})}
      >
        <h3 className="mb-2 text-[15px] font-medium text-frost">This trip under the same rule</h3>
        {error ? (
          isUnreachable(error) ? (
            <ApiErrorCard onRetry={onRetry} />
          ) : (
            <div role="alert" className="rounded-xl border border-gap/45 bg-gap/10 p-3.5">
              <p className="text-[14px] text-frost">{error.message}</p>
            </div>
          )
        ) : !pickup || !drop ? (
          <p className="text-[14px] text-mist/75">Pick a pickup and a drop to apply the rule.</p>
        ) : loading && !view ? (
          <p role="status" className="text-[14px] text-mist/80">
            Applying the rule…
          </p>
        ) : view && selected ? (
          <>
            <div className="flex flex-col gap-2">
              <Card title="App">
                Sends pickup ({pickup.name}), drop ({drop.name}) and the limit ({extraMinutes} extra minutes allowed).
              </Card>
              <Card title="Rider" testId="rule-rider-card">
                {view.routeLabel}: {view.minutes} min, longest gap {formatGap(view.gapM)}
                {selectedSpots !== null ? `, ${selectedSpots} separate ${selectedSpots === 1 ? 'spot' : 'spots'}` : ''}.
              </Card>
              <Card title="Customer" testId="rule-customer-card">
                {held
                  ? (view.heldText ?? 'Orders are paused for thick fog.')
                  : `${`Arriving ${view.arrivalClock}`} · ${
                      selected.extraMinutes > 0
                        ? `+${fmtExtraMinutes(selected.extraMinutes)} min for the fog route`
                        : 'fastest route kept'
                    }`}
              </Card>
            </div>
            {held && (
              <p
                role="status"
                className="mt-2 rounded-xl border border-ember/40 bg-ember/10 px-3 py-2 text-[13px] leading-snug text-frost"
              >
                {view.heldText}
              </p>
            )}
            {view.chosenByHand && (
              <p
                role="status"
                data-testid="rule-manual-note"
                className={`mt-2 rounded-xl border px-3 py-2 text-[13px] leading-snug text-frost ${
                  view.breaksRule ? 'border-gap/50 bg-gap/10' : 'border-sky/35 bg-sky/10'
                }`}
              >
                {view.breaksRule ? (
                  <>
                    Chosen by hand. This route adds +{fmtExtraMinutes(selected.extraMinutes)} min, more than the{' '}
                    {extraMinutes} min the company rule allows.
                  </>
                ) : (
                  <>Chosen by hand. This route is within the {extraMinutes} min rule.</>
                )}
                {rec && view.differsFromRecommended && (
                  <>
                    {' '}
                    The rule recommends {rec.minutes} min, longest gap {formatGap(rec.longest_gap_m)}.
                  </>
                )}
              </p>
            )}
            {loading && (
              <p role="status" className="mt-2 text-[12px] text-mist/70">
                Updating…
              </p>
            )}
          </>
        ) : (
          <p className="text-[14px] text-mist/75">Waiting for the router…</p>
        )}
      </section>

      <details className="rounded-xl border border-white/8 bg-white/[0.02] px-3.5 py-3">
        <summary className="cursor-pointer text-[14px] font-medium text-frost focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky">
          See the API call
        </summary>
        <div className="mt-2.5 flex flex-col gap-2">
          <div className="mono-label text-[12px] text-mist/70">POST /plan</div>
          <pre className="overflow-x-auto rounded-lg border border-white/8 bg-night/70 p-2.5 text-[12px] leading-relaxed text-mist">
            {JSON.stringify(requestBody, null, 2)}
          </pre>
          <div className="mono-label text-[12px] text-mist/70">Response · recommended</div>
          {responsePreview ? (
            <pre className="overflow-x-auto rounded-lg border border-white/8 bg-night/70 p-2.5 text-[12px] leading-relaxed text-mist">
              {JSON.stringify(responsePreview, null, 2)}
            </pre>
          ) : (
            <p className="text-[12px] text-mist/70">The answer appears here when the router replies.</p>
          )}
        </div>
      </details>
    </div>
  );
}
