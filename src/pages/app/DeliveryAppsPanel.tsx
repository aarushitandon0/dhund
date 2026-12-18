import type { ReactNode } from 'react';
import type { ApiError, AppPlan, CityInfo, LatLon } from '../../data/api';
import { roundCoord } from '../../data/api';
import { formatClock, formatGap } from '../../data/dhundh';
import fleetRaw from '../../data/fleet_policy.json';
import type { FieldValue } from './PlaceField';

const STEPS = [0, 2, 4, 6, 8, 10] as const;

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

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3">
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
  extraMinutes,
  onExtraMinutes,
}: {
  city: CityInfo;
  pickup: FieldValue | null;
  drop: FieldValue | null;
  departureMin: number;
  plan: AppPlan | null;
  loading: boolean;
  error: ApiError | null;
  extraMinutes: number;
  onExtraMinutes: (n: number) => void;
}) {
  const cityData = fleet.cities[city.id] ?? null;
  const limitData = cityData ? (cityData.limits[String(extraMinutes)] ?? null) : null;
  const rec = plan?.recommended ?? null;
  const stepIndex = Math.max(0, STEPS.indexOf(extraMinutes as (typeof STEPS)[number]));

  const requestBody = {
    city: city.id,
    pickup: pickup
      ? { lat: roundCoord(pickup.coord[1], 5), lon: roundCoord(pickup.coord[0], 5) }
      : null,
    drop: drop ? { lat: roundCoord(drop.coord[1], 5), lon: roundCoord(drop.coord[0], 5) } : null,
    definition: plan?.definition ?? 'B',
    max_extra_minutes: extraMinutes,
  } as { city: string; pickup: LatLon | null; drop: LatLon | null; definition: string; max_extra_minutes: number };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-[20px] font-medium leading-snug text-frost">
          One rule for the app. One route for the rider.
        </h2>
        <p className="mt-1.5 text-[14px] leading-relaxed text-mist/75">
          The delivery app sends one limit. Dhundh answers with one route, before the rider leaves.
        </p>
      </div>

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
        ) : (
          <p className="text-[14px] text-mist/75">No simulated-trip numbers for this city yet.</p>
        )}
        <p className="mt-3 text-[12px] leading-relaxed text-mist/70">
          100 simulated trips per city, not real orders. Measured without parking areas.
        </p>
      </section>

      <section aria-label="Current trip under the rule">
        <h3 className="mb-2 text-[15px] font-medium text-frost">This trip under the same rule</h3>
        {error ? (
          <div role="alert" className="rounded-xl border border-gap/45 bg-gap/10 p-3.5">
            <p className="text-[14px] text-frost">{error.message}</p>
          </div>
        ) : !pickup || !drop ? (
          <p className="text-[14px] text-mist/75">Pick a pickup and a drop to apply the rule.</p>
        ) : loading && !rec ? (
          <p role="status" className="text-[14px] text-mist/80">
            Applying the rule…
          </p>
        ) : rec ? (
          <>
            <div className="flex flex-col gap-2">
              <Card title="App">
                Sends pickup ({pickup.name}), drop ({drop.name}) and the limit ({extraMinutes} extra minutes allowed).
              </Card>
              <Card title="Rider">
                {rec.changed
                  ? `Gets one route before leaving: ${rec.minutes} min, longest gap ${formatGap(rec.longest_gap_m)}, ${rec.spots} separate ${rec.spots === 1 ? 'spot' : 'spots'}.`
                  : `Fastest route kept: ${rec.minutes} min, longest gap ${formatGap(rec.longest_gap_m)}, ${rec.spots} separate ${rec.spots === 1 ? 'spot' : 'spots'}.`}
              </Card>
              <Card title="Customer">
                {rec.changed
                  ? `Arriving ${formatClock(departureMin + rec.minutes)} · +${fmtExtraMinutes(rec.extra_minutes)} min for the fog route`
                  : `Arriving ${formatClock(departureMin + rec.minutes)} · fastest route kept`}
              </Card>
            </div>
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
          {rec ? (
            <pre className="overflow-x-auto rounded-lg border border-white/8 bg-night/70 p-2.5 text-[12px] leading-relaxed text-mist">
              {JSON.stringify({ recommended: rec }, null, 2)}
            </pre>
          ) : (
            <p className="text-[12px] text-mist/70">The answer appears here when the router replies.</p>
          )}
        </div>
      </details>
    </div>
  );
}
