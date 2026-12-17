import type { ReactNode } from 'react';
import type { RiderSnapshot, RoutePlan } from '../../data/dhundh';
import { formatClock, formatGap, formatMinutes } from '../../data/dhundh';
import { DisplayText, type DisplayStore, type PlannerDisplay } from './display';

const fmtCustomerArrival = (d: PlannerDisplay) => formatClock(d.arrivalMin);
const fmtCustomerExtra = (d: PlannerDisplay) => {
  const extra = Math.max(0, Math.round(d.extraMin));
  return extra === 0 ? 'No extra time' : `${extra} extra ${extra === 1 ? 'minute' : 'minutes'}`;
};
const fmtCustomerGap = (d: PlannerDisplay) => formatGap(d.dhundhGap);

export function PhoneFrame({
  children,
  className = '',
  label,
  widthClass = 'max-w-[272px]',
}: {
  children: ReactNode;
  className?: string;
  label?: string;
  /** Max width class — the story's "Two screens" uses larger phones. */
  widthClass?: string;
}) {
  return (
    <div className={`phone mx-auto w-full ${widthClass} ${className}`} role="img" aria-label={label}>
      <div className="phone-screen aspect-[9/18.5]">
        <div className="phone-notch" aria-hidden="true" />
        {children}
      </div>
    </div>
  );
}

function StatusBar({ time = '5:51' }: { time?: string }) {
  return (
    <div className="flex items-center justify-between px-5 pt-3.5 text-[10px] text-mist/75">
      <span className="mono-num">{time}</span>
      <span className="flex items-center gap-1" aria-hidden="true">
        <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
        <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
        <span className="h-1.5 w-1.5 rounded-full bg-mist/80" />
      </span>
    </div>
  );
}

export function RiderPhone({ rider }: { rider: RiderSnapshot }) {
  const dist = Math.round(rider.distanceToNextStopM / 10) * 10;
  const pct = Math.round(rider.progress * 100);
  return (
    <PhoneFrame label="Rider view phone mock-up, example values">
      <div className="flex h-full flex-col bg-night text-frost">
        <StatusBar />
        <div className="flex flex-1 flex-col px-5 pb-6 pt-8">
          <div className="flex items-center justify-between">
            <span className="mono-label whitespace-nowrap text-[9.5px] text-mist/70">Rider view</span>
            <span className="mono-label whitespace-nowrap rounded-full border border-white/15 px-2 py-0.5 text-[9px] text-mist/75">
              Example
            </span>
          </div>

          <div className="mt-auto">
            <div className="mono-label text-[10px] text-mist/75">Next mapped stop</div>
            <div className="mono-num mt-2 text-[4.4rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">
              {dist}
              <span className="ml-1 text-[1.5rem] font-normal text-mist/70">m</span>
            </div>
            <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
              <span className="h-2.5 w-2.5 flex-none rounded-full bg-ember shadow-[0_0_12px_rgba(255,181,71,0.8)]" aria-hidden="true" />
              <span className="text-[0.9rem] leading-tight text-frost">
                {rider.nextStop ? rider.nextStop.name : 'No mapped stop ahead'}
              </span>
            </div>
          </div>

          <div className="mt-6">
            <div className="relative h-[3px] w-full rounded-full bg-white/12" aria-hidden="true">
              <div className="absolute inset-y-0 left-0 rounded-full bg-sky" style={{ width: `${pct}%` }} />
              <div
                className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-night bg-ice"
                style={{ left: `calc(${pct}% - 6px)` }}
              />
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="mono-label text-[9.5px] text-mist/70">Arriving {formatClock(rider.arrivalMin)}</span>
              <span className="mono-num text-[11px] text-sky">{formatMinutes(rider.remainingMin)} left</span>
            </div>
          </div>

          <p className="mt-4 text-[0.68rem] leading-relaxed text-mist/70">
            Sample rider position, {pct}% along Dhundh&rsquo;s route. Example values from sample data.
          </p>
        </div>
      </div>
    </PhoneFrame>
  );
}

export function CustomerPhone({ plan, display }: { plan: RoutePlan; display: DisplayStore }) {
  return (
    <PhoneFrame label="Customer view phone mock-up, example values">
      <div className="flex h-full flex-col bg-night text-frost">
        <StatusBar />
        <div className="flex flex-1 flex-col px-5 pb-6 pt-8">
          <div className="flex items-center justify-between">
            <span className="mono-label whitespace-nowrap text-[9.5px] text-mist/70">Customer view</span>
            <span className="mono-label rounded-full border border-white/15 px-2 py-0.5 text-[9px] text-mist/75">
              Example
            </span>
          </div>

          <div className="mt-auto">
            <div className="mono-label text-[10px] text-mist/75">Arriving</div>
            <div className="mono-num mt-2 text-[4.4rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">
              <DisplayText store={display} format={fmtCustomerArrival} />
            </div>
            <p className="mt-4 text-[1.02rem] leading-snug text-frost">
              Foggy morning.{' '}
              <span className="text-sky">
                <DisplayText store={display} format={fmtCustomerExtra} />
              </span>{' '}
              for a route with more places to stop.
            </p>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div>
              <div className="mono-label text-[9px] text-mist/70">Longest gap</div>
              <div className="mono-num mt-1 text-[0.95rem] text-gap">
                <DisplayText store={display} format={fmtCustomerGap} />
              </div>
            </div>
            <div>
              <div className="mono-label text-[9px] text-mist/70">Distance</div>
              <div className="mono-num mt-1 text-[0.95rem] text-frost">{plan.dhundh.distanceKm.toFixed(1)} km</div>
            </div>
          </div>

          <p className="mt-4 text-[0.68rem] leading-relaxed text-mist/70">
            Example values from sample data. A mapped stop is a hospital, or a fuel station or pharmacy mapped open
            24/7.
          </p>
        </div>
      </div>
    </PhoneFrame>
  );
}
