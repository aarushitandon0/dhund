import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { AppPlan, GapSelection } from '../../data/api';
import { selectRoute } from '../../data/api';
import { formatClock, formatGap, formatMinutes } from '../../data/dhundh';
import { lineLength } from '../../lib/geo';
import type { RideSnapshot, RideStore } from '../../lib/rideStore';

export interface RideLink {
  active: boolean;
  store: RideStore;
  delivered?: boolean;
  kind?: 'sim' | 'live';
}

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
    <div className="flex items-center justify-between px-5 pt-3.5 text-[12px] text-mist/75">
      <span className="mono-num">{time}</span>
      <span className="flex items-center gap-1" aria-hidden="true">
        <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
        <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
        <span className="h-1.5 w-1.5 rounded-full bg-mist/80" />
      </span>
    </div>
  );
}

/** "6:00 AM" from minutes after midnight. */
function clock12(minutesAfterMidnight: number): string {
  const total = Math.round(minutesAfterMidnight);
  const h24 = Math.floor(total / 60) % 24;
  const m = total % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

/**
 * Rider view: a looping simulated position along the selected route. The
 * numbers are written straight to the DOM each tick (no React re-render per
 * frame) and come from stops_along, the gap segment and progress.
 */
export function RiderPhone({
  plan,
  gapSel,
  departureMin,
  ride,
}: {
  plan: AppPlan;
  gapSel: GapSelection;
  departureMin: number;
  ride?: RideLink;
}) {
  const sel = useMemo(() => selectRoute(plan, gapSel), [plan, gapSel]);
  const route = sel.route;

  const distRef = useRef<HTMLSpanElement | null>(null);
  const stopRef = useRef<HTMLSpanElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const remainingRef = useRef<HTMLSpanElement | null>(null);
  const gapRef = useRef<HTMLSpanElement | null>(null);
  const pctRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (ride?.active) {
      const apply = (s: RideSnapshot) => {
        const dist = s.nextStopDistM ?? 0;
        if (distRef.current) distRef.current.textContent = String(dist);
        if (stopRef.current) stopRef.current.textContent = s.arrived ? 'Arrived' : (s.nextStopName ?? 'No mapped stop ahead');
        const pct = s.progress * 100;
        if (barRef.current) barRef.current.style.width = `${pct}%`;
        if (knobRef.current) knobRef.current.style.left = `calc(${pct}% - 6px)`;
        if (remainingRef.current) remainingRef.current.textContent = `${formatMinutes(s.remainingMin)} left`;
        if (pctRef.current) pctRef.current.textContent = String(Math.round(pct));
        if (gapRef.current) {
          if (s.arrived) gapRef.current.textContent = `Arrived · longest gap ${formatGap(s.longestGapM)}`;
          else if (s.nextStopName !== null) gapRef.current.textContent = `Gap ahead: ${formatGap(s.gapAheadM)}`;
          else gapRef.current.textContent = `No mapped stop ahead · ${formatGap(s.remainingM)} left`;
        }
      };
      apply(ride.store.current);
      return ride.store.subscribe(apply);
    }
    const total = lineLength(route.geometry);
    if (total <= 0) return;
    const stops = [...route.stopsAlong].sort((a, b) => a.atM - b.atM);
    const loopMs = 90_000;
    let raf = 0;
    let last = -1e9;
    const t0 = performance.now();
    const tick = (now: number) => {
      if (now - last >= 80) {
        last = now;
        const progress = ((now - t0) % loopMs) / loopMs;
        const pos = progress * total;
        const next = stops.find((s) => s.atM > pos + 5) ?? null;
        const dist = next ? Math.max(0, Math.round((next.atM - pos) / 10) * 10) : 0;
        if (distRef.current) distRef.current.textContent = String(dist);
        if (stopRef.current) stopRef.current.textContent = next ? next.name : 'No mapped stop ahead';
        const pct = progress * 100;
        if (barRef.current) barRef.current.style.width = `${pct}%`;
        if (knobRef.current) knobRef.current.style.left = `calc(${pct}% - 6px)`;
        if (remainingRef.current) {
          remainingRef.current.textContent = `${formatMinutes(route.minutes * (1 - progress))} left`;
        }
        if (pctRef.current) pctRef.current.textContent = String(Math.round(pct));
        if (gapRef.current) {
          const gapLen = Math.max(0, route.gapEndM - route.gapStartM);
          if (pos >= route.gapEndM) {
            gapRef.current.textContent = 'Longest gap passed';
          } else if (pos >= route.gapStartM) {
            gapRef.current.textContent = `${Math.round(route.gapEndM - pos)} m left in the longest gap`;
          } else {
            gapRef.current.textContent = `Longest gap ahead: ${Math.round(gapLen)} m`;
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [route, ride?.active, ride?.store]);

  const arrival = departureMin + route.minutes;
  const isLive = Boolean(ride?.active && ride?.kind === 'live');

  return (
    <PhoneFrame label={isLive ? 'Rider view phone mock-up: live ride' : 'Rider view phone mock-up: simulated ride'}>
      <div className="flex h-full flex-col bg-night text-frost">
        <StatusBar time={clock12(departureMin)} />
        <div className="flex flex-1 flex-col px-5 pb-6 pt-8">
          <div className="flex items-center justify-between">
            <span className="mono-label whitespace-nowrap text-[11px] text-mist/70">Rider view</span>
            <span
              className={`mono-label whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] ${
                isLive ? 'border-sky/50 bg-sky/10 text-sky' : 'border-white/15 text-mist/75'
              }`}
            >
              {isLive ? 'Live ride' : 'Simulated ride'}
            </span>
          </div>

          <div className="mt-auto">
            <div className="mono-label text-[12px] text-mist/75">Next mapped stop</div>
            <div className="mono-num mt-2 text-[4.2rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">
              <span ref={distRef}>0</span>
              <span className="ml-1 text-[1.5rem] font-normal text-mist/70">m</span>
            </div>
            <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
              <span className="h-2.5 w-2.5 flex-none rounded-full bg-ember shadow-[0_0_12px_rgba(255,181,71,0.8)]" aria-hidden="true" />
              <span ref={stopRef} className="text-[15px] leading-tight text-frost">
                …
              </span>
            </div>
            <p className="mono-num mt-3 text-[12px] text-mist/70">
              <span ref={gapRef}>…</span>
            </p>
          </div>

          <div className="mt-6">
            <div className="relative h-[4px] w-full rounded-full bg-white/12" aria-hidden="true">
              <div ref={barRef} className="absolute inset-y-0 left-0 rounded-full bg-sky" style={{ width: '0%' }} />
              <div
                ref={knobRef}
                className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-night bg-ice"
                style={{ left: 'calc(0% - 6px)' }}
              />
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="mono-label text-[11px] text-mist/70">Arriving {formatClock(arrival)}</span>
              <span ref={remainingRef} className="mono-num text-[13px] text-sky">
                {formatMinutes(route.minutes)} left
              </span>
            </div>
          </div>

          <p className="mt-4 text-[12px] leading-relaxed text-mist/70">
            {isLive ? 'Live ride' : 'Simulated ride'}, <span ref={pctRef}>0</span>% along the selected route (
            {formatGap(route.longestGapM)} longest gap). Stops: {plan.definitionLabel}.
          </p>
        </div>
      </div>
    </PhoneFrame>
  );
}

export function CustomerPhone({
  plan,
  gapSel,
  departureMin,
  onDeparture,
  ride,
  dropName,
}: {
  plan: AppPlan;
  gapSel: GapSelection;
  departureMin: number;
  onDeparture: (min: number) => void;
  ride?: RideLink;
  dropName?: string | null;
}) {
  const delivered = Boolean(ride?.delivered && !ride?.active);
  const liveKind = ride?.kind === 'live';
  const sel = useMemo(() => selectRoute(plan, gapSel), [plan, gapSel]);
  const route = sel.route;
  const arrival = departureMin + route.minutes;
  const diff = route.minutes - plan.fastest.minutes;
  const diffMin = Math.round(diff);
  const diffLabel = diffMin > 0 ? `+${formatMinutes(diffMin)}` : 'Same as fastest';
  const hh = String(Math.floor(departureMin / 60) % 24).padStart(2, '0');
  const mm = String(departureMin % 60).padStart(2, '0');

  const awayRef = useRef<HTMLSpanElement | null>(null);
  const arrivalLiveRef = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!ride?.active) return;
    const apply = (s: RideSnapshot) => {
      const away = s.arrived ? 0 : Math.max(0, Math.round(s.remainingMin));
      if (awayRef.current) {
        awayRef.current.textContent = s.arrived ? 'Rider has arrived' : `Rider is ${away} min away`;
      }
      if (arrivalLiveRef.current) arrivalLiveRef.current.textContent = `Arriving ${s.arrivalClock}`;
    };
    apply(ride.store.current);
    return ride.store.subscribe(apply);
  }, [ride?.active, ride?.store]);

  return (
    <PhoneFrame label="Customer view phone mock-up">
      <div className="flex h-full flex-col bg-night text-frost">
        <StatusBar time={clock12(departureMin)} />
        <div className="flex flex-1 flex-col px-5 pb-6 pt-8">
          <div className="flex items-center justify-between">
            <span className="mono-label whitespace-nowrap text-[11px] text-mist/70">Customer view</span>
            <span className="mono-label whitespace-nowrap rounded-full border border-white/15 px-2 py-0.5 text-[11px] text-mist/75">
              {delivered
                ? 'Delivered'
                : ride?.active
                  ? liveKind
                    ? 'Live ride running'
                    : 'Simulated ride running'
                  : 'Live plan'}
            </span>
          </div>

          <label className="mt-4 flex items-center justify-between gap-2 text-[13px] text-mist/80">
            <span className="mono-label text-[12px]">Departure</span>
            <input
              type="time"
              aria-label="Departure time"
              value={`${hh}:${mm}`}
              onChange={(e) => {
                const v = e.target.value;
                if (!/^\d{2}:\d{2}$/.test(v)) return;
                const [h, m] = v.split(':').map(Number);
                onDeparture(((h % 24) * 60 + m) % 1440);
              }}
              className="rounded-md border border-white/15 bg-night/70 px-2 py-1 text-[14px] text-frost outline-none focus:border-sky/60"
              style={{ minHeight: 44 }}
            />
          </label>

          {delivered ? (
            <div className="mt-auto">
              <div className="mono-label text-[12px] text-mist/75">Status</div>
              <div className="mono-num mt-2 text-[2.6rem] font-medium leading-none tracking-[-0.03em] text-frost">
                Delivered
              </div>
              <p className="mt-3 text-[15px] leading-snug text-frost">
                Arrived at {dropName ?? 'the drop'}. This ride has ended.
              </p>
            </div>
          ) : ride?.active ? (
            <div className="mt-auto">
              <div className="mono-label text-[12px] text-mist/75">Rider on the way</div>
              <div className="mono-num mt-2 text-[1.75rem] font-medium leading-tight tracking-[-0.02em] text-frost">
                <span ref={awayRef}>Rider is 0 min away</span>
              </div>
              <div className="mono-num mt-2 text-[1.35rem] leading-tight text-sky">
                <span ref={arrivalLiveRef}>Arriving {formatClock(arrival)}</span>
              </div>
              <p className="mt-3 text-[15px] leading-snug text-frost">
                {diffMin > 0 ? (
                  <>
                    <span className="mono-num text-sky">{diffLabel}</span> for a route with more places to stop.
                  </>
                ) : (
                  <>Fastest route — the quickest way on the map.</>
                )}
              </p>
            </div>
          ) : (
            <div className="mt-auto">
              <div className="mono-label text-[12px] text-mist/75">Arriving</div>
              <div className="mono-num mt-2 text-[4.2rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">
                {formatClock(arrival)}
              </div>
              <p className="mt-4 text-[15px] leading-snug text-frost">
                {diffMin > 0 ? (
                  <>
                    <span className="mono-num text-sky">{diffLabel}</span> for a route with more places to stop.
                  </>
                ) : (
                  <>Fastest route — the quickest way on the map.</>
                )}
              </p>
            </div>
          )}

          <div className="mt-6 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div>
              <div className="mono-label text-[11px] text-mist/70">Longest gap</div>
              <div className="mono-num mt-1 text-[15px] text-sky">{formatGap(route.longestGapM)}</div>
            </div>
            <div>
              <div className="mono-label text-[11px] text-mist/70">Distance</div>
              <div className="mono-num mt-1 text-[15px] text-frost">{route.distanceKm.toFixed(1)} km</div>
            </div>
            <div className="col-span-2 border-t border-white/10 pt-2">
              <div className="mono-label text-[11px] text-mist/70">Against fastest</div>
              <div className="mono-num mt-1 text-[15px] text-sky">{diffLabel}</div>
            </div>
          </div>

          <p className="mt-4 text-[12px] leading-relaxed text-mist/70">
            Arrival = departure + route time. Stops: {plan.definitionLabel}.
          </p>
        </div>
      </div>
    </PhoneFrame>
  );
}
