import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { AppPlan, GapSelection } from '../../data/api';
import { selectRoute } from '../../data/api';
import { formatGap, formatMinutes } from '../../data/dhundh';
import { formatClock12, type TripTimeMode } from '../../lib/clock';
import { placeLabel } from '../../lib/placeName';
import type { RideSnapshot, RideStore } from '../../lib/rideStore';
import { computeTripView, tripDataAttrs } from '../../lib/tripView';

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
  dataAttrs,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
  /** Max width class — the story's "Two screens" uses larger phones. */
  widthClass?: string;
  dataAttrs?: Record<string, string>;
}) {
  return (
    <div className={`phone mx-auto w-full ${widthClass} ${className}`} role="img" aria-label={label} {...dataAttrs}>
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

/**
 * Rider view. Before a ride starts it shows "Ready to leave" with the route
 * summary and does not move. During a ride it reads the same ride store as
 * the map and the HUD, so the position and numbers are the map's numbers.
 */
export function RiderPhone({
  plan,
  gapSel,
  departureMin,
  timeMode,
  ride,
  pickupName,
  dropName,
  deliveryExtra,
  chosenByHand,
}: {
  plan: AppPlan;
  gapSel: GapSelection;
  departureMin: number;
  timeMode: TripTimeMode;
  ride?: RideLink;
  pickupName?: string | null;
  dropName?: string | null;
  /** The real company rule from For apps; required so no view falls back to 0. */
  deliveryExtra: number;
  /** The real hand-picked route flag; required so no view falls back to false. */
  chosenByHand: boolean;
}) {
  const sel = useMemo(() => selectRoute(plan, gapSel), [plan, gapSel]);
  const route = sel.route;
  const active = Boolean(ride?.active);
  const isLive = active && ride?.kind === 'live';
  const view = useMemo(
    () =>
      computeTripView({
        plan,
        gapSel,
        departureMin,
        deliveryExtra,
        rideActive: active,
        chosenByHand,
        pickupName: pickupName ?? null,
        dropName: dropName ?? null,
        timeMode,
      }),
    [plan, gapSel, departureMin, active, pickupName, dropName, deliveryExtra, chosenByHand, timeMode],
  );

  const distRef = useRef<HTMLSpanElement | null>(null);
  const stopRef = useRef<HTMLSpanElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const remainingRef = useRef<HTMLSpanElement | null>(null);
  const gapRef = useRef<HTMLSpanElement | null>(null);
  const pctRef = useRef<HTMLSpanElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!ride?.active) return;
    const apply = (s: RideSnapshot) => {
      if (rootRef.current) {
        const el = rootRef.current;
        el.setAttribute('data-arrival-live', s.arrivalClock);
        el.setAttribute('data-minutes-left', String(s.arrived ? 0 : Math.max(0, Math.round(s.remainingMin))));
        el.setAttribute('data-arrived', s.arrived ? 'true' : 'false');
        if (s.riderPos) {
          el.setAttribute('data-rider-lng', s.riderPos[0].toFixed(6));
          el.setAttribute('data-rider-lat', s.riderPos[1].toFixed(6));
        }
      }
      const dist = s.nextStopDistM ?? 0;
      if (distRef.current) distRef.current.textContent = String(dist);
      if (stopRef.current) {
        stopRef.current.textContent = s.arrived
          ? 'Arrived'
          : s.nextStopName !== null
            ? placeLabel(s.nextStopName, s.nextStopKind)
            : 'No mapped stop ahead';
      }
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
  }, [ride?.active, ride?.store]);

  const firstStop = useMemo(() => {
    const stops = [...route.stopsAlong].sort((a, b) => a.atM - b.atM);
    return stops[0] ?? null;
  }, [route]);
  const snap = ride?.store.current ?? null;
  const arrival = departureMin + route.minutes;

  return (
    <PhoneFrame
      label={
        isLive
          ? 'Rider view phone mock-up: live ride'
          : active
            ? 'Rider view phone mock-up: simulated ride'
            : 'Rider view phone mock-up: ready to leave'
      }
      dataAttrs={{ 'data-view': 'rider', 'data-ride-state': active ? 'active' : 'ready', ...tripDataAttrs(view) }}
    >
      <div ref={rootRef} className="flex h-full flex-col bg-night text-frost">
        <StatusBar time={formatClock12(departureMin)} />
        <div className="flex flex-1 flex-col px-5 pb-6 pt-8">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span className="mono-label whitespace-nowrap text-[11px] text-mist/70">Rider view</span>
            <span
              className={`mono-label whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] ${
                isLive
                  ? 'border-sky/50 bg-sky/10 text-sky'
                  : active
                    ? 'border-white/15 text-mist/75'
                    : 'border-ice/40 bg-ice/10 text-ice'
              }`}
            >
              {isLive ? 'Live ride' : active ? 'Simulated ride' : 'Ready to leave'}
            </span>
          </div>

          {!active ? (
            <div className="mt-auto">
              <div className="mono-label text-[12px] text-mist/75">Route summary</div>
              <div className="mono-num mt-2 text-[3.2rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">
                {formatMinutes(route.minutes)}
              </div>
              <p className="mono-num mt-3 text-[13px] text-mist/80">
                {route.distanceKm.toFixed(1)} km · longest gap {formatGap(route.longestGapM)}
              </p>
              <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
                <span
                  className="h-2.5 w-2.5 flex-none rounded-full bg-ember shadow-[0_0_12px_rgba(255,181,71,0.8)]"
                  aria-hidden="true"
                />
                <span className="text-[15px] leading-tight text-frost">
                  {firstStop
                    ? `Next: ${placeLabel(firstStop.name, firstStop.kind)} · ${Math.round(firstStop.atM / 10) * 10} m`
                    : 'No mapped stop on this route'}
                </span>
              </div>
              {view.held ? (
                <p role="status" className="mt-4 rounded-xl border border-ember/40 bg-ember/10 px-3 py-2 text-[13px] leading-snug text-frost">
                  {view.heldText}
                </p>
              ) : (
                <div className="mt-6">
                  <div className="flex items-baseline justify-between">
                    <span className="mono-label text-[11px] text-mist/70">Arriving {formatClock12(arrival)}</span>
                    <span className="mono-num text-[13px] text-sky">{formatMinutes(route.minutes)}</span>
                  </div>
                  <div className="mono-num mt-1 text-[11px] text-mist/65" data-testid="rider-departure">
                    {view.departureLabel}
                  </div>
                </div>
              )}
              <p className="mt-4 text-[12px] leading-relaxed text-mist/70">
                Ready to leave. {route.distanceKm.toFixed(1)} km, {formatMinutes(route.minutes)}, longest gap{' '}
                {formatGap(route.longestGapM)}. Stops: {plan.definitionLabel}.
              </p>
            </div>
          ) : (
            <>
              <div className="mt-auto">
                <div className="mono-label text-[12px] text-mist/75">Next mapped stop</div>
                <div className="mono-num mt-2 text-[4.2rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">
                  <span ref={distRef}>{snap?.nextStopDistM ?? 0}</span>
                  <span className="ml-1 text-[1.5rem] font-normal text-mist/70">m</span>
                </div>
                <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
                  <span
                    className="h-2.5 w-2.5 flex-none rounded-full bg-ember shadow-[0_0_12px_rgba(255,181,71,0.8)]"
                    aria-hidden="true"
                  />
                  <span ref={stopRef} className="text-[15px] leading-tight text-frost">
                    {snap?.arrived
                      ? 'Arrived'
                      : snap?.nextStopName !== null && snap?.nextStopName !== undefined
                        ? placeLabel(snap.nextStopName, snap.nextStopKind)
                        : 'No mapped stop ahead'}
                  </span>
                </div>
                <p className="mono-num mt-3 text-[12px] text-mist/70">
                  <span ref={gapRef}>…</span>
                </p>
              </div>

              <div className="mt-6">
                <div className="relative h-[4px] w-full rounded-full bg-white/12" aria-hidden="true">
                  <div
                    ref={barRef}
                    className="absolute inset-y-0 left-0 rounded-full bg-sky"
                    style={{ width: `${(snap?.progress ?? 0) * 100}%` }}
                  />
                  <div
                    ref={knobRef}
                    className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-night bg-ice"
                    style={{ left: `calc(${(snap?.progress ?? 0) * 100}% - 6px)` }}
                  />
                </div>
                <div className="mt-3 flex items-baseline justify-between">
                  <span className="mono-label text-[11px] text-mist/70">
                    Arriving {snap?.arrivalClock || formatClock12(arrival)}
                  </span>
                  <span ref={remainingRef} className="mono-num text-[13px] text-sky">
                    {formatMinutes(snap?.remainingMin ?? route.minutes)} left
                  </span>
                </div>
              </div>

              <p className="mt-4 text-[12px] leading-relaxed text-mist/70">
                {isLive ? 'Live ride' : 'Simulated ride'}, <span ref={pctRef}>{Math.round((snap?.progress ?? 0) * 100)}</span>
                % along the selected route ({formatGap(route.longestGapM)} longest gap). Stops: {plan.definitionLabel}.
              </p>
            </>
          )}
        </div>
      </div>
    </PhoneFrame>
  );
}

