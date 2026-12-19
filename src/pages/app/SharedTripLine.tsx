import type { AppPlan, GapSelection } from '../../data/api';
import { buildPaths, formatBackupLimit, isBackupSelection, isHelpSelection, pathForSelection, selectRoute } from '../../data/api';
import { formatClock, formatLimit } from '../../data/dhundh';

interface SharedTripLineProps {
  pickupName: string | null;
  dropName: string | null;
  plan: AppPlan | null;
  gapSel: GapSelection;
  departureMin: number;
  /** Rule set in the "For apps" view, shown so every view reads the same setting. */
  deliveryExtra: number;
  rideActive: boolean;
  rideKind: 'sim' | 'live' | null;
  delivered: boolean;
}

/** One small line at the top of every view: pickup, drop, chosen route, arrival. */
export default function SharedTripLine({
  pickupName,
  dropName,
  plan,
  gapSel,
  departureMin,
  deliveryExtra,
  rideActive,
  rideKind,
  delivered,
}: SharedTripLineProps) {
  if (!plan) return null;
  const sel = selectRoute(plan, gapSel);
  const paths = buildPaths(plan);
  const path = pathForSelection(paths, gapSel);
  const routeName =
    isHelpSelection(gapSel) || isBackupSelection(gapSel)
      ? path
        ? `Path ${path.letter}${isBackupSelection(gapSel) && path.backupLimitM ? ` · holds ${formatBackupLimit(path.backupLimitM)}` : ''}`
        : 'Dhundh'
      : sel.isFastest
        ? 'Fastest'
        : typeof gapSel === 'number'
          ? `Dhundh · ${formatLimit(gapSel)} limit`
          : 'Dhundh';
  const arrival = formatClock(departureMin + sel.route.minutes);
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
      <span className="text-sky">{routeName}</span>
      <span aria-hidden="true" className="text-mist/40">
        ·
      </span>
      <span className="mono-num">Arrive {arrival}</span>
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
