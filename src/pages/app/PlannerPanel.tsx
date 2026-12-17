import type { GapOption, Place, RoutePlan } from '../../data/dhundh';
import { formatClock, formatGap, formatLimit, formatMinutes } from '../../data/dhundh';
import { DisplayText, type DisplayStore, type PlannerDisplay } from './display';

export type { PlannerDisplay };

const fmtFastestGap = (d: PlannerDisplay) => formatGap(d.fastestGap);
const fmtDhundhGap = (d: PlannerDisplay) => formatGap(d.dhundhGap);
const fmtExtra = (d: PlannerDisplay) => `+${formatMinutes(d.extraMin)}`;
const fmtArrival = (d: PlannerDisplay) => formatClock(d.arrivalMin);
const fmtFastestArrival = (d: PlannerDisplay) => `fastest ${formatClock(d.fastestArrivalMin)}`;

interface PlannerPanelProps {
  places: { pickup: Place; drop: Place };
  gapLimit: number;
  gapOptions: GapOption[];
  onGapLimit: (limit: number) => void;
  fogOn: boolean;
  onFogOn: (on: boolean) => void;
  plan: RoutePlan;
  display: DisplayStore;
}

function PlaceField({ label, name, coord, tone }: { label: string; name: string; coord: [number, number]; tone: 'pickup' | 'drop' }) {
  return (
    <label className="group flex items-center gap-3">
      <span
        aria-hidden="true"
        className={`relative flex h-5 w-5 flex-none items-center justify-center rounded-full border ${
          tone === 'pickup' ? 'border-sky/70' : 'border-ice/50'
        }`}
      >
        <span className={`block h-1.5 w-1.5 rounded-full ${tone === 'pickup' ? 'bg-sky' : 'bg-ice'}`} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="mono-label block text-[10px] text-mist/75">{label}</span>
        <input
          type="text"
          readOnly
          aria-readonly="true"
          value={name}
          title="Sample corridor — pickup and drop are fixed in the sample data"
          className="mt-0.5 w-full cursor-default truncate rounded-md border border-transparent bg-transparent p-0 text-[0.95rem] font-medium text-frost outline-none transition-colors duration-200 selection:bg-sky/30"
        />
        <span className="mono-num block text-[10px] text-mist/70">
          {coord[1].toFixed(4)}° N, {coord[0].toFixed(4)}° E
        </span>
      </span>
    </label>
  );
}

