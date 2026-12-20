import { useEffect, useState } from 'react';
import type { ApiError, AppPlan, CityInfo, GapSelection, PlanPlace, WireConditions, WireReport } from '../../data/api';
import {
  buildPaths,
  defaultSelection,
  formatBackupLimit,
  isBackupSelection,
  isHelpSelection,
  lastFeasibleIndex,
  pathForSelection,
  selectRoute,
} from '../../data/api';
import { formatGap, formatLimit, formatMinutes } from '../../data/dhundh';
import { formatClock12, type TripTimeMode } from '../../lib/clock';
import { isUnnamedPlace, placeLabel } from '../../lib/placeName';
import { computeTripView, tripDataAttrs } from '../../lib/tripView';
import ApiErrorCard, { isUnreachable } from './ApiErrorCard';
import ConditionsBlock from './ConditionsBlock';
import { DisplayText, type DisplayStore, type PlannerDisplay } from './display';
import PathList from './PathList';
import PlaceField, { type FieldKey, type FieldValue } from './PlaceField';
import TradeOffChart from './TradeOffChart';
import {
  FOG_BANDS,
  bandById,
  bandForVisibility,
  checkReading,
  liveReasonLine,
  previewReasonLine,
  resolveLimit,
  suggestForBand,
  type FogBand,
  type FogBandId,
  type FogBandLimits,
} from '../../lib/fogBands';

export type { PlannerDisplay };

const fmtFastestGap = (d: PlannerDisplay) => formatGap(d.fastestGap);
const fmtDhundhGap = (d: PlannerDisplay) => formatGap(d.dhundhGap);
const fmtExtra = (d: PlannerDisplay) => `+${formatMinutes(d.extraMin)}`;
const fmtArrival = (d: PlannerDisplay) => formatClock12(d.arrivalMin);

const INFEASIBLE_TOOLTIP = 'No route meets this limit on the mapped data.';

interface PlannerPanelProps {
  city: CityInfo;
  pickup: FieldValue | null;
  drop: FieldValue | null;
  onPickup: (v: FieldValue | null) => void;
  onDrop: (v: FieldValue | null) => void;
  armed: FieldKey | null;
  onArm: (f: FieldKey | null) => void;
  onUseLocation: () => void;
  geoBusy: boolean;
  geoMsg: string | null;
  onGeoRetry?: (() => void) | null;
  onSwap: () => void;
  gapSel: GapSelection;
  onGapSel: (g: GapSelection) => void;
  deliveryExtra: number;
  chosenByHand: boolean;
  fogOn: boolean;
  onFogOn: (on: boolean) => void;
  parkingAvailable: boolean;
  parkingOn: boolean;
  onParkingOn: (on: boolean) => void;
  conditionsFeature: boolean;
  /** undefined while loading, null when missing. */
  conditions?: WireConditions | null;
  fogBandLimits: FogBandLimits;
  /** False in demo mode: the demo trip keeps its fixed numbers. */
  allowLiveFog?: boolean;
  plan: AppPlan | null;
  loading: boolean;
  slow: boolean;
  error: ApiError | null;
  onRetry: () => void;
  display: DisplayStore;
  departureMin: number;
  /** "Demo · departs 6:00 AM" or "Depart now · 5:31 PM". */
  departureLabel: string;
  timeMode: TripTimeMode;
  awsRegion: string | null;
  samLocal: boolean;
  closedPlaceId: string | null;
  onClosePlace: (id: string | null) => void;
  previewGapM: number | null;
  reportsEnabled: boolean;
  reports: Record<string, WireReport>;
  onReport: (place: ReportTarget, status: 'open' | 'closed' | 'no_entry') => void;
  highlightedPlaceId: string | null;
  onHighlightPlace: (id: string | null) => void;
  selectedPlaceId: string | null;
  onSelectPlace: (id: string | null) => void;
}

export interface ReportTarget {
  id: string;
  name: string | null;
  coord?: [number, number];
}

function reportStatusLabel(status: string): string {
  if (status === 'closed') return 'closed';
  if (status === 'no_entry') return 'could not enter';
  if (status === 'open') return 'open';
  return status;
}

