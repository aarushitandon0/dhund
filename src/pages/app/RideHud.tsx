import { useEffect, useRef } from 'react';
import { formatGap, formatLimit } from '../../data/dhundh';
import type { RideStore } from '../../lib/rideStore';
import { stopKindLabel } from '../../lib/ride';
import { placeLabel } from '../../lib/placeName';
import type { DirectionStep } from '../../lib/directions';
import DirectionsCard from './DirectionsCard';

const SPEEDS = [1, 4, 8, 16];

function fmtDist(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${m} m`;
}

interface RideHudProps {
  store: RideStore;
  paused: boolean;
  speed: number;
  follow: boolean;
  arrived: boolean;
  /** Direction steps for the chosen route (empty until the ride starts). */
  steps: DirectionStep[];
  onPauseToggle: () => void;
  onSpeed: (s: number) => void;
  onRecentre: () => void;
  onEnd: () => void;
}

/**
 * Google-Maps-style ride card over the map: the directions card sits at the
 * top, the remaining distance, arrival time and next mapped stop stay below
 * it, smaller. Numbers are written straight to the DOM from the 4 Hz ride
 * store; only the controls re-render React.
 */
export default function RideHud({
  store,
  paused,
  speed,
  follow,
  arrived,
  steps,
  onPauseToggle,
  onSpeed,
  onRecentre,
  onEnd,
}: RideHudProps) {
  const line1Ref = useRef<HTMLDivElement | null>(null);
  const line2Ref = useRef<HTMLSpanElement | null>(null);
  const kindRef = useRef<HTMLSpanElement | null>(null);
  const gapTextRef = useRef<HTMLSpanElement | null>(null);
  const limitRef = useRef<HTMLSpanElement | null>(null);
  const gapBarRef = useRef<HTMLDivElement | null>(null);
  const remTextRef = useRef<HTMLSpanElement | null>(null);
  const arriveRef = useRef<HTMLSpanElement | null>(null);
  const progressRef = useRef<HTMLDivElement | null>(null);
  const toastRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const apply = (s: RideStore['current']) => {
      if (rootRef.current) {
        const el = rootRef.current;
        el.setAttribute('data-arrival', s.arrivalClock);
        el.setAttribute('data-arrived', s.arrived ? 'true' : 'false');
      }
      if (line1Ref.current) {
        if (s.arrived) line1Ref.current.textContent = 'Arrived';
        else if (s.nextStopName !== null) line1Ref.current.textContent = `Next mapped stop: ${s.nextStopDistM ?? 0} m`;
        else line1Ref.current.textContent = 'No mapped stop ahead';
      }
      if (line2Ref.current) {
        if (s.arrived) line2Ref.current.textContent = `${s.totalMinutes} min · longest gap ${formatGap(s.longestGapM)}`;
        else if (s.nextStopName !== null)
          line2Ref.current.textContent = placeLabel(s.nextStopName, s.nextStopKind);
        else line2Ref.current.textContent = `${fmtDist(s.remainingM)} remaining`;
      }
      if (kindRef.current) {
        kindRef.current.textContent = !s.arrived && s.nextStopKind ? stopKindLabel(s.nextStopKind) : '';
      }
      if (gapTextRef.current) gapTextRef.current.textContent = `Gap ahead: ${s.gapAheadM} m`;
      if (limitRef.current) limitRef.current.textContent = s.limitM > 0 ? `limit ${formatLimit(s.limitM)}` : '';
      if (gapBarRef.current) {
        const over = s.limitM > 0 && s.gapAheadM > s.limitM;
        const pct = s.limitM > 0 ? Math.min(100, (s.gapAheadM / s.limitM) * 100) : 0;
        gapBarRef.current.style.width = `${pct}%`;
        gapBarRef.current.style.background = over ? 'var(--gap)' : 'var(--sky)';
      }
      if (remTextRef.current) {
        remTextRef.current.textContent = s.arrived
          ? `${s.totalMinutes} min`
          : `${fmtDist(s.remainingM)} · ${s.remainingMin} min`;
      }
      if (arriveRef.current) arriveRef.current.textContent = `Arriving ${s.arrivalClock}`;
      if (progressRef.current) progressRef.current.style.width = `${Math.max(0, Math.min(100, s.progress * 100))}%`;
      if (toastRef.current) {
        if (s.toast) {
          toastRef.current.textContent = s.toast;
          toastRef.current.style.opacity = '1';
        } else {
          toastRef.current.style.opacity = '0';
        }
      }
    };
    apply(store.current);
    return store.subscribe(apply);
  }, [store]);

  return (
    <div ref={rootRef} data-testid="ride-hud" className="holo relative rounded-xl px-3 py-3 md:px-4">
      {steps.length > 0 && <DirectionsCard store={store} steps={steps} />}

      <div className="mt-2 min-w-0">
        <div ref={line1Ref} className="mono-num text-[15px] font-medium leading-tight text-frost md:text-[16px]">
          Next mapped stop
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-2">
          <span
            className="h-2 w-2 flex-none rounded-full bg-ember shadow-[0_0_10px_rgba(255,181,71,0.8)]"
            aria-hidden="true"
          />
          <span ref={line2Ref} className="truncate text-[14px] leading-snug text-frost/90">
            …
          </span>
          <span ref={kindRef} className="mono-label flex-none text-[11px] text-mist/70" />
        </div>
      </div>

      <div className="mt-2.5">
        <div className="flex items-baseline justify-between gap-3">
          <span ref={gapTextRef} className="mono-num text-[12px] text-mist/85">
            Gap ahead: 0 m
          </span>
          <span ref={limitRef} className="mono-label text-[11px] text-mist/65" />
        </div>
        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
          <div ref={gapBarRef} className="h-full rounded-full bg-sky" style={{ width: '0%' }} />
        </div>
      </div>

      <div className="mt-2">
        <div className="flex items-baseline justify-between gap-3">
          <span ref={remTextRef} className="mono-num text-[12px] text-mist/85" />
          <span ref={arriveRef} className="mono-label text-[11px] text-mist/70" />
        </div>
        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/10" aria-hidden="true">
          <div ref={progressRef} className="h-full rounded-full bg-sky" style={{ width: '0%' }} />
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {!arrived && (
          <button
            type="button"
            onClick={onPauseToggle}
            className="rounded-lg border border-white/15 bg-white/[0.04] px-3 text-[13px] font-medium text-frost transition-colors duration-200 hover:border-sky/50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
            style={{ minHeight: 44 }}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
        )}
        {!arrived && (
          <div role="group" aria-label="Playback speed" className="flex items-center gap-1">
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={speed === s}
                onClick={() => onSpeed(s)}
                className={`mono-num rounded-lg border px-2 text-[13px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                  speed === s
                    ? 'border-sky/60 bg-sky/15 text-sky'
                    : 'border-white/10 text-mist hover:border-sky/40 hover:text-frost'
                }`}
                style={{ minHeight: 44 }}
              >
                {s}×
              </button>
            ))}
          </div>
        )}
        {!arrived && !follow && (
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

      <p className="mt-1.5 text-[11px] text-mist/60">Simulated ride · not live navigation</p>

      <div
        ref={toastRef}
        role="status"
        aria-live="polite"
        className="pointer-events-none absolute left-0 top-full mt-2 whitespace-nowrap rounded-full border border-ember/50 bg-night/90 px-3 py-1 text-[13px] text-ember opacity-0 transition-opacity duration-200 md:left-1/2 md:-translate-x-1/2"
      />
    </div>
  );
}