export default function PlannerPanel({
  places,
  gapLimit,
  gapOptions,
  onGapLimit,
  fogOn,
  onFogOn,
  plan,
  display,
}: PlannerPanelProps) {
  const index = Math.max(0, gapOptions.findIndex((o) => o.limitM === gapLimit));
  const fill = gapOptions.length > 1 ? (index / (gapOptions.length - 1)) * 100 : 0;

  return (
    <div className="flex flex-col gap-5">
      {/* trip */}
      <section aria-label="Trip">
        <div className="mb-3 flex items-center justify-between">
          <span className="mono-label text-[10px] text-mist/70">SAMPLE TRIP · {plan.area.toUpperCase()}</span>
          <span className="mono-label text-[10px] text-mist/70">{plan.departureLabel}</span>
        </div>
        <div className="relative flex flex-col gap-3 rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
          <PlaceField label="Pickup" name={places.pickup.name} coord={places.pickup.coord} tone="pickup" />
          <div className="ml-2.5 h-3 w-px bg-white/15" aria-hidden="true" />
          <PlaceField label="Drop" name={places.drop.name} coord={places.drop.coord} tone="drop" />
        </div>
      </section>

      {/* foggy morning switch */}
      <section className="flex items-center justify-between gap-4 rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-3">
        <div>
          <div className="text-[0.9rem] font-medium text-frost">Foggy morning</div>
          <div className="text-[0.78rem] text-mist/75">5:51 AM · low visibility · sample</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={fogOn}
          aria-label="Foggy morning"
          className="switch"
          onClick={() => onFogOn(!fogOn)}
        >
          <span className="switch-thumb" />
        </button>
      </section>

      {/* gap slider */}
      <section aria-label="Gap limit">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="mono-label text-[10px] text-mist/70">Minutes for metres</span>
          <span className="mono-num text-[11px] text-sky">
            <DisplayText store={display} format={fmtExtra} />
          </span>
        </div>
        <p className="text-[1.05rem] leading-snug text-frost">
          Never more than{' '}
          <span className="mono-num font-medium text-sky">{formatLimit(gapLimit)}</span> without a place to stop
        </p>
        <input
          type="range"
          min={0}
          max={gapOptions.length - 1}
          step={1}
          value={index}
          aria-label="Longest distance without a mapped place to stop"
          aria-valuetext={`${formatLimit(gapLimit)} without a place to stop`}
          onChange={(e) => {
            const opt = gapOptions[Number(e.target.value)];
            if (opt) onGapLimit(opt.limitM);
          }}
          className="gap-slider mt-2"
          style={{ ['--fill' as string]: `${fill}%` }}
        />
        <div className="mt-0.5 flex justify-between">
          {gapOptions.map((o) => (
            <button
              key={o.limitM}
              type="button"
              onClick={() => onGapLimit(o.limitM)}
              className={`mono-num rounded px-1 py-1 text-[11px] transition-colors duration-200 ${
                o.limitM === gapLimit ? 'text-sky' : 'text-mist/70 hover:text-mist'
              }`}
            >
              {formatLimit(o.limitM)}
            </button>
          ))}
        </div>
      </section>

      {/* result card */}
      <section aria-label="Result" className="holo relative rounded-xl p-4">
        <div className="flex items-center justify-between">
          <span className="mono-label text-[10px] text-mist/70">Longest gap</span>
          <span className="h-[3px] w-7 rounded-full bg-gap" aria-hidden="true" />
        </div>
        <div className="mt-2 grid grid-cols-2 gap-3">
          <div>
            <div className="mono-label text-[9.5px] text-mist/70">Fastest</div>
            <div className="mono-num mt-0.5 text-[1.7rem] font-medium leading-none text-gap">
              <DisplayText store={display} format={fmtFastestGap} />
            </div>
            <div className="mono-num mt-1.5 text-[10px] text-mist/70">
              {plan.fastest.distanceKm.toFixed(1)} km · {formatMinutes(plan.fastest.durationMin)}
            </div>
          </div>
          <div className="border-l border-white/10 pl-3">
            <div className="mono-label text-[9.5px] text-mist/70">Dhundh</div>
            <div className="mono-num mt-0.5 text-[1.7rem] font-medium leading-none text-gap">
              <DisplayText store={display} format={fmtDhundhGap} />
            </div>
            <div className="mono-num mt-1.5 text-[10px] text-mist/70">
              {plan.dhundh.distanceKm.toFixed(1)} km · {formatMinutes(plan.dhundh.durationMin)}
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-3.5">
          <div>
            <div className="mono-label text-[9.5px] text-mist/70">Extra time</div>
            <div className="mono-num mt-0.5 text-[1.25rem] font-medium leading-none text-frost">
              <DisplayText store={display} format={fmtExtra} />
            </div>
          </div>
          <div className="border-l border-white/10 pl-3">
            <div className="mono-label text-[9.5px] text-mist/70">Arrival</div>
            <div className="mono-num mt-0.5 flex items-baseline gap-2 text-[1.25rem] font-medium leading-none text-sky">
              <DisplayText store={display} format={fmtArrival} />
              <span className="mono-num text-[10px] font-normal text-mist/70">
                <DisplayText store={display} format={fmtFastestArrival} />
              </span>
            </div>
          </div>
        </div>
      </section>

      <p className="text-[0.72rem] leading-relaxed text-mist/70">
        {plan.sampleNote} Longest gap is measured along the route to the nearest mapped stop (hospital, or fuel
        station or pharmacy mapped open 24/7) within {120} m.
      </p>
    </div>
  );
}