function timeAgo(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'just now';
  const mins = Math.max(1, Math.floor((Date.now() - ms) / 60000));
  return `${mins} min ago`;
}

function LeftOutLine({
  places,
  kindOf,
  reportsEnabled,
  onReport,
}: {
  places: AppPlan['placesLeftOut'];
  kindOf: Map<string, string>;
  reportsEnabled: boolean;
  onReport: (place: ReportTarget, status: 'open' | 'closed' | 'no_entry') => void;
}) {
  const [reportingId, setReportingId] = useState<string | null>(null);
  if (places.length === 0) return null;
  const line =
    places.length === 1
      ? `1 place left out: ${placeLabel(places[0].name, kindOf.get(places[0].id))}, reported ${reportStatusLabel(places[0].status)} ${timeAgo(places[0].time)}.`
      : `${places.length} places left out: ${places
          .map(
            (p) =>
              `${placeLabel(p.name, kindOf.get(p.id))}, reported ${reportStatusLabel(p.status)} ${timeAgo(p.time)}`,
          )
          .join('; ')}.`;
  return (
    <div role="status" className="rounded-xl border border-gap/35 bg-gap/10 px-3.5 py-2.5 text-[13px] leading-snug text-frost">
      <p>{line}</p>
      {reportsEnabled && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {places.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-expanded={reportingId === p.id}
                onClick={() => setReportingId(reportingId === p.id ? null : p.id)}
                className="rounded-lg border border-white/20 px-2.5 py-1 text-[12px] text-mist transition-colors duration-200 hover:border-sky/60 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
                style={{ minHeight: 44 }}
              >
                Report
              </button>
              {reportingId === p.id && (
                <>
                  {(
                    [
                      ['open', 'Open'],
                      ['closed', 'Closed'],
                      ['no_entry', 'Could not enter'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => {
                        setReportingId(null);
                        onReport({ id: p.id, name: p.name }, value);
                      }}
                      className="rounded-lg border border-white/15 px-2.5 py-1 text-[12px] text-frost transition-colors duration-200 hover:border-sky/60 hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
                      style={{ minHeight: 44 }}
                    >
                      {label}
                    </button>
                  ))}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function kindName(kind: string): string {
  if (kind === 'hospital') return 'hospital';
  if (kind === 'fuel') return 'fuel station';
  if (kind === 'pharmacy') return 'pharmacy';
  if (kind === 'parking') return 'parking area';
  return kind;
}

function GapSlider({
  plan,
  gapSel,
  onGapSel,
  helpLabel,
}: {
  plan: AppPlan;
  gapSel: GapSelection;
  onGapSel: (g: GapSelection) => void;
  helpLabel: string | null;
}) {
  const maxIdx = lastFeasibleIndex(plan) + 1;
  const isHelp = helpLabel !== null;
  const rawIdx =
    gapSel === 'fastest' || isHelp || typeof gapSel !== 'number'
      ? 0
      : plan.options.findIndex((o) => o.limitM === gapSel) + 1;
  const index = Math.max(0, Math.min(maxIdx, rawIdx < 1 ? 0 : rawIdx));
  const fill = maxIdx > 0 ? (index / maxIdx) * 100 : 0;
  const sentence = isHelp
    ? helpLabel
    : gapSel === 'fastest'
      ? `Fastest route · longest gap ${formatGap(plan.fastest.longestGapM)}`
      : `Never more than ${formatLimit(gapSel as number)} without a place to stop`;

  const steps: { key: GapSelection; label: string; feasible: boolean }[] = [
    { key: 'fastest', label: 'Fastest', feasible: true },
    ...plan.options.map((o) => ({ key: o.limitM as GapSelection, label: formatLimit(o.limitM), feasible: o.feasible })),
  ];

  return (
    <section aria-label="Gap limit">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <span className="mono-label text-[12px] text-mist/75">Minutes for metres</span>
      </div>
      <p className="text-[20px] leading-snug text-frost">
        {isHelp ? (
          sentence
        ) : gapSel === 'fastest' ? (
          sentence
        ) : (
          <>
            Never more than <span className="mono-num font-medium text-sky">{formatLimit(gapSel as number)}</span> without
            a place to stop
          </>
        )}
      </p>
      <input
        type="range"
        min={0}
        max={Math.max(0, maxIdx)}
        step={1}
        value={index}
        aria-label="Longest distance without a mapped place to stop"
        aria-valuetext={
          isHelp
            ? (helpLabel as string)
            : gapSel === 'fastest'
              ? 'Fastest route'
              : `${formatLimit(gapSel as number)} without a place to stop`
        }
        onChange={(e) => {
          const n = Number(e.target.value);
          if (n === 0) {
            onGapSel('fastest');
          } else {
            const opt = plan.options[n - 1];
            if (opt && opt.feasible) onGapSel(opt.limitM);
          }
        }}
        className="gap-slider mt-3"
        style={{ ['--fill' as string]: `${fill}%`, minHeight: 44 }}
      />
      <div className="mt-1 grid grid-cols-4 gap-1.5">
        {steps.map((s) => {
          const selected = gapSel === s.key;
          return (
            <button
              key={String(s.key)}
              type="button"
              disabled={!s.feasible}
              aria-disabled={!s.feasible}
              aria-pressed={selected}
              title={s.feasible ? undefined : INFEASIBLE_TOOLTIP}
              onClick={() => {
                if (s.feasible) onGapSel(s.key);
              }}
              className={`mono-num rounded-lg border px-1 text-[13px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                selected
                  ? 'border-sky/60 bg-sky/15 text-sky'
                  : s.feasible
                    ? 'border-white/10 text-mist hover:border-sky/40 hover:text-frost'
                    : 'cursor-not-allowed border-white/5 text-mist/35'
              }`}
              style={{ minHeight: 44 }}
            >
              {s.label}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function PlacesPreview({
  places,
  placesReachable,
  closedPlaceId,
  onClosePlace,
  worstPlaceId,
  previewGapM,
  reportsEnabled,
  reports,
  onReport,
  highlightedPlaceId,
  onHighlightPlace,
  selectedPlaceId,
  onSelectPlace,
}: {
  places: PlanPlace[];
  placesReachable: number | null;
  closedPlaceId: string | null;
  onClosePlace: (id: string | null) => void;
  worstPlaceId: string | null;
  previewGapM: number | null;
  reportsEnabled: boolean;
  reports: Record<string, WireReport>;
  onReport: (place: ReportTarget, status: 'open' | 'closed' | 'no_entry') => void;
  highlightedPlaceId: string | null;
  onHighlightPlace: (id: string | null) => void;
  selectedPlaceId: string | null;
  onSelectPlace: (id: string | null) => void;
}) {
  const [reportingId, setReportingId] = useState<string | null>(null);
  const closed = closedPlaceId ? places.find((p) => p.id === closedPlaceId) : undefined;
  const canCloseWorst = worstPlaceId !== null && places.some((p) => p.id === worstPlaceId);
  return (
    <section aria-label="Pretend a place is closed" className="rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-medium text-frost">Places on this path</h3>
          {places.length > 0 && placesReachable !== null && (
            <p className="mono-num mt-0.5 text-[12px] text-mist/75">
              {placesReachable} of {places.length} within 300 m by road
            </p>
          )}
        </div>
        {canCloseWorst && (
          <button
            type="button"
            onClick={() => onClosePlace(worstPlaceId)}
            className="rounded-lg border border-white/15 px-2.5 py-1 text-[12px] text-mist transition-colors duration-200 hover:border-sky/50 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
            style={{ minHeight: 44 }}
          >
            Close the most important one
          </button>
        )}
      </div>
      {places.length === 0 ? (
        <p className="text-[13px] leading-snug text-mist/75">No mapped places on this path.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {places.map((p, idx) => {
            const isClosed = p.id === closedPlaceId;
            const report = reportsEnabled ? reports[p.id] : undefined;
            const reporting = reportingId === p.id;
            const highlighted = highlightedPlaceId === p.id;
            const selected = selectedPlaceId === p.id;
            const reachable = p.roadAccessM !== null && p.roadAccessM <= 300;
            return (
              <li
                key={p.id}
                data-place-id={p.id}
                onMouseEnter={() => onHighlightPlace(p.id)}
                onMouseLeave={() => onHighlightPlace(null)}
                onFocus={() => onHighlightPlace(p.id)}
                onBlur={() => onHighlightPlace(null)}
                className={`flex flex-col gap-2 rounded-lg border px-2.5 py-2 transition-colors duration-150 ${
                  highlighted || selected
                    ? 'border-ember/55 bg-ember/10'
                    : isClosed
                      ? 'border-white/10 bg-white/[0.02]'
                      : 'border-white/8'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectPlace(selected ? null : p.id)}
                  aria-pressed={selected}
                  className="min-w-0 text-left text-[13px] leading-snug focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
                  style={{ minHeight: 44 }}
                >
                  <span
                    className={`min-w-0 text-[13px] leading-snug ${
                      isClosed ? 'text-mist/60 line-through' : 'text-frost'
                    }`}
                  >
                    <span className="mono-num mr-1 text-ember">{idx + 1}.</span>
                    {placeLabel(p.name, p.kind)}
                    <span className="text-mist/70">
                      {isUnnamedPlace(p.name) ? '' : ` · ${kindName(p.kind)}`} · {Math.round(p.atM)} m
                    </span>
                  </span>
                  {!reachable && (
                    <span className="mono-num mt-0.5 block text-[12px] text-ember/90">may need a longer detour</span>
                  )}
                </button>
                {reportsEnabled && report && report.status === 'open' && (
                  <span className="mono-num text-[12px] text-sky">
                    Reported open {timeAgo(report.time)}
                  </span>
                )}
                <div className="flex flex-wrap items-center gap-1.5">
                  {reportsEnabled && (
                    <button
                      type="button"
                      aria-expanded={reporting}
                      onClick={() => setReportingId(reporting ? null : p.id)}
                      className="rounded-lg border border-white/15 px-2.5 py-1 text-[12px] text-mist transition-colors duration-200 hover:border-sky/50 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
                      style={{ minHeight: 44 }}
                    >
                      Report
                    </button>
                  )}
                  <button
                    type="button"
                    aria-pressed={isClosed}
                    onClick={() => onClosePlace(isClosed ? null : p.id)}
                    className={`rounded-lg border px-2.5 py-1 text-[12px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                      isClosed
                        ? 'border-sky/50 text-sky'
                        : 'border-white/15 text-mist hover:border-sky/50 hover:text-frost'
                    }`}
                    style={{ minHeight: 44 }}
                  >
                    {isClosed ? 'Undo' : "Pretend it's closed"}
                  </button>
                </div>
                {reporting && (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] p-2">
                    {(
                      [
                        ['open', 'Open'],
                        ['closed', 'Closed'],
                        ['no_entry', 'Could not enter'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => {
                          setReportingId(null);
                          onReport(p, value);
                        }}
                        className="rounded-lg border border-white/15 px-2.5 py-1 text-[12px] text-frost transition-colors duration-200 hover:border-sky/60 hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
                        style={{ minHeight: 44 }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {places.length > 0 && (
        <p className="mt-2 text-[12px] leading-relaxed text-mist/70">
          Checked on mapped roads. Entrances are not checked.
        </p>
      )}
      {closed && previewGapM !== null && (
        <p role="status" className="mono-num mt-2 text-[12px] text-sky">
          Pretending {closed.name ? placeLabel(closed.name, closed.kind) : 'this place'} is closed: longest gap{' '}
          {formatGap(previewGapM)}
        </p>
      )}
      <p className="mt-2 text-[12px] leading-relaxed text-mist/70">This checks one closed place at a time, not several.</p>
      {reportsEnabled && (
        <>
          <p className="mt-2 text-[12px] leading-relaxed text-mist/75">
            Report before or after a ride, never while riding.
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-mist/70">
            Pretend it&rsquo;s closed is a private preview on this screen only. A report is shared and changes the next
            plan.
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-mist/60">
            Reports are not verified. A real launch would need rider sign-in.
          </p>
        </>
      )}
    </section>
  );
}

export default function PlannerPanel({
  city,
  pickup,
  drop,
  onPickup,
  onDrop,
  armed,
  onArm,
  onUseLocation,
  geoBusy,
  geoMsg,
  onGeoRetry = null,
  onSwap,
  gapSel,
  onGapSel,
  deliveryExtra,
  chosenByHand,
  fogOn,
  onFogOn,
  parkingAvailable,
  parkingOn,
  onParkingOn,
  conditionsFeature,
  conditions,
  fogBandLimits,
  allowLiveFog = true,
  plan,
  loading,
  slow,
  error,
  onRetry,
  display,
  departureMin,
  departureLabel,
  timeMode,
  awsRegion,
  samLocal,
  closedPlaceId,
  onClosePlace,
  previewGapM,
  reportsEnabled,
  reports,
  onReport,
  highlightedPlaceId,
  onHighlightPlace,
  selectedPlaceId,
  onSelectPlace,
}: PlannerPanelProps) {
  const sel = plan ? selectRoute(plan, gapSel) : null;
  const paths = plan ? buildPaths(plan) : [];
  const tripView = plan
    ? computeTripView({
        plan,
        gapSel,
        departureMin,
        deliveryExtra,
        rideActive: false,
        chosenByHand,
        pickupName: pickup?.name ?? null,
        dropName: drop?.name ?? null,
        timeMode,
      })
    : null;
  const kindOf = new Map<string, string>();
  if (plan) {
    for (const list of [
      plan.fastest.places,
      ...plan.options.map((o) => o.places),
      ...plan.helpRoutes.map((r) => r.places),
      ...plan.backupRoutes.map((r) => r.places),
    ]) {
      for (const pl of list ?? []) if (!kindOf.has(pl.id)) kindOf.set(pl.id, pl.kind);
    }
  }
  const [fogReason, setFogReason] = useState<string | null>(null);
  const [fogHold, setFogHold] = useState(false);
  const [previewBand, setPreviewBand] = useState<FogBandId | 'off'>('off');
  const [pendingMatch, setPendingMatch] = useState(false);

  // A new trip or city starts with no fog suggestion applied.
  useEffect(() => {
    setFogReason(null);
    setFogHold(false);
    setPreviewBand('off');
    setPendingMatch(false);
  }, [city.id, pickup, drop]);

  const applyFogBand = (band: FogBand, kind: 'live' | 'preview', visibilityText = '') => {
    if (!plan) return;
    const suggestion = suggestForBand(band, fogBandLimits);
    const resolved = resolveLimit(suggestion.limitM, plan.options);
    if (resolved.limitM !== null) onGapSel(resolved.limitM);
    else if (resolved.fallbackFastest) onGapSel('fastest');
    setFogHold(suggestion.holdOrders);
    setFogReason(
      kind === 'live'
        ? liveReasonLine(visibilityText, band, resolved)
        : previewReasonLine(band, resolved),
    );
  };

  const applyLiveConditions = (cond: WireConditions | null) => {
    const fresh = checkReading(cond, Date.now());
    if (fresh.status !== 'ok') {
      setFogHold(false);
      setPreviewBand('off');
      setFogReason(fresh.reason);
      return;
    }
    const band = bandForVisibility(fresh.visibilityM);
    setPreviewBand('off');
    applyFogBand(band, 'live', fresh.visibilityText);
  };

  const onMatchTodaysFog = () => {
    if (!allowLiveFog) return;
    if (!conditionsFeature) {
      setFogHold(false);
      setFogReason('Live airport visibility is not available from this API, so no limit was set.');
      return;
    }
    if (conditions === undefined) {
      setPendingMatch(true);
      setFogHold(false);
      setFogReason('Checking the latest airport reading…');
      return;
    }
    applyLiveConditions(conditions);
  };

  // If the visitor tapped "Match today's fog" while the reading was still
  // loading, apply it as soon as the reading arrives.
  useEffect(() => {
    if (!pendingMatch || conditions === undefined) return;
    setPendingMatch(false);
    applyLiveConditions(conditions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingMatch, conditions]);
  const selectedPath = plan ? pathForSelection(paths, gapSel) : null;
  const defaultPath = plan ? pathForSelection(paths, defaultSelection(plan)) : null;
  const helpLabel =
    selectedPath && isHelpSelection(gapSel)
      ? `Path ${selectedPath.letter} · chosen for more places to stop`
      : selectedPath && isBackupSelection(gapSel)
        ? `Path ${selectedPath.letter} · holds ${formatBackupLimit(selectedPath.backupLimitM ?? 0)} if one place is closed`
        : null;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-[15px] leading-relaxed text-mist/85">
        For the rider, before the ride: compare routes and choose one.
      </p>
      {/* trip */}
      <section aria-label="Trip">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="mono-label text-[12px] text-mist/75">TRIP · {city.name.toUpperCase()}</span>
          <span className="mono-label text-[12px] text-mist/75" data-testid="planner-departure">{departureLabel}</span>
        </div>
        <div className="relative flex flex-col gap-3 rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
          <PlaceField
            label="Pickup"
            tone="pickup"
            value={pickup}
            presets={city.presets}
            cityId={city.id}
            cityName={city.name}
            armed={armed === 'pickup'}
            onArm={() => onArm(armed === 'pickup' ? null : 'pickup')}
            onSelectPreset={(p) => onPickup({ name: p.name, coord: [p.lon, p.lat] })}
            onClear={() => onPickup(null)}
            onUseLocation={onUseLocation}
            geoBusy={geoBusy}
            geoMsg={geoMsg}
            onGeoRetry={onGeoRetry}
          />
          <div className="flex items-center gap-2">
            <span className="ml-2.5 h-3 w-px bg-white/15" aria-hidden="true" />
            <button
              type="button"
              onClick={onSwap}
              aria-label="Swap pickup and drop"
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-3 text-[13px] text-mist transition-colors duration-200 hover:border-sky/50 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
              style={{ minHeight: 44 }}
            >
              <span aria-hidden="true">⇅</span> Swap
            </button>
          </div>
          <PlaceField
            label="Drop"
            tone="drop"
            value={drop}
            presets={city.presets}
            cityId={city.id}
            cityName={city.name}
            armed={armed === 'drop'}
            onArm={() => onArm(armed === 'drop' ? null : 'drop')}
            onSelectPreset={(p) => onDrop({ name: p.name, coord: [p.lon, p.lat] })}
            onClear={() => onDrop(null)}
          />
        </div>
      </section>

      {/* area conditions: information only, loaded after the plan is on screen */}
      {plan && <ConditionsBlock city={city} conditionsFeature={conditionsFeature} />}

      {/* plan status / error */}
      {error &&
        (isUnreachable(error) ? (
          <ApiErrorCard onRetry={onRetry} />
        ) : (
          <div role="alert" className="rounded-xl border border-gap/45 bg-gap/10 p-3.5">
            <div className="mono-label text-[12px] text-gap">Could not plan this trip</div>
            <p className="mt-1.5 text-[15px] leading-snug text-frost">{error.message}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-2.5 inline-flex items-center rounded-lg border border-white/20 px-3 text-[14px] text-frost hover:border-sky/60 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
              style={{ minHeight: 44 }}
            >
              Try again
            </button>
          </div>
        ))}
      {loading && (
        <div role="status" className="flex items-center gap-2 text-[14px] text-mist/80">
          <span className="blink-square" aria-hidden="true" />
          <span>Planning…</span>
        </div>
      )}
      {loading && slow && (
        <p role="status" className="rounded-xl border border-sky/30 bg-sky/10 px-3.5 py-2.5 text-[15px] leading-snug text-sky">
          Waking the router. The first request can take a few seconds.
        </p>
      )}
      {!loading && plan && (
        <p className="mono-num text-[12px] text-mist/70">
          {samLocal
            ? `Planned in ${(plan.computedMs / 1000).toFixed(2)} s · AWS Lambda, run locally with AWS SAM`
            : awsRegion
              ? `Planned in ${(plan.computedMs / 1000).toFixed(2)} s on AWS Lambda (${awsRegion})`
              : `Planned in ${(plan.computedMs / 1000).toFixed(2)} s`}
        </p>
      )}
      {!plan && !loading && !error && (
        <p className="text-[15px] leading-snug text-mist/75">
          {!pickup || !drop ? 'Pick a pickup and a drop to plan a trip.' : 'Loading cities…'}
        </p>
      )}

      {/* optional parking areas (definition P) */}
      {parkingAvailable && (
        <section className="flex items-center justify-between gap-4 rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-3">
          <div>
            <div className="text-[15px] font-medium text-frost">Also count mapped parking areas</div>
            <div className="text-[13px] text-mist/75">Public access is not confirmed for most of them.</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={parkingOn}
            aria-label="Also count mapped parking areas"
            className="switch"
            onClick={() => onParkingOn(!parkingOn)}
            style={{ minHeight: 44, minWidth: 44 }}
          >
            <span className="switch-thumb" />
          </button>
        </section>
      )}

      {/* foggy morning switch (visual only) */}
      <section className="flex items-center justify-between gap-4 rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-3">
        <div>
          <div className="text-[15px] font-medium text-frost">Foggy morning</div>
          <div className="text-[13px] text-mist/75">Visual fog over the map</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={fogOn}
          aria-label="Foggy morning"
          className="switch"
          onClick={() => onFogOn(!fogOn)}
          style={{ minHeight: 44, minWidth: 44 }}
        >
          <span className="switch-thumb" />
        </button>
      </section>

      {plan && sel && (
        <>
          {/* match today's fog, or preview a fog level (optional; the slider still works by hand) */}
          <section
            aria-label="Match today's fog"
            className="rounded-xl border border-white/8 bg-white/[0.03] p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[15px] font-medium text-frost">Match today's fog</div>
                <div className="text-[12px] text-mist/70">Sets the longest-gap limit from the airport reading</div>
              </div>
              <button
                type="button"
                onClick={onMatchTodaysFog}
                disabled={!allowLiveFog}
                title={allowLiveFog ? undefined : 'Demo mode keeps its fixed trip numbers'}
                className="rounded-lg border border-sky/60 px-3 text-[13px] font-medium text-sky transition-colors duration-200 hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky disabled:cursor-not-allowed disabled:border-white/15 disabled:text-mist/45"
                style={{ minHeight: 44 }}
              >
                Match today's fog
              </button>
            </div>
            {!allowLiveFog && (
              <p className="mt-1.5 text-[12px] leading-snug text-mist/65">
                Demo mode keeps its fixed trip numbers and never uses live weather.
              </p>
            )}
            <label className="mt-3 flex flex-col gap-1">
              <span className="mono-label text-[11px] text-mist/75">Preview, not live</span>
              <select
                aria-label="Preview a fog level (not live)"
                value={previewBand}
                onChange={(e) => {
                  const v = e.target.value as FogBandId | 'off';
                  setPreviewBand(v);
                  if (v === 'off') {
                    setFogReason(null);
                    setFogHold(false);
                    return;
                  }
                  applyFogBand(bandById(v), 'preview');
                }}
                className="rounded-lg border border-white/12 bg-night/70 px-2.5 text-[14px] text-frost outline-none focus:border-sky/60"
                style={{ minHeight: 44 }}
              >
                <option value="off">Choose a fog level to preview</option>
                {FOG_BANDS.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.id === 'clear' ? 'No fog (over 1000 m)' : `${b.label} (${b.rangeText})`}
                  </option>
                ))}
              </select>
            </label>
            {fogReason && (
              <p role="status" className="mt-2 rounded-lg border border-sky/30 bg-sky/10 px-2.5 py-1.5 text-[13px] leading-snug text-frost">
                {fogReason}
              </p>
            )}
            {fogHold && (
              <p className="mt-1.5 rounded-lg border border-ember/40 bg-ember/10 px-2.5 py-1.5 text-[12px] leading-snug text-frost">
                Very dense fog suggests holding new orders. The hold rule itself is set in For apps.
              </p>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-mist/65">
              Visibility is measured at the airport, not on each road. It never means a route has better visibility or
              less fog.
            </p>
          </section>

          {/* gap slider */}
          <GapSlider plan={plan} gapSel={gapSel} onGapSel={onGapSel} helpLabel={helpLabel} />

          {/* key numbers: two-column card, ~40 px numerals */}
          <section
            aria-label="Result"
            data-view="planner"
            {...(tripView ? tripDataAttrs(tripView) : {})}
            className="holo relative rounded-xl p-4"
          >
            <div className="result-grid grid grid-cols-2 gap-x-4">
              <div>
                <div className="mono-label text-[12px] text-mist/75">Longest gap · fastest</div>
                <div className="mono-num mt-1.5 text-[2.5rem] font-medium leading-none text-gap">
                  <DisplayText store={display} format={fmtFastestGap} />
                </div>
                <div className="mono-num mt-2 text-[12px] text-mist/70">
                  {plan.fastest.distanceKm.toFixed(1)} km · {formatMinutes(plan.fastest.minutes)}
                </div>
              </div>
              <div className="border-l border-white/10 pl-4">
                <div className="mono-label text-[12px] text-mist/75">Longest gap · Dhundh</div>
                <div className="mono-num mt-1.5 text-[2.5rem] font-medium leading-none text-sky">
                  {previewGapM !== null ? formatGap(previewGapM) : <DisplayText store={display} format={fmtDhundhGap} />}
                </div>
                <div className="mono-num mt-2 text-[12px] text-mist/70">
                  {previewGapM !== null
                    ? 'if one place is closed (preview)'
                    : `${sel.route.distanceKm.toFixed(1)} km · ${formatMinutes(sel.route.minutes)}`}
                </div>
              </div>
              <div className="mt-4 border-t border-white/10 pt-3.5">
                <div className="mono-label text-[12px] text-mist/75">Extra time</div>
                <div className="mono-num mt-1.5 text-[2.5rem] font-medium leading-none text-frost">
                  <DisplayText store={display} format={fmtExtra} />
                </div>
              </div>
              <div className="mt-4 border-l border-t border-white/10 pl-4 pt-3.5">
                <div className="mono-label text-[12px] text-mist/75">Arrival</div>
                <div className="mono-num mt-1.5 text-[2.5rem] font-medium leading-none text-sky">
                  <DisplayText store={display} format={fmtArrival} />
                </div>
                <div className="mono-num mt-2 text-[12px] text-mist/70">
                  fastest {formatClock12(departureMin + plan.fastest.minutes)}
                </div>
              </div>
            </div>
          </section>

          {/* trade-off: chart above the list on desktop, list first at 390 px */}
          <section aria-label="Trade-off">
            <div className="mb-2 flex items-baseline justify-between">
              <h3 className="text-[15px] font-medium text-frost">Trade-off</h3>
              <span className="mono-label text-[12px] text-mist/70">minutes vs longest gap</span>
            </div>
            <div className="flex flex-col gap-3">
              <div className="order-2 rounded-xl border border-white/8 bg-white/[0.03] p-3 md:order-1">
                <TradeOffChart
                  paths={paths}
                  selectedKey={selectedPath?.key ?? null}
                  onSelect={(p) => onGapSel(p.selection)}
                  infeasible={plan.options.filter((o) => !o.feasible).map((o) => o.limitM)}
                />
              </div>
              <div className="order-1 md:order-2">
                <p className="mb-2 text-[12px] leading-snug text-mist/70">
                  Recommended route selected. Tap another path to choose it.
                </p>
                <PathList
                  paths={paths}
                  selectedKey={selectedPath?.key ?? null}
                  defaultKey={defaultPath?.key ?? null}
                  onSelect={(p) => onGapSel(p.selection)}
                  partial={plan.partial}
                  helpPartial={plan.helpPartial}
                  definitionLabel={plan.definitionLabel}
                  previewGapM={previewGapM}
                />
              </div>
            </div>
          </section>

          <LeftOutLine places={plan.placesLeftOut} kindOf={kindOf} reportsEnabled={reportsEnabled} onReport={onReport} />

          {/* B4: pretend one place is closed (preview only, from place_spans) */}
          {selectedPath &&
            selectedPath.route.backupGapM !== null &&
            selectedPath.route.placeSpans !== null &&
            selectedPath.places !== null && (
              <PlacesPreview
                places={selectedPath.places}
                placesReachable={selectedPath.route.placesReachable}
                closedPlaceId={closedPlaceId}
                onClosePlace={onClosePlace}
                worstPlaceId={selectedPath.route.backupWorstPlaceId}
                previewGapM={previewGapM}
                reportsEnabled={reportsEnabled}
                reports={reports}
                onReport={onReport}
                highlightedPlaceId={highlightedPlaceId}
                onHighlightPlace={onHighlightPlace}
                selectedPlaceId={selectedPlaceId}
                onSelectPlace={onSelectPlace}
              />
            )}
        </>
      )}
    </div>
  );
}
