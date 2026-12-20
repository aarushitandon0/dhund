import type { AppPlan, GapSelection } from '../../data/api';
import type { TripTimeMode } from '../../lib/clock';
import { computeTripView, tripDataAttrs } from '../../lib/tripView';

interface SharedTripLineProps {
  pickupName: string | null;
  dropName: string | null;
  plan: AppPlan | null;
  gapSel: GapSelection;
  departureMin: number;
  timeMode: TripTimeMode;
  /** Rule set in the "For apps" view, shown so every view reads the same setting. */
  deliveryExtra: number;
  rideActive: boolean;
  rideKind: 'sim' | 'live' | null;
  delivered: boolean;
  chosenByHand: boolean;
}

/** One small line at the top of every view: pickup, drop, chosen route, arrival. */
export default function SharedTripLine({
  pickupName,
  dropName,
  plan,
  gapSel,
  departureMin,
  timeMode,
  deliveryExtra,
  rideActive,
  rideKind,
  delivered,
  chosenByHand,
}: SharedTripLineProps) {
  if (!plan) return null;
  const view = computeTripView({
    plan,
    gapSel,
    departureMin,
    deliveryExtra,
    rideActive,
    chosenByHand,
    pickupName,
    dropName,
    timeMode,
  });
  const status = delivered
    ? 'Delivered'
    : rideActive
      ? rideKind === 'live'
        ? 'Live ride in progress'
        : 'Simulated ride in progress'
      : null;
  return (
    <div
      role="status"
      aria-label="Current trip"
      data-view="trip-line"
      {...tripDataAttrs(view)}
      className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2 text-[12px] leading-snug text-mist/85"
    >
      <span className="min-w-0 truncate">
        <span className="text-frost">{pickupName ?? 'Pickup'}</span>
        <span aria-hidden="true" className="mx-1.5 text-mist/50">
          →
        </span>
        <span className="text-frost">{dropName ?? 'Drop'}</span>
      </span>
      <span aria-hidden="true" className="text-mist/40">
        ·
      </span>
      <span className="text-sky">{view.routeName}</span>
      {view.chosenByHand && (
        <>
          <span aria-hidden="true" className="text-mist/40">
            ·
          </span>
          <span className="text-ember">Chosen by hand</span>
        </>
      )}
      <span aria-hidden="true" className="text-mist/40">
        ·
      </span>
      <span className="mono-num text-mist/85" data-testid="trip-departure">
        {view.departureLabel}
      </span>
      {view.held ? (
        <>
          <span aria-hidden="true" className="text-mist/40">
            ·
          </span>
          <span className="text-ember">{view.heldText}</span>
        </>
      ) : (
        <>
          <span aria-hidden="true" className="text-mist/40">
            ·
          </span>
          <span className="mono-num">Arrive {view.arrivalClock} IST</span>
        </>
      )}
      {deliveryExtra > 0 && (
        <>
          <span aria-hidden="true" className="text-mist/40">
            ·
          </span>
          <span className="mono-num text-mist/70">app rule +{deliveryExtra} min</span>
        </>
      )}
      {status && (
        <>
          <span aria-hidden="true" className="text-mist/40">
            ·
          </span>
          <span className={delivered ? 'text-ember' : 'text-sky'}>{status}</span>
        </>
      )}
    </div>
  );
}
