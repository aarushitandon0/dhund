import { useEffect, useRef } from 'react';
import type { RideSnapshot, RideStore } from '../../lib/rideStore';

/**
 * Small "Customer sees" card shown on the map during a demo ride, so the
 * customer side can be watched while the panel is collapsed. It reads the
 * same ride store as the map, the ride HUD and the Customer view, so the
 * status, minutes left and arrival time are the same values. Never shown in
 * a live ride.
 */
export default function CustomerSeesCard({
  store,
  dropName,
  onClose,
}: {
  store: RideStore;
  dropName: string | null;
  onClose: () => void;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const statusRef = useRef<HTMLDivElement | null>(null);
  const minutesRef = useRef<HTMLSpanElement | null>(null);
  const arrivalRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const apply = (s: RideSnapshot) => {
      const status = s.arrived ? 'Delivered' : 'On the way';
      const minutes = s.arrived ? 0 : Math.max(0, Math.round(s.remainingMin));
      if (statusRef.current) statusRef.current.textContent = status;
      if (minutesRef.current) minutesRef.current.textContent = String(minutes);
      if (arrivalRef.current) arrivalRef.current.textContent = `Arriving ${s.arrivalClock}`;
      if (rootRef.current) {
        rootRef.current.setAttribute('data-status', status);
        rootRef.current.setAttribute('data-minutes-left', String(minutes));
        rootRef.current.setAttribute('data-arrival', s.arrivalClock);
      }
    };
    apply(store.current);
    return store.subscribe(apply);
  }, [store]);

  const initial = store.current;
  const initialStatus = initial.arrived ? 'Delivered' : 'On the way';
  const initialMinutes = initial.arrived ? 0 : Math.max(0, Math.round(initial.remainingMin));

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label="Customer sees"
      data-view="customer-sees"
      data-status={initialStatus}
      data-minutes-left={String(initialMinutes)}
      data-arrival={initial.arrivalClock}
      className="holo pointer-events-auto w-[244px] rounded-xl px-3.5 py-3 text-frost"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="mono-label text-[10px] text-sky">Customer sees</div>
          <div ref={statusRef} className="mt-0.5 text-[15px] font-medium leading-snug text-frost">
            {initialStatus}
          </div>
        </div>
        <button
          type="button"
          aria-label="Close customer card"
          onClick={onClose}
          className="-mr-1 -mt-1 flex h-8 w-8 flex-none items-center justify-center rounded-lg text-[18px] leading-none text-mist/70 hover:bg-white/8 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
        >
          ×
        </button>
      </div>
      <div className="mt-1.5 flex items-baseline justify-between gap-2 whitespace-nowrap text-[12.5px]">
        <span className="text-mist/80">
          <span ref={minutesRef} className="mono-num text-frost">
            {initialMinutes}
          </span>{' '}
          min left
        </span>
        <span ref={arrivalRef} className="mono-num text-sky">
          Arriving {initial.arrivalClock}
        </span>
      </div>
      <div className="mono-label mt-1 truncate text-[10px] text-mist/60">
        to {dropName ?? 'the drop'}
      </div>
    </div>
  );
}
