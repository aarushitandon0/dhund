import { useEffect, useRef } from 'react';
import type { RideStore } from '../../lib/rideStore';
import { stopKindLabel } from '../../lib/ride';
import type { DirectionStep } from '../../lib/directions';
import DirectionsCard from './DirectionsCard';

function fmtDist(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 10) * 10} m`;
}

export interface LiveHudState {
  accuracyM: number;
  follow: boolean;
  offRoute: boolean;
  arrived: boolean;
  message: string | null;
  /** False when the Screen Wake Lock API is not available in this browser. */
  wakeLockSupported: boolean;
}

interface LiveHudProps {
  store: RideStore;
  live: LiveHudState;
  /** Direction steps for the chosen route (empty until the ride starts). */
  steps: DirectionStep[];
  onRecentre: () => void;
  onEnd: () => void;
  onReplan: () => void;
  onRetry: () => void;
}

/**
 * Follow-mode card over the map. The directions card sits at the top; the
 * remaining distance, arrival time and next place to stop stay below it,
 * smaller. Nothing here needs a tap while moving: the numbers update from the
 * ride store and the controls are Re-centre, Plan again from here (when
 * stopped off-route) and End ride.
 */
export default function LiveHud({ store, live, steps, onRecentre, onEnd, onReplan, onRetry }: LiveHudProps) {
  const nextRef = useRef<HTMLDivElement | null>(null);
  const nextKindRef = useRef<HTMLSpanElement | null>(null);
  const arriveRef = useRef<HTMLSpanElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const apply = (s: RideStore['current']) => {
      if (rootRef.current) {
        const el = rootRef.current;
        el.setAttribute('data-remaining-min', String(s.remainingMin));
        el.setAttribute('data-arrival', s.arrivalClock);
        el.setAttribute('data-progress', s.progress.toFixed(4));
        el.setAttribute('data-arrived', s.arrived ? 'true' : 'false');
        if (s.riderPos) {
          el.setAttribute('data-rider-lng', s.riderPos[0].toFixed(6));
          el.setAttribute('data-rider-lat', s.riderPos[1].toFixed(6));
        }
      }
      if (statusRef.current) {
        statusRef.current.textContent = s.arrived
          ? 'Arrived'
          : live.offRoute
            ? 'Off the planned route'
            : `Remaining ${fmtDist(s.remainingM)} · ${s.remainingMin} min`;
      }
      if (nextRef.current) {
        if (s.arrived) nextRef.current.textContent = 'Arrived';
        else if (s.nextStopName !== null) {
          nextRef.current.textContent = `${s.nextStopName} · ${s.nextStopDistM ?? 0} m ahead`;
        } else {
          nextRef.current.textContent = 'No mapped place ahead';
        }
      }
      if (nextKindRef.current) {
        nextKindRef.current.textContent = !s.arrived && s.nextStopKind ? stopKindLabel(s.nextStopKind) : '';
      }
      if (arriveRef.current) arriveRef.current.textContent = s.arrived ? '' : `Arriving ${s.arrivalClock}`;
      if (progressRef.current) progressRef.current.style.width = `${Math.max(0, Math.min(100, s.progress * 100))}%`;
    };
    apply(store.current);
    return store.subscribe(apply);
  }, [store, live.offRoute]);

  const directionsHidden = live.offRoute && !live.arrived;

  return (
    <div ref={rootRef} data-testid="live-hud" className="holo relative rounded-xl px-3 py-3 md:px-4">
      <div className="flex items-center justify-between gap-2">
        <span className="mono-label rounded-full border border-sky/50 bg-sky/10 px-2 py-0.5 text-[10px] text-sky">
          Live ride
        </span>
        <span className="mono-label text-[10px] text-mist/65">
          {live.follow ? 'Following your location' : 'Map moved · following paused'}
        </span>
      </div>

      {steps.length > 0 && <DirectionsCard store={store} steps={steps} hidden={directionsHidden} />}

      <div className="mt-2 flex items-baseline justify-between gap-2">
        <span
          ref={statusRef}
          className="mono-num whitespace-nowrap text-[14px] font-medium leading-tight text-frost md:text-[15px]"
        >
          Remaining
        </span>
        <span ref={arriveRef} className="mono-label whitespace-nowrap text-[10px] text-mist/70 md:text-[11px]" />
      </div>

      {/* Quiet map information: the next mapped place ahead, nothing to press. */}
      <div className="mt-1.5 flex min-w-0 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5">
        <span className="h-2 w-2 flex-none rounded-full bg-ember shadow-[0_0_10px_rgba(255,181,71,0.8)]" aria-hidden="true" />
        <span ref={nextRef} className="min-w-0 truncate text-[13px] leading-snug text-frost/90">
          Next mapped place ahead
        </span>
        <span ref={nextKindRef} className="mono-label flex-none text-[10px] text-mist/65" />
      </div>
      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
        <div ref={progressRef} className="h-full rounded-full bg-sky" style={{ width: '0%' }} />
      </div>

      {live.accuracyM > 100 && (
        <p className="mono-num mt-1.5 text-[11px] text-mist/65">Location is approximate</p>
      )}
      {live.message && (
        <div role="status" className="mt-1.5 rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1.5 text-[12px] leading-snug text-frost">
          <p>{live.message}</p>
          {!live.arrived &&
            live.message !== 'Waiting for your location…' &&
            live.message !== 'Looking for your location…' && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-1.5 rounded-lg border border-sky/60 px-3 text-[13px] font-medium text-sky hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
              style={{ minHeight: 44 }}
            >
              Try again
            </button>
          )}
        </div>
      )}
      {live.offRoute && (
        <div className="mt-2 rounded-lg border border-ember/40 bg-ember/10 px-2.5 py-2">
          <p className="text-[12px] leading-snug text-frost">
            You&rsquo;re off the planned route. Replan from here?
          </p>
          <button
            type="button"
            onClick={onReplan}
            className="mt-1.5 rounded-lg border border-sky/60 bg-sky/10 px-3 text-[13px] font-medium text-sky transition-colors duration-200 hover:bg-sky/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
            style={{ minHeight: 44 }}
          >
            Replan from here
          </button>
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {!live.follow && (
          <button
            type="button"
            onClick={onRecentre}
            className="rounded-lg border border-sky/50 bg-sky/10 px-3 text-[13px] font-medium text-sky transition-colors duration-200 hover:bg-sky/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
            style={{ minHeight: 44 }}
          >
            Re-centre
          </button>
        )}
        <button
          type="button"
          onClick={onEnd}
          className="ml-auto rounded-lg border border-gap/50 bg-gap/10 px-3 text-[13px] font-medium text-frost transition-colors duration-200 hover:bg-gap/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-gap"
          style={{ minHeight: 44 }}
        >
          End ride
        </button>
      </div>

      {!live.wakeLockSupported && !live.arrived && (
        <p className="mt-1.5 text-[11px] leading-snug text-mist/60">
          Keep your screen on during the ride. Browsers pause location when the screen locks.
        </p>
      )}
      <p className="mt-1.5 text-[11px] leading-snug text-mist/60">
        Directions come from OpenStreetMap road shapes and may be off at complex junctions. Your ride position stays in
        this browser and is never sent or stored.
      </p>
    </div>
  );
}