export function CustomerPhone({
  plan,
  gapSel,
  departureMin,
  timeMode,
  onDeparture,
  ride,
  dropName,
  pickupName,
  deliveryExtra,
  chosenByHand,
}: {
  plan: AppPlan;
  gapSel: GapSelection;
  departureMin: number;
  timeMode: TripTimeMode;
  onDeparture: (min: number) => void;
  ride?: RideLink;
  dropName?: string | null;
  pickupName?: string | null;
  /** The real company rule from For apps; required so no view falls back to 0. */
  deliveryExtra: number;
  /** The real hand-picked route flag; required so no view falls back to false. */
  chosenByHand: boolean;
}) {
  const delivered = Boolean(ride?.delivered && !ride?.active);
  const liveKind = ride?.kind === 'live';
  const active = Boolean(ride?.active);
  const sel = useMemo(() => selectRoute(plan, gapSel), [plan, gapSel]);
  const route = sel.route;
  const arrival = departureMin + route.minutes;
  const diff = route.minutes - plan.fastest.minutes;
  const diffMin = Math.round(diff);
  const diffLabel = diffMin > 0 ? `+${formatMinutes(diffMin)}` : 'Same as fastest';
  const hh = String(Math.floor(departureMin / 60) % 24).padStart(2, '0');
  const mm = String(departureMin % 60).padStart(2, '0');
  const view = useMemo(
    () =>
      computeTripView({
        plan,
        gapSel,
        departureMin,
        deliveryExtra,
        rideActive: active,
        chosenByHand,
        pickupName: pickupName ?? null,
        dropName: dropName ?? null,
        timeMode,
      }),
    [plan, gapSel, departureMin, active, dropName, pickupName, deliveryExtra, chosenByHand, timeMode],
  );
  const held = view.held;

  const awayRef = useRef<HTMLSpanElement | null>(null);
  const arrivalLiveRef = useRef<HTMLSpanElement | null>(null);
  const statusTextRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const isLiveTime = timeMode === 'live';
  useEffect(() => {
    if (!ride?.active) return;
    const apply = (s: RideSnapshot) => {
      const away = s.arrived ? 0 : Math.max(0, Math.round(s.remainingMin));
      if (statusTextRef.current) {
        statusTextRef.current.textContent = s.arrived ? 'Arrived' : 'On the way';
      }
      if (awayRef.current) {
        awayRef.current.textContent = s.arrived ? 'Rider has arrived' : `Rider is ${away} min away`;
      }
      if (arrivalLiveRef.current) arrivalLiveRef.current.textContent = `Arriving ${s.arrivalClock}`;
      const status = s.arrived ? 'arrived' : 'on-the-way';
      rootRef.current?.setAttribute('data-ride-status', status);
      rootRef.current?.setAttribute('data-arrival-live', s.arrivalClock);
      rootRef.current?.setAttribute('data-minutes-left', String(away));
      if (s.riderPos) {
        rootRef.current?.setAttribute('data-rider-lng', s.riderPos[0].toFixed(6));
        rootRef.current?.setAttribute('data-rider-lat', s.riderPos[1].toFixed(6));
      }
    };
    apply(ride.store.current);
    return ride.store.subscribe(apply);
  }, [ride?.active, ride?.store]);

  const snap = ride?.store.current ?? null;
  const liveStatus = active ? (snap?.arrived ? 'arrived' : 'on-the-way') : delivered ? 'arrived' : 'not-left';

  return (
    <PhoneFrame
      label="Customer view phone mock-up"
      dataAttrs={{ 'data-view': 'customer', ...tripDataAttrs(view) }}
    >
      <div ref={rootRef} className="flex h-full flex-col bg-night text-frost" data-ride-status={liveStatus}>
        <StatusBar time={formatClock12(departureMin)} />
        <div className="flex flex-1 flex-col px-5 pb-6 pt-8">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <span className="mono-label whitespace-nowrap text-[11px] text-mist/70">Customer view</span>
            <span
              className={`mono-label whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] ${
                held ? 'border-ember/50 bg-ember/10 text-ember' : 'border-white/15 text-mist/75'
              }`}
            >
              {delivered
                ? isLiveTime
                  ? 'Arrived'
                  : 'Delivered'
                : active
                  ? liveKind
                    ? 'Live ride running'
                    : 'Simulated ride running'
                  : held
                    ? 'Orders paused'
                    : isLiveTime
                      ? 'Live plan'
                      : 'Demo plan'}
            </span>
          </div>

          {timeMode === 'demo' && (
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
          )}

          {isLiveTime ? (
            active ? (
              <div className="mt-auto">
                <div className="mono-label text-[12px] text-mist/75">Status</div>
                <div
                  ref={statusTextRef}
                  data-testid="customer-status"
                  className="mono-num mt-2 text-[2.6rem] font-medium leading-none tracking-[-0.03em] text-frost"
                >
                  {snap?.arrived ? 'Arrived' : 'On the way'}
                </div>
                <div className="mono-num mt-3 text-[1.35rem] leading-tight text-sky">
                  <span ref={arrivalLiveRef}>Arriving {snap?.arrivalClock || formatClock12(arrival)}</span>
                </div>
                <p className="mono-num mt-1.5 text-[13px] text-mist/80">
                  <span ref={awayRef}>
                    {snap?.arrived
                      ? 'Rider has arrived'
                      : `Rider is ${Math.max(0, Math.round(snap?.remainingMin ?? route.minutes))} min away`}
                  </span>
                </p>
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
            ) : held ? (
              <div className="mt-auto">
                <div className="mono-label text-[12px] text-mist/75">Status</div>
                <div className="mono-num mt-2 text-[2.1rem] font-medium leading-tight tracking-[-0.02em] text-ember">
                  Orders paused
                </div>
                <p role="status" className="mt-3 text-[15px] leading-snug text-frost">
                  {view.heldText}
                </p>
              </div>
            ) : delivered ? (
              <div className="mt-auto">
                <div className="mono-label text-[12px] text-mist/75">Status</div>
                <div
                  data-testid="customer-status"
                  className="mono-num mt-2 text-[2.6rem] font-medium leading-none tracking-[-0.03em] text-frost"
                >
                  Arrived
                </div>
                <p className="mt-3 text-[15px] leading-snug text-frost">
                  Arrived at {dropName ?? 'the drop'}. This ride has ended.
                </p>
              </div>
            ) : (
              <div className="mt-auto">
                <div className="mono-label text-[12px] text-mist/75">Status</div>
                <div
                  data-testid="customer-status"
                  className="mono-num mt-2 text-[2.1rem] font-medium leading-tight tracking-[-0.02em] text-frost"
                >
                  Rider hasn&rsquo;t left yet
                </div>
                <div className="mono-num mt-3 text-[1.35rem] leading-tight text-sky">
                  Arriving {formatClock12(arrival)}
                </div>
                <p className="mt-1.5 text-[13px] leading-snug text-mist/80">if the rider leaves now</p>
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
            )
          ) : delivered ? (
            <div className="mt-auto">
              <div className="mono-label text-[12px] text-mist/75">Status</div>
              <div className="mono-num mt-2 text-[2.6rem] font-medium leading-none tracking-[-0.03em] text-frost">
                Delivered
              </div>
              <p className="mt-3 text-[15px] leading-snug text-frost">
                Arrived at {dropName ?? 'the drop'}. This ride has ended.
              </p>
            </div>
          ) : active ? (
            <div className="mt-auto">
              <div className="mono-label text-[12px] text-mist/75">Rider on the way</div>
              <div className="mono-num mt-2 text-[1.75rem] font-medium leading-tight tracking-[-0.02em] text-frost">
                <span ref={awayRef}>
                  {snap?.arrived ? 'Rider has arrived' : `Rider is ${Math.max(0, Math.round(snap?.remainingMin ?? route.minutes))} min away`}
                </span>
              </div>
              <div className="mono-num mt-2 text-[1.35rem] leading-tight text-sky">
                <span ref={arrivalLiveRef}>Arriving {snap?.arrivalClock || formatClock12(arrival)}</span>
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
          ) : held ? (
            <div className="mt-auto">
              <div className="mono-label text-[12px] text-mist/75">Status</div>
              <div className="mono-num mt-2 text-[2.1rem] font-medium leading-tight tracking-[-0.02em] text-ember">
                Orders paused
              </div>
              <p role="status" className="mt-3 text-[15px] leading-snug text-frost">
                {view.heldText}
              </p>
            </div>
          ) : (
            <div className="mt-auto">
              <div className="mono-label text-[12px] text-mist/75">Arriving</div>
              <div className="mono-num mt-2 whitespace-nowrap text-[3.05rem] font-medium leading-[0.95] tracking-[-0.04em] text-frost">
                {formatClock12(arrival)}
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
              <div className="mono-num mt-2 text-[11px] text-mist/65" data-testid="customer-departure">
                {view.departureLabel}
              </div>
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
            {held
              ? 'New orders are paused until visibility improves. No arrival time is shown while held.'
              : isLiveTime
                ? `Arrival = now + route time, India time. Stops: ${plan.definitionLabel}.`
                : `Arrival = departure + route time. Stops: ${plan.definitionLabel}.`}
          </p>
        </div>
      </div>
    </PhoneFrame>
  );
}
