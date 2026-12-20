import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import * as maplibregl from 'maplibre-gl';
import MapView from '../components/MapView';
import FogCanvas, { type FogStop } from '../components/FogCanvas';
import ErrorBoundary from '../components/ErrorBoundary';
import { MapCredit } from '../components/MapChrome';
import { Logo } from '../components/Logo';
import {
  ApiError,
  adaptPlan,
  buildPaths,
  clearPlanCache,
  closedPlaceGap,
  getCities,
  getHealth,
  getPlan,
  getReports,
  postReport,
  insideBbox,
  isAwsRegion,
  isBackupSelection,
  isHelpSelection,
  lastFeasibleIndex,
  pathForSelection,
  roundCoord,
  selectRoute,
  toApiError,
  TOO_LONG_MESSAGE,
  type AppPlan,
  type CityInfo,
  type GapSelection,
  type PlanPlace,
  type PlanRoute,
  type WireConditions,
  type WireReport,
} from '../data/api';
import { formatGap, formatLimit, formatMinutes, type LngLat } from '../data/dhundh';
import {
  DEMO_DEPARTURE_MIN,
  formatClock12,
  istMinutesOfDay,
  type TripTimeMode,
} from '../lib/clock';
import { MAX_TRIP_M, haversine, isTooFar, lineLength, pointAtDistance, sliceLine } from '../lib/geo';
import { useMediaQuery, useReducedMotion } from '../lib/motion';
import {
  COLORS,
  IDS,
  LAYERS,
  RIDE_OVERLAY_IDS,
  addDhundhLayers,
  addRideOverlayLayers,
  emptyFC,
  fitToCoords,
  lineFC,
  setAngledBaseLayers,
  setLayersVisible,
  setRideOverlayVisible,
  stopsFC,
} from '../lib/mapLayers';
import { createBlindTileState, setBlindTilesVisible, syncBlindTiles } from '../lib/blindTiles';
import { ensurePlaceMarkerImage, warmPlaceMarkerImages } from '../lib/placeMarkers';
import {
  accuracyCircle,
  arrivedAtDrop,
  bearingAt,
  bearingBetween,
  buildRideLine,
  headlightCone,
  isHeadingReliable,
  minutesForDistance,
  offRouteStreak,
  pointAt,
  projectOnRoute,
  remainingAlongRoute,
  round10,
  sliceWithCum,
  smoothAngle,
  type RideLine,
} from '../lib/ride';
import { createRideStore, type RideSnapshot } from '../lib/rideStore';
import { buildDirections, type DirectionStep } from '../lib/directions';
import PlannerPanel from './app/PlannerPanel';
import { useTweenedDisplay, type PlannerDisplay } from './app/display';
import { CustomerPhone, RiderPhone } from './app/PhoneViews';
import DeliveryAppsPanel from './app/DeliveryAppsPanel';
import ApiErrorCard, { isUnreachable } from './app/ApiErrorCard';
import Briefing from './app/Briefing';
import SendToPhone from './app/SendToPhone';
import PlaceCard from './app/PlaceCard';
import BlindSpotsPanel from './app/BlindSpotsPanel';
import MapControls, { type ViewMode } from './app/MapControls';
import RideHud from './app/RideHud';
import LiveHud, { type LiveHudState } from './app/LiveHud';
import SharedTripLine from './app/SharedTripLine';
import CustomerSeesCard from './app/CustomerSeesCard';
import { usingAwsStyle } from '../lib/mapStyle';
import { CONDITIONS_REFRESH_MS, loadConditions } from './app/ConditionsBlock';
import { defaultFogBandLimits, type FogBandLimits } from '../lib/fogBands';
import { placeLabel } from '../lib/placeName';
import { computeTripView, recommendedSelection, sameRoute, tripDataAttrs } from '../lib/tripView';
import { labelForCoord, type FieldKey, type FieldValue } from './app/PlaceField';

type Tab = 'planner' | 'rider' | 'customer' | 'blind' | 'delivery';
type SheetSnap = 'peek' | 'half' | 'full';

interface RideStop {
  atM: number;
  name: string;
  kind: string;
}

interface RideEngine {
  active: boolean;
  paused: boolean;
  arrived: boolean;
  /** Simulated seconds accumulated (already multiplied by playback speed). */
  elapsed: number;
  lastFrame: number;
  route: PlanRoute;
  line: RideLine;
  avgMps: number;
  stops: RideStop[];
  passedIdx: number;
  limitM: number;
  heading: number;
  camBearing: number;
  camPitch: number;
  follow: boolean;
  speed: number;
  introUntil: number;
  camHoldUntil: number;
  lastPos: LngLat;
  lastS: number;
  prevView: ViewMode;
  pulseStop: { pos: LngLat; t0: number } | null;
  toastName: string | null;
  toastKind: string | null;
  toastUntil: number;
  lastHud: number;
  lastLineUpdate: number;
  lastAngled: boolean | null;
}

interface LiveEngine {
  watchId: number | null;
  line: RideLine;
  route: PlanRoute;
  distanceM: number;
  limitM: number;
  stops: RideStop[];
  follow: boolean;
  bearing: number;
  lastFix: { pos: LngLat; accuracy: number; heading: number | null; speed: number | null; t: number } | null;
  lastMovedPos: LngLat | null;
  lastMovedAt: number;
  offRoute: boolean;
  /** Readings in a row more than 60 m from the route. */
  offStreak: number;
  arrived: boolean;
  lastHudAt: number;
  lastLineUpdate: number;
  wakeLock: { release?: () => Promise<void> } | null;
  wakeLockSupported: boolean;
  /** Smooth marker movement: from the shown point to the next snapped point. */
  shownPos: LngLat | null;
  anim: { raf: number; from: LngLat; to: LngLat; t0: number; dur: number; accuracy: number } | null;
}

const OUTSIDE_MESSAGE =
  'Dhundh covers Delhi, Lucknow and Navi Mumbai (including Panvel). You’re outside these areas, so try the demo ride instead.';
const PERMISSION_MESSAGE =
  'Location is off for this site. Turn it on in your browser settings, or watch the demo ride instead.';
const NO_LOCATION_MESSAGE = "Can't get your location right now.";
const HTTPS_MESSAGE = 'Location needs HTTPS. Open this page over https:// to use your location, or watch the demo ride instead.';

/** True when the page is not a secure context (plain http on a LAN address). */
function needsHttps(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext === false;
}

/** True when the Screen Wake Lock API is available in this browser. */
function wakeLockAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
}

const TABS: { id: Tab; label: string; short: string }[] = [
  { id: 'planner', label: 'Planner', short: 'Planner' },
  { id: 'rider', label: 'Rider view', short: 'Rider' },
  { id: 'customer', label: 'Customer view', short: 'Customer' },
  { id: 'blind', label: 'Blind spots', short: 'Blind spots' },
  { id: 'delivery', label: 'For delivery apps', short: 'For apps' },
];

const PEEK_H = 204;
const PANEL_DEFAULT_W = 380;
const PANEL_MIN_W = 320;
const PANEL_STORAGE_KEY = 'dhundh.panelWidth';

function maxPanelWidth(): number {
  if (typeof window === 'undefined') return 960;
  return Math.max(PANEL_MIN_W, Math.round(window.innerWidth * 0.5));
}

function clampPanelWidth(w: number): number {
  return Math.max(PANEL_MIN_W, Math.min(maxPanelWidth(), Math.round(w)));
}

function readStoredPanelWidth(): number {
  try {
    const raw = window.localStorage.getItem(PANEL_STORAGE_KEY);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) ? clampPanelWidth(n) : PANEL_DEFAULT_W;
  } catch {
    return PANEL_DEFAULT_W;
  }
}

function storePanelWidth(w: number) {
  try {
    window.localStorage.setItem(PANEL_STORAGE_KEY, String(Math.round(w)));
  } catch {
    // storage may be blocked; the width still works for this session
  }
}

function snapHeight(snap: SheetSnap, vh: number): number {
  if (snap === 'peek') return PEEK_H;
  if (snap === 'half') return Math.round(vh * 0.54);
  return Math.round(vh * 0.9);
}

function defaultTrip(c: CityInfo): { pickup: FieldValue; drop: FieldValue } {
  const find = (name: string) => c.presets.find((p) => p.name === name) ?? c.presets[0];
  const p = find(c.default_trip.pickup);
  const d = find(c.default_trip.drop);
  return {
    pickup: { name: p.name, coord: [p.lon, p.lat] as LngLat },
    drop: { name: d.name, coord: [d.lon, d.lat] as LngLat },
  };
}

function midpoint(coords: LngLat[], fraction = 0.5): LngLat {
  const total = lineLength(coords);
  return pointAtDistance(coords, total * fraction);
}

function makePointMarkerEl(tone: 'pickup' | 'drop'): { el: HTMLDivElement; label: HTMLSpanElement } {
  const el = document.createElement('div');
  el.style.cssText = 'display:flex;align-items:center;gap:7px;cursor:grab';
  const dot = document.createElement('span');
  dot.style.cssText =
    tone === 'pickup'
      ? 'width:11px;height:11px;border-radius:50%;background:#7CC4F0;border:2px solid #0B1220;box-shadow:0 0 0 3px rgba(124,196,240,0.28);flex:none'
      : 'width:10px;height:10px;border-radius:2px;background:#D8EEFB;border:2px solid #0B1220;box-shadow:0 0 0 3px rgba(216,238,251,0.24);flex:none';
  const label = document.createElement('span');
  label.className = 'mono-label';
  label.style.cssText =
    'font-size:10px;padding:3px 6px;border-radius:5px;background:rgba(11,18,32,0.85);color:#F3F7FB;border:1px solid rgba(201,214,227,0.2);white-space:nowrap';
  el.append(dot, label);
  return { el, label };
}

function makeRouteLabelEl(color: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'mono-label';
  el.style.cssText = `pointer-events:none;font-size:10px;padding:3px 6px;border-radius:5px;background:rgba(11,18,32,0.88);color:${color};border:1px solid ${color}55;white-space:nowrap`;
  return el;
}

function placesFC(
  map: maplibregl.Map,
  places: PlanPlace[],
  closedId: string | null = null,
  highlightedId: string | null = null,
  selectedId: string | null = null,
) {
  return {
    type: 'FeatureCollection' as const,
    features: places.map((p, idx) => {
      const closed = closedId !== null && p.id === closedId;
      return {
        type: 'Feature' as const,
        properties: {
          id: p.id,
          name: placeLabel(p.name, p.kind),
          kind: p.kind,
          hoursConfirmed: p.hoursTagged247,
          closed,
          number: idx + 1,
          icon: ensurePlaceMarkerImage(map, p.kind, idx + 1, closed),
          highlighted: highlightedId === p.id || selectedId === p.id,
        },
        geometry: { type: 'Point' as const, coordinates: p.coord },
      };
    }),
  };
}

function otherPathsFC(paths: { letter: string; key: string; route: PlanRoute }[]) {
  return {
    type: 'FeatureCollection' as const,
    features: paths
      .filter((p) => p.route.geometry.length > 1)
      .map((p) => ({
        type: 'Feature' as const,
        properties: { letter: p.letter, key: p.key },
        geometry: { type: 'LineString' as const, coordinates: p.route.geometry },
      })),
  };
}

export default function AppPage() {
  const reduced = useReducedMotion();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const mode = searchParams.get('mode');

  const [cityList, setCityList] = useState<CityInfo[] | null>(null);
  const [citiesError, setCitiesError] = useState<ApiError | null>(null);
  const [citiesRetryTick, setCitiesRetryTick] = useState(0);
  const [cityId, setCityId] = useState<string>('');
  const [pickup, setPickup] = useState<FieldValue | null>(null);
  const [drop, setDrop] = useState<FieldValue | null>(null);
  const [gapSel, setGapSel] = useState<GapSelection>('fastest');
  const [plan, setPlan] = useState<AppPlan | null>(null);
  const [awsRegion, setAwsRegion] = useState<string | null>(null);
  const [samLocal, setSamLocal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  // B4: "Pretend it's closed" preview on the selected path (never changes the plan)
  const [closedPlaceId, setClosedPlaceId] = useState<string | null>(null);
  // place marker hover / click card
  const [highlightedPlaceId, setHighlightedPlaceId] = useState<string | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [cardPos, setCardPos] = useState<{ x: number; y: number } | null>(null);
  // C3: delivery-app rule tab. One plan serves every view: the rule is sent
  // with the main /plan call and the recommended route is selected from it.
  const [deliveryExtra, setDeliveryExtra] = useState(6);
  // True when the rider picked another route by hand in the Planner.
  const [chosenByHand, setChosenByHand] = useState(false);
  const [armed, setArmed] = useState<FieldKey | null>(null);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const [geoCanRetry, setGeoCanRetry] = useState(false);
  const [fogOn, setFogOn] = useState(true);
  const [parkingOn, setParkingOn] = useState(false);
  const [healthFeatures, setHealthFeatures] = useState<string[]>([]);
  const [reports, setReports] = useState<Record<string, WireReport>>({});
  const [reportsTick, setReportsTick] = useState(0);
  const [deliveryPause, setDeliveryPause] = useState(0);
  const [tab, setTab] = useState<Tab>('planner');
  const [collapsed, setCollapsed] = useState(false);
  const [sheet, setSheet] = useState<SheetSnap>('half');
  const [dragging, setDragging] = useState(false);
  const [vh, setVh] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 800));
  const [mapReady, setMapReady] = useState(false);
  const [mapPainted, setMapPainted] = useState(false);
  const [mapFailed, setMapFailed] = useState(false);
  const [panelW, setPanelW] = useState<number>(() => readStoredPanelWidth());
  const [panelDragging, setPanelDragging] = useState(false);
  const panelDragRef = useRef<{ startX: number; startW: number; width: number; pointerId: number } | null>(null);
  // Demo mode keeps the fixed 6:00 AM departure; every other trip departs now
  // in India time. nowMs ticks every 30 s while nobody is riding.
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [demoDepartureMin, setDemoDepartureMin] = useState(DEMO_DEPARTURE_MIN);
  const timeMode: TripTimeMode = mode === 'demo' ? 'demo' : 'live';
  const departureMin = timeMode === 'demo' ? demoDepartureMin : istMinutesOfDay(nowMs);
  const departureLabel =
    timeMode === 'demo'
      ? `Demo · departs ${formatClock12(departureMin)}`
      : `Depart now · ${formatClock12(departureMin)}`;

  // camera view (remembered for the page session only)
  const [viewMode, setViewMode] = useState<ViewMode>('top');
  const [tilt, setTilt] = useState(60);
  const [fitNonce, setFitNonce] = useState(0);

  // ride lifecycle (high-frequency numbers live in rideStore)
  const [rideActive, setRideActive] = useState(false);
  const [rideKind, setRideKind] = useState<'sim' | 'live' | null>(null);
  const [rideDelivered, setRideDelivered] = useState(false);
  const [ridePaused, setRidePaused] = useState(false);
  const [rideArrived, setRideArrived] = useState(false);
  const [rideFollow, setRideFollow] = useState(true);
  const [rideSpeed, setRideSpeed] = useState(8);
  const [rideLabel, setRideLabel] = useState('');
  const [rideDirections, setRideDirections] = useState<DirectionStep[]>([]);
  const [customerCardOpen, setCustomerCardOpen] = useState(true);

  // demo / live choice panel and live follow-mode status
  const [choiceDismissed, setChoiceDismissed] = useState(() => {
    try {
      return window.sessionStorage.getItem('dhundh.choiceDismissed') === '1';
    } catch {
      return false;
    }
  });
  const [liveStage, setLiveStage] = useState<'idle' | 'locating' | 'ready' | 'outside' | 'error'>('idle');
  const [liveMsg, setLiveMsg] = useState<string | null>(null);
  const [liveHud, setLiveHud] = useState<LiveHudState | null>(null);
  const [fogBandLimits, setFogBandLimits] = useState<FogBandLimits>(() => defaultFogBandLimits());
  const [conditions, setConditions] = useState<WireConditions | null | undefined>(undefined);

  const city = useMemo(() => cityList?.find((c) => c.id === cityId) ?? null, [cityList, cityId]);
  const parkingAvailable = Boolean(city?.definitions?.includes('P'));
  const definition: 'B' | 'P' = parkingOn && parkingAvailable ? 'P' : 'B';
  const reportsEnabled = healthFeatures.includes('reports');

  const mapRef = useRef<maplibregl.Map | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const cityRef = useRef<CityInfo | null>(null);
  cityRef.current = city;
  const planRef = useRef<AppPlan | null>(null);
  planRef.current = plan;
  const armedRef = useRef<FieldKey | null>(null);
  armedRef.current = armed;
  const gapSelRef = useRef<GapSelection>(gapSel);
  gapSelRef.current = gapSel;
  const cityListRef = useRef<CityInfo[] | null>(null);
  cityListRef.current = cityList;
  const reqSeq = useRef(0);
  const deliveryExtraRef = useRef(deliveryExtra);
  deliveryExtraRef.current = deliveryExtra;
  const chosenByHandRef = useRef(chosenByHand);
  chosenByHandRef.current = chosenByHand;
  // What the last plan was fetched for, so a rule change can select its recommended route.
  const planKeyRef = useRef('');
  // City, pickup, drop and definition of the plan on screen; when that changes,
  // the old plan is cleared so it is never shown under a new trip's names.
  const tripKeyRef = useRef('');
  // Set when the selection change comes from the rule, not from a hand pick.
  const autoSelRef = useRef(false);
  const blindStateRef = useRef(createBlindTileState());
  const clickHandlerRef = useRef<(ll: LngLat) => void>(() => {});
  const highlightRef = useRef<(id: string | null) => void>(() => {});
  highlightRef.current = setHighlightedPlaceId;
  const selectPlaceRef = useRef<(id: string | null) => void>(() => {});
  selectPlaceRef.current = setSelectedPlaceId;
  const placeHandlersRef = useRef(false);
  const markersRef = useRef<{
    pickup: { marker: maplibregl.Marker; label: HTMLSpanElement };
    drop: { marker: maplibregl.Marker; label: HTMLSpanElement };
  } | null>(null);
  const labelsRef = useRef<{
    fastest: { marker: maplibregl.Marker; el: HTMLDivElement };
    dhundh: { marker: maplibregl.Marker; el: HTMLDivElement };
    fastestGap: { marker: maplibregl.Marker; el: HTMLDivElement };
    dhundhGap: { marker: maplibregl.Marker; el: HTMLDivElement };
  } | null>(null);
  const otherLabelsRef = useRef<Map<string, { marker: maplibregl.Marker; el: HTMLDivElement }>>(new Map());
  const reportedCoordsRef = useRef<Record<string, { coord: LngLat; name: string | null }>>({});

  // ---- ride + camera refs -------------------------------------------------
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;
  const departureMinRef = useRef(departureMin);
  departureMinRef.current = departureMin;
  const viewModeRef = useRef<ViewMode>(viewMode);
  viewModeRef.current = viewMode;
  const tiltRef = useRef(tilt);
  tiltRef.current = tilt;
  const tabRef = useRef<Tab>(tab);
  tabRef.current = tab;
  const rideStoreRef = useRef<{ store: ReturnType<typeof createRideStore>['store']; set: (s: RideSnapshot) => void } | null>(
    null,
  );
  if (!rideStoreRef.current) rideStoreRef.current = createRideStore();
  const rideEngineRef = useRef<RideEngine | null>(null);
  const liveEngineRef = useRef<LiveEngine | null>(null);
  const cityIdRef = useRef(cityId);
  cityIdRef.current = cityId;
  const dropRef = useRef(drop);
  dropRef.current = drop;
  const modeAppliedRef = useRef('');
  // Signature of the Lucknow demo trip; any change to city, pickup or drop ends demo mode.
  const demoTripKeyRef = useRef('');
  // Set while the demo trip's state update is still waiting to render.
  const demoPendingRef = useRef(false);
  const rafRef = useRef(0);
  const rideTickRef = useRef<(now: number) => void>(() => {});
  const rideDragRef = useRef<() => void>(() => {});
  const endRideRef = useRef<() => void>(() => {});
  const viewKeyRef = useRef('');

  const idleBearing = useMemo(() => {
    if (pickup && drop) return bearingBetween(pickup.coord, drop.coord);
    if (plan) {
      const sel = selectRoute(plan, gapSel);
      const g = sel.route.geometry;
      if (g.length > 1) return bearingBetween(g[0], g[g.length - 1]);
    }
    return 0;
  }, [pickup, drop, plan, gapSel]);
  const idleBearingRef = useRef(idleBearing);
  idleBearingRef.current = idleBearing;

  // ---- health: only show the "on AWS Lambda" wording for a real AWS region --
  useEffect(() => {
    let alive = true;
    getHealth()
      .then((h) => {
        if (!alive) return;
        const isSamLocal = h.runtime === 'sam-local';
        setSamLocal(isSamLocal);
        setAwsRegion(isSamLocal ? null : isAwsRegion(h.region) ? h.region : null);
        setHealthFeatures(Array.isArray(h.features) ? h.features : []);
      })
      .catch(() => {
        if (!alive) return;
        setSamLocal(false);
        setAwsRegion(null);
        setHealthFeatures([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  // ---- cities -------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    setCitiesError(null);
    getCities()
      .then((list) => {
        if (!alive) return;
        setCityList(list);
        const first = list.find((c) => c.id === 'delhi') ?? list[0];
        if (first) {
          setCityId(first.id);
          const t = defaultTrip(first);
          setPickup(t.pickup);
          setDrop(t.drop);
        }
      })
      .catch((e) => {
        if (alive) setCitiesError(toApiError(e));
      });
    return () => {
      alive = false;
    };
  }, [citiesRetryTick]);

  const switchCity = useCallback((id: string) => {
    const found = cityListRef.current?.find((x) => x.id === id) ?? null;
    if (!found) return;
    setCityId(id);
    const t = defaultTrip(found);
    setPickup(t.pickup);
    setDrop(t.drop);
    setGapSel('fastest');
    setError(null);
    setGeoMsg(null);
    setArmed(null);
  }, []);

  // ---- planning (debounced 300 ms, all limits in one /plan reply) ----------
  useEffect(() => {
    if (!cityId || !pickup || !drop) {
      tripKeyRef.current = '';
      setPlan(null);
      setLoading(false);
      return;
    }
    // Check trip length before calling the API, with the same 8 km straight-line
    // rule the API uses, so the message appears instantly.
    const maxTripM = cityListRef.current?.find((c) => c.id === cityId)?.max_trip_m ?? MAX_TRIP_M;
    if (isTooFar(pickup.coord, drop.coord, maxTripM)) {
      setLoading(false);
      setPlan(null);
      setError(new ApiError('too_far', TOO_LONG_MESSAGE));
      return;
    }
    const tripKey = `${cityId}|${pickup.coord[0]},${pickup.coord[1]}|${drop.coord[0]},${drop.coord[1]}|${definition}`;
    if (tripKeyRef.current !== tripKey) {
      tripKeyRef.current = tripKey;
      setPlan(null);
      setLoading(true);
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const seq = ++reqSeq.current;
      setLoading(true);
      setError(null);
      try {
        const wire = await getPlan(
          cityId,
          { lat: pickup.coord[1], lon: pickup.coord[0] },
          { lat: drop.coord[1], lon: drop.coord[0] },
          definition,
          deliveryExtra,
          deliveryPause > 0 ? deliveryPause : undefined,
        );
        if (cancelled || seq !== reqSeq.current) return;
        const cName = cityListRef.current?.find((c) => c.id === cityId)?.name ?? '';
        const adapted = adaptPlan(wire, cName);
        const key = `${cityId}|${pickup.coord[0]},${pickup.coord[1]}|${drop.coord[0]},${drop.coord[1]}|${definition}|${retryTick}|${deliveryExtra}`;
        const changed = planKeyRef.current !== key;
        planKeyRef.current = key;
        setPlan(adapted);
        if (changed) {
          // The rule (or the trip) changed: select the route it recommends everywhere.
          autoSelRef.current = true;
          setGapSel(recommendedSelection(adapted, deliveryExtra));
          setChosenByHand(false);
          window.setTimeout(() => {
            autoSelRef.current = false;
          }, 80);
        }
      } catch (e) {
        if (cancelled || seq !== reqSeq.current) return;
        setError(toApiError(e));
      } finally {
        if (!cancelled && seq === reqSeq.current) setLoading(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [cityId, pickup, drop, retryTick, definition, deliveryExtra, deliveryPause]);

  // ---- airport visibility for "Match today's fog" (same cached /conditions call) ----
  const conditionsFeature = healthFeatures.includes('conditions');
  useEffect(() => {
    let alive = true;
    setConditions(undefined);
    if (!cityId || !conditionsFeature) {
      setConditions(null);
      return;
    }
    const load = () => {
      loadConditions(cityId).then((c) => {
        if (alive) setConditions(c);
      });
    };
    load();
    // refresh conditions every 10 minutes while the app is open
    const t = window.setInterval(load, CONDITIONS_REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [cityId, conditionsFeature]);

  // ---- rider reports: current reports for the city -------------------------
  useEffect(() => {
    if (!cityId || !reportsEnabled) {
      setReports({});
      return;
    }
    let alive = true;
    getReports(cityId)
      .then((list) => {
        if (!alive) return;
        const map: Record<string, WireReport> = {};
        for (const r of list) map[r.place_id] = r;
        setReports(map);
      })
      .catch(() => {
        if (alive) setReports({});
      });
    return () => {
      alive = false;
    };
  }, [cityId, reportsEnabled, reportsTick]);

  // remember coordinates of places seen in plans so a left-out place can be shown on the map
  useEffect(() => {
    if (!plan) return;
    const add = (places: PlanPlace[] | null | undefined) => {
      for (const p of places ?? []) {
        if (!reportedCoordsRef.current[p.id]) {
          reportedCoordsRef.current[p.id] = { coord: p.coord, name: p.name };
        }
      }
    };
    add(plan.fastest.places);
    for (const o of plan.options) add(o.places);
    for (const h of plan.helpRoutes) add(h.places);
    for (const b of plan.backupRoutes) add(b.places);
  }, [plan]);

  const onReportPlace = useCallback(
    async (place: { id: string; name: string | null; coord?: LngLat }, status: 'open' | 'closed' | 'no_entry') => {
      if (!cityId) return;
      if (place.coord) reportedCoordsRef.current[place.id] = { coord: place.coord, name: place.name };
      try {
        await postReport(cityId, place.id, status);
        clearPlanCache();
        setReportsTick((n) => n + 1);
        setRetryTick((n) => n + 1);
      } catch (e) {
        setError(toApiError(e));
      }
    },
    [cityId],
  );

  // turning parking on or off plans the same trip again and selects the default path
  const onParkingOn = useCallback((on: boolean) => {
    setParkingOn(on);
    setPlan(null);
    setGapSel('fastest');
    setError(null);
  }, []);

  // the closed-place preview resets when the path or the trip changes
  useEffect(() => {
    setClosedPlaceId(null);
  }, [plan, gapSel, cityId, pickup, drop]);

  // place highlight / card resets when the path, tab or trip changes
  useEffect(() => {
    setHighlightedPlaceId(null);
    setSelectedPlaceId(null);
  }, [plan, gapSel, cityId, pickup, drop, tab]);

  // B4 preview: longest gap when the chosen place is closed, from place_spans
  const selectedRoute = useMemo(() => (plan ? selectRoute(plan, gapSel) : null), [plan, gapSel]);
  const closedPreview = useMemo(() => {
    if (!selectedRoute || !closedPlaceId) return null;
    return closedPlaceGap(selectedRoute.route, closedPlaceId);
  }, [selectedRoute, closedPlaceId]);
  const previewGapGeometry = useMemo(() => {
    if (!selectedRoute || !closedPreview) return null;
    const geom = selectedRoute.route.geometry;
    const ratio = lineLength(geom) / Math.max(1, selectedRoute.route.distanceM);
    return sliceLine(geom, closedPreview.startM * ratio, closedPreview.endM * ratio);
  }, [selectedRoute, closedPreview]);

  // cold-start notice after 3 s
  useEffect(() => {
    if (!loading) {
      setSlow(false);
      return;
    }
    const t = window.setTimeout(() => setSlow(true), 3000);
    return () => {
      window.clearTimeout(t);
      setSlow(false);
    };
  }, [loading]);

  // ---- simulated ride engine ----------------------------------------------
  const pushRideSnapshot = (eng: RideEngine, now: number, sRoute: number, progress: number) => {
    const distanceM = Math.max(1, eng.route.distanceM);
    const s = Math.max(0, Math.min(distanceM, sRoute));
    const next = eng.stops[eng.passedIdx] ?? null;
    const remaining = Math.max(0, distanceM - s);
    const nextDist = next ? Math.max(0, next.atM - s) : null;
    const gapAhead = next ? Math.max(0, next.atM - s) : remaining;
    const arrived = eng.arrived;
    // Simulated ride: minutes left (and so the arrival time) update as it moves,
    // in demo time from 6:00 AM (or live time when started outside demo mode).
    const remainingMinExact = arrived ? 0 : Math.max(0, eng.route.minutes * (1 - progress));
    const snap: RideSnapshot = {
      nextStopDistM: nextDist !== null ? round10(nextDist) : null,
      nextStopName: arrived ? null : next ? next.name : null,
      nextStopKind: arrived ? null : next ? next.kind : null,
      gapAheadM: round10(gapAhead),
      limitM: eng.limitM,
      remainingM: round10(remaining),
      remainingMin: Math.round(remainingMinExact),
      progress,
      arrived,
      toast:
        !arrived && eng.toastName && now < eng.toastUntil
          ? `Passed: ${placeLabel(eng.toastName, eng.toastKind)}`
          : null,
      totalMinutes: Math.round(eng.route.minutes),
      longestGapM: eng.route.longestGapM,
      arrivalClock: formatClock12(departureMinRef.current + remainingMinExact),
      riderPos: eng.lastPos,
      alongM: Math.max(0, Math.min(eng.line.total, progress * eng.line.total)),
    };
    rideStoreRef.current?.set(snap);
  };

  const updateRideCamera = (eng: RideEngine, map: maplibregl.Map, pos: LngLat, dtMs: number, now: number) => {
    if (!eng.follow || now < eng.introUntil || now < eng.camHoldUntil) return;
    const angled = tabRef.current !== 'blind' && viewModeRef.current === 'angled';
    const hideHeavy = angled && tiltRef.current > 25;
    if (eng.lastAngled !== hideHeavy) {
      eng.lastAngled = hideHeavy;
      setAngledBaseLayers(map, hideHeavy);
    }
    const targetPitch = angled ? tiltRef.current : 0;
    const targetBearing = angled ? eng.heading : 0;
    const kPitch = 1 - Math.exp(-dtMs / 250);
    const kBearing = 1 - Math.exp(-dtMs / 350);
    eng.camPitch += (targetPitch - eng.camPitch) * kPitch;
    eng.camBearing = smoothAngle(eng.camBearing, targetBearing, kBearing);
    const h = map.getCanvas().clientHeight || 600;
    // Keep the rider below the directions card and map controls on phones.
    const padTop = angled ? Math.round(h * 0.3) : isMobileRef.current ? Math.round(h * 0.2) : 0;
    map.jumpTo({
      center: pos,
      pitch: eng.camPitch,
      bearing: eng.camBearing,
      padding: { top: padTop, bottom: 0, left: 0, right: 0 },
    });
  };

  const rideTick = (now: number) => {
    const eng = rideEngineRef.current;
    const map = mapRef.current;
    if (!eng || !eng.active || !map) return;
    const dtMs = Math.min(100, Math.max(0, now - eng.lastFrame));
    eng.lastFrame = now;

    if (!eng.paused && now >= eng.introUntil) {
      eng.elapsed += (dtMs / 1000) * eng.speed;
    }
    const distanceM = Math.max(1, eng.route.distanceM);
    const sRoute = Math.min(distanceM, eng.avgMps * eng.elapsed);
    const progress = sRoute / distanceM;
    const distLine = progress * eng.line.total;

    // paused and not moving: keep the loop alive without touching the map
    if (eng.paused && sRoute === eng.lastS && !eng.pulseStop) {
      rafRef.current = requestAnimationFrame(rideTickRef.current);
      return;
    }
    eng.lastS = sRoute;

    const pos = pointAt(eng.line, distLine);
    eng.lastPos = pos;
    const rawHeading = bearingAt(eng.line, distLine);
    if (dtMs > 0) eng.heading = smoothAngle(eng.heading, rawHeading, 1 - Math.exp(-dtMs / 220));

    // stops passed along the route: ember pulse + 2 s toast
    if (!eng.arrived) {
      while (eng.passedIdx < eng.stops.length && sRoute >= eng.stops[eng.passedIdx].atM && sRoute > 1) {
        const st = eng.stops[eng.passedIdx];
        eng.passedIdx += 1;
        const atLineM = (st.atM / distanceM) * eng.line.total;
        eng.pulseStop = { pos: pointAt(eng.line, atLineM), t0: now };
        eng.toastName = st.name;
        eng.toastKind = st.kind;
        eng.toastUntil = now + 2000;
      }
    }

    // rider dot + pulse + headlight cone share one GeoJSON source (one setData per frame)
    const riderSrc = map.getSource(RIDE_OVERLAY_IDS.rider) as maplibregl.GeoJSONSource | undefined;
    const pulse = reducedRef.current ? -1 : (now % 1600) / 1600;
    riderSrc?.setData({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { kind: 'rider', pulse }, geometry: { type: 'Point', coordinates: pos } },
        {
          type: 'Feature',
          properties: { kind: 'cone' },
          geometry: { type: 'Polygon', coordinates: [headlightCone(pos, eng.heading)] },
        },
      ],
    } as never);

    // the travelled / remaining split only needs to refresh ~12 times a second
    if (now - eng.lastLineUpdate >= 80 || progress >= 1) {
      eng.lastLineUpdate = now;
      const travSrc = map.getSource(RIDE_OVERLAY_IDS.travelled) as maplibregl.GeoJSONSource | undefined;
      const remSrc = map.getSource(RIDE_OVERLAY_IDS.remaining) as maplibregl.GeoJSONSource | undefined;
      travSrc?.setData(lineFC(sliceWithCum(eng.line, 0, distLine)) as never);
      remSrc?.setData(lineFC(sliceWithCum(eng.line, distLine, eng.line.total)) as never);
    }

    const spSrc = map.getSource(RIDE_OVERLAY_IDS.stopPulse) as maplibregl.GeoJSONSource | undefined;
    if (eng.pulseStop) {
      const t = (now - eng.pulseStop.t0) / 900;
      if (t >= 1) {
        eng.pulseStop = null;
        spSrc?.setData(emptyFC() as never);
      } else {
        spSrc?.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { t },
              geometry: { type: 'Point', coordinates: eng.pulseStop.pos },
            },
          ],
        } as never);
      }
    }

    updateRideCamera(eng, map, pos, dtMs, now);

    if (!eng.arrived && sRoute >= distanceM - 0.01) {
      eng.arrived = true;
      setRideArrived(true);
      pushRideSnapshot(eng, now, distanceM, 1);
      rafRef.current = 0;
      return;
    }

    if (now - eng.lastHud >= 250) {
      eng.lastHud = now;
      pushRideSnapshot(eng, now, sRoute, progress);
    }

    rafRef.current = requestAnimationFrame(rideTickRef.current);
  };
  rideTickRef.current = rideTick;

  const endRide = () => {
    const eng = rideEngineRef.current;
    const live = liveEngineRef.current;
    const map = mapRef.current;
    const wasActive = Boolean(eng?.active || live);
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (live) {
      if (live.anim) {
        cancelAnimationFrame(live.anim.raf);
        live.anim = null;
      }
      if (live.watchId !== null) {
        try {
          navigator.geolocation.clearWatch(live.watchId);
        } catch {
          // watching already stopped
        }
        live.watchId = null;
      }
      try {
        void live.wakeLock?.release?.();
      } catch {
        // wake lock already released
      }
      live.wakeLock = null;
      liveEngineRef.current = null;
    }
    setLiveHud(null);
    const prevView = eng?.prevView ?? viewModeRef.current;
    if (eng) eng.active = false;
    rideEngineRef.current = null;
    if (wasActive) setRideDelivered(true);
    setRideKind(null);
    if (map) {
      for (const id of Object.values(RIDE_OVERLAY_IDS)) {
        (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(emptyFC() as never);
      }
      setRideOverlayVisible(map, false);
      setAngledBaseLayers(map, false);
    }
    // make the idle camera effect skip this transition; the fit effect frames both routes
    viewKeyRef.current = `${tabRef.current}|${prevView}|${tiltRef.current}`;
    setRideActive(false);
    setRidePaused(false);
    setRideArrived(false);
    setRideFollow(true);
    setRideLabel('');
    setRideDirections([]);
    setViewMode(prevView);
    viewModeRef.current = prevView;
    if (isMobileRef.current) setSheet('half');
    else setCollapsed(false);
    setFitNonce((n) => n + 1);
  };
  endRideRef.current = endRide;

  // ---- demo trip, live mode and follow mode -------------------------------
  const applyDemoTrip = useCallback(() => {
    const list = cityListRef.current ?? [];
    const lk = list.find((c) => c.id === 'lucknow') ?? list[0];
    if (!lk) return;
    const t = defaultTrip(lk);
    demoTripKeyRef.current = `${lk.id}|${t.pickup.coord[0]},${t.pickup.coord[1]}|${t.drop.coord[0]},${t.drop.coord[1]}`;
    demoPendingRef.current = true;
    setCityId(lk.id);
    setPickup(t.pickup);
    setDrop(t.drop);
    setGapSel('fastest');
    setError(null);
    setGeoMsg(null);
    setArmed(null);
    setLiveStage('idle');
    setLiveMsg(null);
  }, []);

  const dismissChoice = useCallback(() => {
    setChoiceDismissed(true);
    try {
      window.sessionStorage.setItem('dhundh.choiceDismissed', '1');
    } catch {
      // storage may be blocked; the panel still closes for this session
    }
  }, []);

  useEffect(() => {
    if (!cityList) return;
    if (mode === 'demo') {
      if (modeAppliedRef.current !== 'demo') {
        modeAppliedRef.current = 'demo';
        setDemoDepartureMin(DEMO_DEPARTURE_MIN);
        applyDemoTrip();
        dismissChoice();
      }
    } else if (mode === 'live') {
      modeAppliedRef.current = 'live';
    } else if (mode === 'choose') {
      modeAppliedRef.current = 'choose';
    } else {
      modeAppliedRef.current = '';
    }
  }, [mode, cityList, applyDemoTrip, dismissChoice]);

  // Changing the city, pickup or drop leaves demo mode, so live fog works.
  useEffect(() => {
    if (mode !== 'demo' || !demoTripKeyRef.current) return;
    const sig =
      pickup && drop
        ? `${cityId}|${pickup.coord[0]},${pickup.coord[1]}|${drop.coord[0]},${drop.coord[1]}`
        : '';
    if (sig === demoTripKeyRef.current) {
      demoPendingRef.current = false;
      return;
    }
    // Wait for the demo trip state to render once before treating a difference as a user change.
    if (demoPendingRef.current) return;
    demoTripKeyRef.current = '';
    navigate('/app', { replace: true });
  }, [mode, cityId, pickup, drop, navigate]);

  // Live time: refresh the departure every 30 s while nobody is riding, and
  // immediately when the mode or ride state changes.
  useEffect(() => {
    setNowMs(Date.now());
    if (timeMode === 'demo' || rideActive) return;
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, [timeMode, rideActive]);

  const goDemo = () => {
    dismissChoice();
    setDemoDepartureMin(DEMO_DEPARTURE_MIN);
    navigate('/app?mode=demo', { replace: true });
    applyDemoTrip();
  };

  const liveLocate = useCallback(() => {
    setLiveMsg(null);
    setGeoMsg(null);
    if (!cityListRef.current || cityListRef.current.length === 0) {
      setLiveStage('error');
      setLiveMsg('Still loading the city list. Try again in a moment.');
      return;
    }
    if (needsHttps()) {
      setLiveStage('error');
      setLiveMsg(HTTPS_MESSAGE);
      return;
    }
    if (!('geolocation' in navigator)) {
      setLiveStage('error');
      setLiveMsg(NO_LOCATION_MESSAGE);
      return;
    }
    setLiveStage('locating');
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoBusy(false);
        const coord: LngLat = [roundCoord(pos.coords.longitude, 5), roundCoord(pos.coords.latitude, 5)];
        const list = cityListRef.current ?? [];
        const inside = list.find((c) => insideBbox(coord, c.bbox));
        if (!inside) {
          setLiveStage('outside');
          setLiveMsg(OUTSIDE_MESSAGE);
          return;
        }
        const accuracy = Math.round(pos.coords.accuracy);
        setCityId(inside.id);
        setPickup({ name: 'Your location', coord });
        setDrop(null);
        setGapSel('fastest');
        setError(null);
        setArmed(null);
        setLiveStage('ready');
        setGeoMsg(
          accuracy > 150
            ? `Pickup set to your location (accurate to about ${accuracy} m). Search for a drop.`
            : 'Pickup set to your location. Search for a drop.',
        );
        dismissChoice();
      },
      (err) => {
        setGeoBusy(false);
        setLiveStage('error');
        if (err.code === 1) setLiveMsg(PERMISSION_MESSAGE);
        else setLiveMsg(NO_LOCATION_MESSAGE);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }, [dismissChoice]);

  const requestWakeLock = useCallback((eng: LiveEngine) => {
    if (!wakeLockAvailable()) return;
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: string) => Promise<{ release?: () => Promise<void> }> };
      };
      nav.wakeLock
        ?.request('screen')
        .then((lock) => {
          if (liveEngineRef.current === eng) eng.wakeLock = lock;
          else void lock.release?.();
        })
        .catch(() => {});
    } catch {
      // wake lock is optional
    }
  }, []);

  useEffect(() => {
    const onVis = () => {
      const eng = liveEngineRef.current;
      if (!document.hidden && eng && !eng.wakeLock) requestWakeLock(eng);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [requestWakeLock]);

  // A live ride never leaks a location watcher: stop when the page is left or
  // the component unmounts.
  useEffect(() => {
    const stopWatching = () => {
      const live = liveEngineRef.current;
      if (!live) return;
      if (live.anim) {
        cancelAnimationFrame(live.anim.raf);
        live.anim = null;
      }
      if (live.watchId !== null) {
        try {
          navigator.geolocation.clearWatch(live.watchId);
        } catch {
          // already stopped
        }
        live.watchId = null;
      }
      try {
        void live.wakeLock?.release?.();
      } catch {
        // already released
      }
      live.wakeLock = null;
    };
    window.addEventListener('pagehide', stopWatching);
    window.addEventListener('beforeunload', stopWatching);
    return () => {
      window.removeEventListener('pagehide', stopWatching);
      window.removeEventListener('beforeunload', stopWatching);
      stopWatching();
    };
  }, []);

  const drawLiveRider = (map: maplibregl.Map, pos: LngLat, accuracy: number) => {
    const riderSrc = map.getSource(RIDE_OVERLAY_IDS.rider) as maplibregl.GeoJSONSource | undefined;
    const accRadius = Math.max(5, Math.min(accuracy, 500));
    riderSrc?.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { kind: 'accuracy' },
          geometry: { type: 'Polygon', coordinates: [accuracyCircle(pos, accRadius)] },
        },
        { type: 'Feature', properties: { kind: 'rider', pulse: -1 }, geometry: { type: 'Point', coordinates: pos } },
      ],
    } as never);
  };

  /** Move the live rider marker smoothly from where it is shown to the new snapped point. */
  const animateLiveRider = (live: LiveEngine, map: maplibregl.Map, target: LngLat, accuracy: number) => {
    const from = live.shownPos ?? target;
    if (live.anim) cancelAnimationFrame(live.anim.raf);
    const dur = reducedRef.current ? 0 : 900;
    const t0 = performance.now();
    if (dur <= 0) {
      live.shownPos = target;
      drawLiveRider(map, target, accuracy);
      return;
    }
    const step = (now: number) => {
      if (liveEngineRef.current !== live) {
        live.anim = null;
        return;
      }
      const t = Math.min(1, Math.max(0, (now - t0) / dur));
      const e = 1 - (1 - t) ** 3;
      const pos: LngLat = [from[0] + (target[0] - from[0]) * e, from[1] + (target[1] - from[1]) * e];
      live.shownPos = pos;
      drawLiveRider(map, pos, accuracy);
      if (t < 1) {
        if (live.anim) live.anim.raf = requestAnimationFrame(step);
      } else {
        live.shownPos = target;
        live.anim = null;
        drawLiveRider(map, target, accuracy);
      }
    };
    live.anim = { raf: requestAnimationFrame(step), from, to: target, t0, dur, accuracy };
  };

  const handleLivePosition = (pos: GeolocationPosition) => {
    const live = liveEngineRef.current;
    const map = mapRef.current;
    if (!live || !map) return;
    const now = performance.now();
    const coord: LngLat = [pos.coords.longitude, pos.coords.latitude];
    const accuracy = Number.isFinite(pos.coords.accuracy) ? Math.max(0, pos.coords.accuracy) : 50;
    const heading =
      typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading) ? pos.coords.heading : null;
    let speed: number | null =
      typeof pos.coords.speed === 'number' && Number.isFinite(pos.coords.speed) ? pos.coords.speed : null;
    if (speed === null && live.lastFix) {
      const dt = (now - live.lastFix.t) / 1000;
      if (dt > 0.2) speed = haversine(live.lastFix.pos, coord) / dt;
    }
    live.lastFix = { pos: coord, accuracy, heading, speed, t: now };

    if (!live.lastMovedPos || haversine(live.lastMovedPos, coord) > 4) {
      live.lastMovedPos = coord;
      live.lastMovedAt = now;
    }

    const proj = projectOnRoute(live.line, coord);
    const snapped = proj.point;
    const alongM = Math.max(0, Math.min(live.line.total, proj.alongM));
    const progress = live.line.total > 0 ? Math.max(0, Math.min(1, alongM / live.line.total)) : 0;
    // Distance left along the route (not straight-line) and minutes left from
    // the route's own speed model for the remaining part.
    const remainingM = remainingAlongRoute(live.line, alongM);
    const remainingMinExact = live.arrived ? 0 : minutesForDistance(live.route.minutes, remainingM, live.line.total);
    const remainingMin = live.arrived ? 0 : Math.max(0, Math.round(remainingMinExact));

    // Off route: more than 60 m from the route for 3 readings in a row.
    const streak = offRouteStreak(live.offStreak, proj.distanceM, accuracy);
    live.offStreak = streak.streak;
    live.offRoute = streak.offRoute;

    // Arrival: within 40 m of the drop. Stop watching and release the wake lock.
    const dropCoord = live.route.geometry[live.route.geometry.length - 1];
    const distToDrop = haversine(coord, dropCoord);
    if (!live.arrived && arrivedAtDrop(distToDrop, remainingM)) {
      live.arrived = true;
      setRideArrived(true);
      if (live.watchId !== null) {
        try {
          navigator.geolocation.clearWatch(live.watchId);
        } catch {
          // already cleared
        }
        live.watchId = null;
      }
      try {
        void live.wakeLock?.release?.();
      } catch {
        // already released
      }
      live.wakeLock = null;
    }

    // Arriving h:mm PM = current India time + minutes left.
    const arrivalClock = formatClock12(istMinutesOfDay(Date.now()) + remainingMinExact);
    const next = live.arrived ? null : (live.stops.find((s) => s.atM > proj.alongM + 5) ?? null);
    const nextDist = next ? Math.max(0, next.atM - proj.alongM) : null;

    // rider dot moves smoothly to the snapped point, with the accuracy circle
    animateLiveRider(live, map, snapped, accuracy);

    if (now - live.lastLineUpdate >= 250 || live.arrived) {
      live.lastLineUpdate = now;
      const travSrc = map.getSource(RIDE_OVERLAY_IDS.travelled) as maplibregl.GeoJSONSource | undefined;
      const remSrc = map.getSource(RIDE_OVERLAY_IDS.remaining) as maplibregl.GeoJSONSource | undefined;
      travSrc?.setData(lineFC(sliceWithCum(live.line, 0, alongM)) as never);
      remSrc?.setData(lineFC(sliceWithCum(live.line, alongM, live.line.total)) as never);
    }

    const headingReliable = isHeadingReliable(heading, speed, accuracy);
    if (headingReliable && heading !== null) {
      live.bearing = smoothAngle(live.bearing, heading, 0.35);
    }
    if (live.follow) {
      // the map follows the rider to the snapped point; a drag stops following.
      // On phones the rider sits below the directions card and map controls.
      const h = map.getCanvas().clientHeight || 600;
      const padTop = isMobileRef.current ? Math.round(h * 0.35) : 0;
      map.easeTo({
        center: snapped,
        zoom: Math.max(map.getZoom(), 16.2),
        pitch: 0,
        bearing: live.bearing,
        duration: reducedRef.current ? 0 : 900,
        padding: { top: padTop, bottom: 0, left: 0, right: 0 },
      });
    }

    rideStoreRef.current?.set({
      nextStopDistM: nextDist !== null ? round10(nextDist) : null,
      nextStopName: live.arrived ? null : next ? next.name : null,
      nextStopKind: live.arrived ? null : next ? next.kind : null,
      gapAheadM: round10(nextDist !== null ? nextDist : remainingM),
      limitM: live.limitM,
      remainingM: round10(remainingM),
      remainingMin,
      progress,
      arrived: live.arrived,
      toast: null,
      totalMinutes: Math.round(live.route.minutes),
      longestGapM: live.route.longestGapM,
      arrivalClock,
      riderPos: snapped,
      alongM,
    });

    if (now - live.lastHudAt >= 400 || live.arrived) {
      live.lastHudAt = now;
      const outside = !(cityListRef.current ?? []).some((c) => insideBbox(coord, c.bbox));
      setLiveHud({
        accuracyM: accuracy,
        follow: live.follow,
        offRoute: live.offRoute && !live.arrived,
        arrived: live.arrived,
        message: outside ? OUTSIDE_MESSAGE : null,
        wakeLockSupported: live.wakeLockSupported,
      });
    }
  };

  const handleLiveError = (err: GeolocationPositionError) => {
    const live = liveEngineRef.current;
    if (!live) return;
    if (err.code === 1) {
      // Permission denied: end the ride and show the message with a way out.
      if (live.anim) {
        cancelAnimationFrame(live.anim.raf);
        live.anim = null;
      }
      if (live.watchId !== null) {
        try {
          navigator.geolocation.clearWatch(live.watchId);
        } catch {
          // already cleared
        }
        live.watchId = null;
      }
      try {
        void live.wakeLock?.release?.();
      } catch {
        // already released
      }
      live.wakeLock = null;
      liveEngineRef.current = null;
      const map = mapRef.current;
      if (map) {
        for (const id of Object.values(RIDE_OVERLAY_IDS)) {
          (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(emptyFC() as never);
        }
        setRideOverlayVisible(map, false);
      }
      setRideActive(false);
      setRideKind(null);
      setRideArrived(false);
      setRideDirections([]);
      setLiveHud(null);
      setLiveStage('error');
      setLiveMsg(PERMISSION_MESSAGE);
      if (!isMobileRef.current) setCollapsed(false);
      setFitNonce((n) => n + 1);
      return;
    }
    // Timeout or unavailable: calm message, with a Try again button in the HUD.
    setLiveHud((h) => (h ? { ...h, message: NO_LOCATION_MESSAGE } : h));
  };

  const retryLiveWatch = () => {
    const live = liveEngineRef.current;
    if (!live) return;
    if (needsHttps()) {
      setLiveHud((h) => (h ? { ...h, message: HTTPS_MESSAGE } : h));
      return;
    }
    if (live.watchId !== null) {
      try {
        navigator.geolocation.clearWatch(live.watchId);
      } catch {
        // already cleared
      }
      live.watchId = null;
    }
    try {
      live.watchId = navigator.geolocation.watchPosition(
        (pos) => handleLivePosition(pos),
        (err) => handleLiveError(err),
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
      );
      setLiveHud((h) => (h ? { ...h, message: 'Looking for your location…' } : h));
    } catch {
      setLiveHud((h) => (h ? { ...h, message: NO_LOCATION_MESSAGE } : h));
    }
  };

  const startLiveRide = () => {
    const map = mapRef.current;
    const p = planRef.current;
    if (!map || !p) return;
    if (needsHttps()) {
      setLiveStage('error');
      setLiveMsg(HTTPS_MESSAGE);
      return;
    }
    if (!('geolocation' in navigator)) {
      setLiveStage('error');
      setLiveMsg(NO_LOCATION_MESSAGE);
      return;
    }
    const sel = selectRoute(p, gapSelRef.current);
    if (sel.route.geometry.length < 2) return;
    const line = buildRideLine(sel.route.geometry);
    if (line.total <= 0) return;

    if (rideEngineRef.current?.active) endRideRef.current();
    const stops: RideStop[] = [...sel.route.stopsAlong]
      .sort((a, b) => a.atM - b.atM)
      .map((s) => ({ atM: s.atM, name: s.name, kind: s.kind }));
    const feasibleLimits = p.options.filter((o) => o.feasible).map((o) => o.limitM);
    const limitM =
      sel.limitM ?? (sel.isHelp ? 0 : feasibleLimits.length ? Math.min(...feasibleLimits) : sel.route.longestGapM);
    const selPath = pathForSelection(buildPaths(p), gapSelRef.current);
    const pathName =
      (sel.isHelp || sel.isBackup) && selPath ? `Path ${selPath.letter}` : sel.isFastest ? 'Fastest' : 'Dhundh';
    const eng: LiveEngine = {
      watchId: null,
      line,
      route: sel.route,
      distanceM: Math.max(1, sel.route.distanceM),
      limitM,
      stops,
      follow: true,
      bearing: 0,
      lastFix: null,
      lastMovedPos: null,
      lastMovedAt: performance.now(),
      offRoute: false,
      offStreak: 0,
      arrived: false,
      lastHudAt: 0,
      lastLineUpdate: 0,
      wakeLock: null,
      wakeLockSupported: wakeLockAvailable(),
      shownPos: null,
      anim: null,
    };
    liveEngineRef.current = eng;
    setViewMode('top');
    viewModeRef.current = 'top';
    if (isMobileRef.current) setSheet('peek');
    else setCollapsed(true);
    addRideOverlayLayers(map);
    setRideOverlayVisible(map, tabRef.current !== 'blind');
    setAngledBaseLayers(map, false);
    setRideKind('live');
    setRideActive(true);
    setRideDelivered(false);
    setRidePaused(false);
    setRideArrived(false);
    setRideFollow(true);
    setRideLabel(`Live ride · ${pathName} · ${sel.route.distanceKm.toFixed(1)} km · ${formatMinutes(sel.route.minutes)}`);
    setLiveHud({
      accuracyM: 0,
      follow: true,
      offRoute: false,
      arrived: false,
      message: 'Waiting for your location…',
      wakeLockSupported: wakeLockAvailable(),
    });
    rideStoreRef.current?.set({
      nextStopDistM: null,
      nextStopName: stops[0]?.name ?? null,
      nextStopKind: stops[0]?.kind ?? null,
      gapAheadM: round10(sel.route.distanceM),
      limitM,
      remainingM: round10(sel.route.distanceM),
      remainingMin: Math.round(sel.route.minutes),
      progress: 0,
      arrived: false,
      toast: null,
      totalMinutes: Math.round(sel.route.minutes),
      longestGapM: sel.route.longestGapM,
      arrivalClock: formatClock12(istMinutesOfDay(Date.now()) + sel.route.minutes),
      riderPos: sel.route.geometry[0] ?? null,
      alongM: 0,
    });
    setRideDirections(
      buildDirections({
        coords: sel.route.geometry,
        dropName: dropRef.current?.name ?? null,
        roadNames: sel.route.roadNames,
      }),
    );
    requestWakeLock(eng);
    try {
      eng.watchId = navigator.geolocation.watchPosition(
        (pos) => handleLivePosition(pos),
        (err) => handleLiveError(err),
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 },
      );
    } catch {
      setLiveHud((h) => (h ? { ...h, message: NO_LOCATION_MESSAGE } : h));
    }
  };

  const replanFromHere = () => {
    const live = liveEngineRef.current;
    const fix = live?.lastFix;
    if (!fix) return;
    const coord: LngLat = [roundCoord(fix.pos[0], 5), roundCoord(fix.pos[1], 5)];
    const list = cityListRef.current ?? [];
    const inside = list.find((c) => insideBbox(coord, c.bbox));
    if (!inside) {
      setLiveMsg(OUTSIDE_MESSAGE);
      setLiveStage('outside');
      return;
    }
    const oldDrop = dropRef.current;
    endRideRef.current();
    setRideDelivered(false);
    setCityId(inside.id);
    setPickup({ name: 'Current location', coord });
    if (!oldDrop) {
      const t = defaultTrip(inside);
      setDrop(t.drop);
    }
    setGapSel('fastest');
    setError(null);
    setArmed(null);
    setGeoMsg('Planned again from where you stopped.');
    setFitNonce((n) => n + 1);
  };

  const startRide = () => {
    const map = mapRef.current;
    const p = planRef.current;
    if (!map || !p) return;
    const sel = selectRoute(p, gapSelRef.current);
    if (sel.route.geometry.length < 2) return;
    const line = buildRideLine(sel.route.geometry);
    if (line.total <= 0) return;

    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    const prevView = rideEngineRef.current?.prevView ?? viewModeRef.current;
    const distanceM = Math.max(1, sel.route.distanceM);
    const avgMps = distanceM / Math.max(1, sel.route.minutes * 60);
    const stops: RideStop[] = [...sel.route.stopsAlong]
      .sort((a, b) => a.atM - b.atM)
      .map((s) => ({ atM: s.atM, name: s.name, kind: s.kind }));
    const feasibleLimits = p.options.filter((o) => o.feasible).map((o) => o.limitM);
    const limitM = sel.limitM ?? (sel.isHelp ? 0 : feasibleLimits.length ? Math.min(...feasibleLimits) : sel.route.longestGapM);
    const selPath = pathForSelection(buildPaths(p), gapSelRef.current);
    const pathName =
      (sel.isHelp || sel.isBackup) && selPath ? `Path ${selPath.letter}` : sel.isFastest ? 'Fastest' : 'Dhundh';
    const startPos = pointAt(line, 0);
    const heading0 = bearingAt(line, 0);
    const now = performance.now();
    const reducedNow = reducedRef.current;
    const dur = reducedNow ? 0 : 800;

    const eng: RideEngine = {
      active: true,
      paused: false,
      arrived: false,
      elapsed: 0,
      lastFrame: now,
      route: sel.route,
      line,
      avgMps,
      stops,
      passedIdx: 0,
      limitM,
      heading: heading0,
      camBearing: heading0,
      camPitch: tiltRef.current,
      follow: true,
      speed: 8,
      introUntil: now + dur,
      camHoldUntil: 0,
      lastPos: startPos,
      lastS: -1,
      prevView,
      pulseStop: null,
      toastName: null,
      toastKind: null,
      toastUntil: 0,
      lastHud: 0,
      lastLineUpdate: 0,
      lastAngled: null,
    };
    rideEngineRef.current = eng;

    // camera: fly to the start at zoom ~16.5, pitched along the heading
    const h = map.getCanvas().clientHeight || 600;
    const padTop = Math.round(h * 0.3);
    const cam = {
      center: startPos,
      zoom: 16.5,
      pitch: tiltRef.current,
      bearing: heading0,
      padding: { top: padTop, bottom: 0, left: 0, right: 0 },
    };
    if (dur > 0) map.easeTo({ ...cam, duration: dur });
    else map.jumpTo(cam);
    setAngledBaseLayers(map, tiltRef.current > 25);

    // switch to Angled, collapse the panel to its rail / peek
    setViewMode('angled');
    viewModeRef.current = 'angled';
    if (isMobileRef.current) setSheet('peek');
    else setCollapsed(true);

    addRideOverlayLayers(map);
    setRideOverlayVisible(map, tabRef.current !== 'blind');

    setRideActive(true);
    setRideKind('sim');
    setRideDelivered(false);
    setRidePaused(false);
    setRideArrived(false);
    setRideFollow(true);
    setRideSpeed(8);
    setCustomerCardOpen(true);
    setRideLabel(
      `Riding: ${pathName} · ${sel.route.distanceKm.toFixed(1)} km · ${formatMinutes(sel.route.minutes)}`,
    );
    setRideDirections(
      buildDirections({
        coords: sel.route.geometry,
        dropName: dropRef.current?.name ?? null,
        roadNames: sel.route.roadNames,
      }),
    );
    pushRideSnapshot(eng, now, 0, 0);
    rafRef.current = requestAnimationFrame(rideTickRef.current);
  };

  const togglePause = () => {
    const eng = rideEngineRef.current;
    if (!eng) return;
    eng.paused = !eng.paused;
    setRidePaused(eng.paused);
  };

  const changeSpeed = (s: number) => {
    const eng = rideEngineRef.current;
    if (eng) eng.speed = s;
    setRideSpeed(s);
  };

  const recentreRide = () => {
    const live = liveEngineRef.current;
    const map = mapRef.current;
    if (live && map) {
      live.follow = true;
      setRideFollow(true);
      const fix = live.lastFix;
      if (fix) {
        const h = map.getCanvas().clientHeight || 600;
        const padTop = isMobileRef.current ? Math.round(h * 0.35) : 0;
        map.easeTo({
          center: fix.pos,
          zoom: 16.2,
          pitch: 0,
          bearing: live.bearing,
          duration: reducedRef.current ? 0 : 500,
          padding: { top: padTop, bottom: 0, left: 0, right: 0 },
        });
      }
      setLiveHud((h) => (h ? { ...h, follow: true } : h));
      return;
    }
    const eng = rideEngineRef.current;
    if (!eng || !map) return;
    eng.follow = true;
    setRideFollow(true);
    const angled = tabRef.current !== 'blind' && viewModeRef.current === 'angled';
    const h = map.getCanvas().clientHeight || 600;
    const padTop = angled ? Math.round(h * 0.3) : 0;
    const pitch = angled ? tiltRef.current : 0;
    const bearing = angled ? eng.heading : 0;
    const cam = {
      center: eng.lastPos,
      zoom: 16.5,
      pitch,
      bearing,
      padding: { top: padTop, bottom: 0, left: 0, right: 0 },
    };
    const dur = reducedRef.current ? 0 : 500;
    if (dur > 0) map.easeTo({ ...cam, duration: dur });
    else map.jumpTo(cam);
    eng.camPitch = pitch;
    eng.camBearing = bearing;
    eng.camHoldUntil = performance.now() + dur;
  };

  const resetNorth = () => {
    setViewMode('top');
    viewModeRef.current = 'top';
    const map = mapRef.current;
    if (!map) return;
    if (rideEngineRef.current?.active) return; // the ride loop eases to north-up
    if (tabRef.current === 'blind') return;
    setAngledBaseLayers(map, false);
    map.easeTo({ pitch: 0, bearing: 0, duration: reduced ? 0 : 800 });
  };

  const overview = () => {
    if (rideEngineRef.current?.active) {
      recentreRide();
      return;
    }
    setFitNonce((n) => n + 1);
  };

  rideDragRef.current = () => {
    const live = liveEngineRef.current;
    if (live && live.follow) {
      live.follow = false;
      setRideFollow(false);
      setLiveHud((h) => (h ? { ...h, follow: false } : h));
      mapRef.current?.stop();
    }
    const eng = rideEngineRef.current;
    if (eng && eng.active && eng.follow) {
      eng.follow = false;
      setRideFollow(false);
    }
  };

  // changing the city, pickup or drop mid-ride ends the ride first. A route
  // change picked by hand also ends it; a change selected by the company rule
  // does not touch a ride that has already started (the rule is for new orders).
  useEffect(() => {
    if (autoSelRef.current) {
      autoSelRef.current = false;
      return;
    }
    if (rideEngineRef.current?.active || liveEngineRef.current) endRideRef.current();
    setRideDelivered(false);
  }, [gapSel, cityId, pickup, drop]);

  // ---- map ready, click-to-set, markers, labels ---------------------------
  clickHandlerRef.current = (ll: LngLat) => {
    const f = armedRef.current;
    const c = cityRef.current;
    if (!f || !c) return;
    const coord: LngLat = [roundCoord(ll[0], 6), roundCoord(ll[1], 6)];
    const val: FieldValue = { name: labelForCoord(coord, c.presets), coord };
    if (f === 'pickup') setPickup(val);
    else setDrop(val);
    setArmed(null);
  };

  const handleMapReady = useCallback((map: maplibregl.Map) => {
    mapRef.current = map;
    warmPlaceMarkerImages(map);
    map.on('click', (e) => {
      // a click on a place marker opens its card, not a pickup/drop
      if (map.getLayer('selected-places-symbol')) {
        const hit = map.queryRenderedFeatures(e.point, { layers: ['selected-places-symbol'] });
        if (hit.length > 0) return;
      }
      setSelectedPlaceId(null);
      clickHandlerRef.current([e.lngLat.lng, e.lngLat.lat]);
    });
    map.on('dragstart', () => rideDragRef.current());
    setMapReady(true);
  }, []);

  // marker + label DOM objects are created once per map
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (!markersRef.current) {
      const p = makePointMarkerEl('pickup');
      const d = makePointMarkerEl('drop');
      const pm = new maplibregl.Marker({ element: p.el, anchor: 'left', draggable: true })
        .setLngLat([0, 0])
        .addTo(map);
      const dm = new maplibregl.Marker({ element: d.el, anchor: 'left', draggable: true })
        .setLngLat([0, 0])
        .addTo(map);
      const fromMarker = (ll: maplibregl.LngLat): FieldValue | null => {
        const c = cityRef.current;
        if (!c) return null;
        const coord: LngLat = [roundCoord(ll.lng, 6), roundCoord(ll.lat, 6)];
        return { name: labelForCoord(coord, c.presets), coord };
      };
      pm.on('dragend', () => {
        const v = fromMarker(pm.getLngLat());
        if (v) setPickup(v);
      });
      dm.on('dragend', () => {
        const v = fromMarker(dm.getLngLat());
        if (v) setDrop(v);
      });
      markersRef.current = {
        pickup: { marker: pm, label: p.label },
        drop: { marker: dm, label: d.label },
      };
    }
    if (!labelsRef.current) {
      const mk = (color: string) => {
        const el = makeRouteLabelEl(color);
        const marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([0, 0]).addTo(map);
        return { marker, el };
      };
      labelsRef.current = {
        fastest: mk(COLORS.mist),
        dhundh: mk(COLORS.sky),
        fastestGap: mk(COLORS.gap),
        dhundhGap: mk(COLORS.ice),
      };
    }
  }, [mapReady]);

  // pickup / drop markers follow the fields
  useEffect(() => {
    const m = markersRef.current;
    if (!m) return;
    const show = tab !== 'blind';
    if (pickup) {
      m.pickup.marker.setLngLat(pickup.coord);
      m.pickup.label.textContent = `PICKUP · ${pickup.name.toUpperCase()}`;
      m.pickup.marker.getElement().style.display = show ? 'flex' : 'none';
    } else {
      m.pickup.marker.getElement().style.display = 'none';
    }
    if (drop) {
      m.drop.marker.setLngLat(drop.coord);
      m.drop.label.textContent = `DROP · ${drop.name.toUpperCase()}`;
      m.drop.marker.getElement().style.display = show ? 'flex' : 'none';
    } else {
      m.drop.marker.getElement().style.display = 'none';
    }
    // keep the label inside the map: near the right edge it flips to the left of its dot
    const map = mapRef.current;
    if (!map) return;
    const flipSides = () => {
      const w = map.getCanvas().clientWidth;
      for (const item of [m.pickup, m.drop]) {
        const el = item.marker.getElement();
        if (el.style.display === 'none') continue;
        const pt = map.project(item.marker.getLngLat());
        const flip = pt.x > w - 160;
        el.style.flexDirection = flip ? 'row-reverse' : 'row';
        item.marker.setOffset(flip ? [-el.offsetWidth, 0] : [0, 0]);
      }
    };
    flipSides();
    map.on('move', flipSides);
    return () => {
      map.off('move', flipSides);
    };
  }, [pickup, drop, tab, mapReady]);

  // cursor + Esc while a field is armed
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.getCanvas().style.cursor = armed ? 'crosshair' : '';
    if (!armed) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setArmed(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [armed, mapReady]);

  // ---- map sources: create once, then update with setData only ------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !plan) return;
    if (!map.getSource(IDS.fastest)) {
      addDhundhLayers(
        map,
        {
          fastest: plan.fastest.geometry,
          fastestGap: plan.fastest.gapSegment,
          dhundh: plan.fastest.geometry,
          dhundhGap: [],
          stops: plan.stops,
        },
        { withBlind: false },
      );
    }
    addRideOverlayLayers(map);
    // place marker hover and click are attached once, after the layer first exists
    if (!placeHandlersRef.current && map.getLayer('selected-places-symbol')) {
      placeHandlersRef.current = true;
      map.on('mousemove', 'selected-places-symbol', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        map.getCanvas().style.cursor = 'pointer';
        const id = String((f.properties as { id?: string } | null)?.id ?? '');
        if (id) highlightRef.current(id);
      });
      map.on('mouseleave', 'selected-places-symbol', () => {
        map.getCanvas().style.cursor = '';
        highlightRef.current(null);
      });
      map.on('click', 'selected-places-symbol', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const id = String((f.properties as { id?: string } | null)?.id ?? '');
        if (id) selectPlaceRef.current(id);
      });
      // clicking a cluster zooms in to show its separate places
      map.on('click', 'selected-places-cluster', (e) => {
        const f = e.features?.[0];
        const clusterId = (f?.properties as { cluster_id?: number } | null)?.cluster_id;
        if (clusterId === undefined) return;
        const src = map.getSource(IDS.selectedPlaces) as maplibregl.GeoJSONSource | undefined;
        src?.getClusterExpansionZoom(clusterId).then((zoom) => {
          const coords = (f?.geometry as { coordinates?: [number, number] } | undefined)?.coordinates;
          if (!coords) return;
          map.easeTo({ center: coords, zoom: Math.min(17, zoom + 0.2), duration: reducedRef.current ? 0 : 400 });
        }).catch(() => {});
      });
      map.on('mouseenter', 'selected-places-cluster', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'selected-places-cluster', () => {
        map.getCanvas().style.cursor = '';
      });
    }
    const sel = selectRoute(plan, gapSel);
    const paths = buildPaths(plan);
    const selPath = pathForSelection(paths, gapSel) ?? paths[0];
    const other = paths.filter((p) => !p.isFastest && p.key !== selPath?.key);
    const showDhundhGap = sel.route.longestGapM >= plan.fastest.longestGapM;
    (map.getSource(IDS.otherPaths) as maplibregl.GeoJSONSource).setData(otherPathsFC(other) as never);
    (map.getSource(IDS.fastest) as maplibregl.GeoJSONSource).setData(lineFC(plan.fastest.geometry) as never);
    (map.getSource(IDS.fastestGap) as maplibregl.GeoJSONSource).setData(lineFC(plan.fastest.gapSegment) as never);
    (map.getSource(IDS.dhundh) as maplibregl.GeoJSONSource).setData(
      lineFC(selPath?.route.geometry ?? sel.route.geometry) as never,
    );
    (map.getSource(IDS.dhundhGap) as maplibregl.GeoJSONSource).setData(
      lineFC(closedPreview ? (previewGapGeometry ?? []) : showDhundhGap ? sel.route.gapSegment : []) as never,
    );
    (map.getSource(IDS.stops) as maplibregl.GeoJSONSource).setData(stopsFC(plan.stops) as never);
    (map.getSource(IDS.selectedPlaces) as maplibregl.GeoJSONSource).setData(
      placesFC(map, sel.route.places ?? [], closedPlaceId, highlightedPlaceId, selectedPlaceId) as never,
    );
  }, [plan, gapSel, mapReady, closedPlaceId, closedPreview, previewGapGeometry, highlightedPlaceId, selectedPlaceId]);

  // reported places left out of the plan: grey marker with the report time
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const markers: maplibregl.Marker[] = [];
    const show = tab !== 'blind' && !!plan && !rideActive;
    if (show && plan) {
      const kindOf = new Map<string, string>();
      for (const list of [
        plan.fastest.places,
        ...plan.options.map((o) => o.places),
        ...plan.helpRoutes.map((r) => r.places),
        ...plan.backupRoutes.map((r) => r.places),
      ]) {
        for (const pl of list ?? []) if (!kindOf.has(pl.id)) kindOf.set(pl.id, pl.kind);
      }
      for (const p of plan.placesLeftOut) {
        const cached = reportedCoordsRef.current[p.id];
        if (!cached) continue;
        const statusText =
          p.status === 'no_entry' ? 'could not enter' : p.status === 'closed' ? 'closed' : p.status;
        const ms = Date.parse(p.time);
        const mins = Number.isFinite(ms) ? Math.max(1, Math.floor((Date.now() - ms) / 60000)) : 1;
        const el = document.createElement('div');
        el.style.cssText = 'display:flex;align-items:center;gap:6px;pointer-events:none';
        const dot = document.createElement('span');
        dot.style.cssText =
          'width:10px;height:10px;border-radius:50%;background:#5B6B80;border:2px solid #0B1220;box-shadow:0 0 0 3px rgba(91,107,128,0.35);flex:none';
        const label = document.createElement('span');
        label.className = 'mono-label';
        label.style.cssText =
          'font-size:10px;padding:3px 6px;border-radius:5px;background:rgba(11,18,32,0.88);color:#C9D6E3;border:1px solid rgba(91,107,128,0.7);white-space:nowrap';
        label.textContent = `${placeLabel(p.name, kindOf.get(p.id))} · reported ${statusText} ${mins} min ago`;
        el.append(dot, label);
        const marker = new maplibregl.Marker({ element: el, anchor: 'left' }).setLngLat(cached.coord).addTo(map);
        markers.push(marker);
      }
    }
    return () => {
      for (const m of markers) m.remove();
    };
  }, [plan, mapReady, tab, rideActive]);

  // route labels (text + position from the response)
  useEffect(() => {
    const fl = labelsRef.current;
    if (!fl) return;
    const show = tab !== 'blind' && !!plan && !rideActive;
    const set = (
      item: { marker: maplibregl.Marker; el: HTMLDivElement },
      text: string,
      coord: LngLat | null,
      visible: boolean,
    ) => {
      if (!visible || !coord) {
        item.el.style.display = 'none';
        return;
      }
      item.el.textContent = text;
      item.el.style.display = '';
      item.marker.setLngLat(coord);
    };
    if (!plan) {
      set(fl.fastest, '', null, false);
      set(fl.dhundh, '', null, false);
      set(fl.fastestGap, '', null, false);
      set(fl.dhundhGap, '', null, false);
      for (const item of otherLabelsRef.current.values()) item.el.style.display = 'none';
      return;
    }
    const fast = plan.fastest;
    const sel = selectRoute(plan, gapSel);
    const showDhundhGap = sel.route.longestGapM >= fast.longestGapM;
    // letters for the other compared paths (Path A is the dashed mist fastest line)
    const map = mapRef.current;
    const paths = buildPaths(plan);
    const selPath = pathForSelection(paths, gapSel) ?? paths[0];
    const other = paths.filter((p) => !p.isFastest && p.key !== selPath?.key);
    const used = new Set<string>();
    if (map) {
      for (const p of other) {
        used.add(p.key);
        let item = otherLabelsRef.current.get(p.key);
        if (!item) {
          const el = makeRouteLabelEl(COLORS.mist);
          el.style.fontSize = '11px';
          const marker = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([0, 0]).addTo(map);
          item = { marker, el };
          otherLabelsRef.current.set(p.key, item);
        }
        const coord = p.route.geometry.length > 1 ? midpoint(p.route.geometry, 0.5) : null;
        if (!show || !coord) {
          item.el.style.display = 'none';
        } else {
          item.el.textContent = p.letter;
          item.el.style.display = '';
          item.marker.setLngLat(coord);
        }
      }
      for (const [key, item] of otherLabelsRef.current) {
        if (!used.has(key)) item.el.style.display = 'none';
      }
    }
    set(
      fl.fastest,
      `FASTEST · ${(fast.distanceM / 1000).toFixed(1)} km · ${formatMinutes(fast.minutes)}`,
      fast.geometry.length > 1 ? midpoint(fast.geometry, 0.35) : null,
      show,
    );
    set(
      fl.dhundh,
      `DHUNDH · ${(sel.route.distanceM / 1000).toFixed(1)} km · ${formatMinutes(sel.route.minutes)}`,
      sel.route.geometry.length > 1 ? midpoint(sel.route.geometry, 0.82) : null,
      show,
    );
    // the map's route label carries the same canonical trip values as every view
    const mapView = computeTripView({
      plan,
      gapSel,
      departureMin: departureMinRef.current,
      deliveryExtra: deliveryExtraRef.current,
      rideActive: false,
      chosenByHand: chosenByHandRef.current,
      pickupName: pickup?.name ?? null,
      dropName: drop?.name ?? null,
    });
    fl.dhundh.el.setAttribute('data-view', 'map');
    fl.dhundh.el.removeAttribute('data-arrival');
    for (const [k, v] of Object.entries(tripDataAttrs(mapView))) fl.dhundh.el.setAttribute(k, v);
    set(
      fl.fastestGap,
      `${formatGap(fast.longestGapM)} without a mapped place`,
      fast.gapSegment.length > 1 ? midpoint(fast.gapSegment) : null,
      show,
    );
    const previewGeom = closedPreview && previewGapGeometry && previewGapGeometry.length > 1 ? previewGapGeometry : null;
    set(
      fl.dhundhGap,
      closedPreview
        ? `${formatGap(Math.round(closedPreview.longestGapM))} without a mapped place`
        : `${formatGap(sel.route.longestGapM)} without a mapped place`,
      closedPreview
        ? previewGeom
          ? midpoint(previewGeom)
          : null
        : sel.route.gapSegment.length > 1
          ? midpoint(sel.route.gapSegment)
          : null,
      show && (closedPreview ? previewGeom !== null : showDhundhGap),
    );
  }, [plan, gapSel, tab, mapReady, rideActive, closedPreview, previewGapGeometry, departureMin, deliveryExtra, chosenByHand, pickup, drop]);

  // keep route and gap labels from overlapping each other
  const declutterLabels = useCallback(() => {
    const map = mapRef.current;
    const fl = labelsRef.current;
    if (!map || !fl) return;
    const items: { el: HTMLDivElement; marker: maplibregl.Marker; priority: number }[] = [
      { ...fl.fastestGap, priority: 6 },
      { ...fl.dhundhGap, priority: 5 },
      { ...fl.fastest, priority: 4 },
      { ...fl.dhundh, priority: 3 },
      ...[...otherLabelsRef.current.values()].map((v) => ({ ...v, priority: 2 })),
    ];
    const placed: { l: number; r: number; t: number; b: number }[] = [];
    for (const it of items.sort((a, b) => b.priority - a.priority)) {
      if (it.el.style.display === 'none') continue;
      const ll = it.marker.getLngLat();
      if (!ll) continue;
      const pt = map.project(ll);
      const w = it.el.offsetWidth || 0;
      const h = it.el.offsetHeight || 0;
      const box = { l: pt.x - w / 2 - 4, r: pt.x + w / 2 + 4, t: pt.y - h / 2 - 4, b: pt.y + h / 2 + 4 };
      const hit = placed.some((p) => !(box.r < p.l || p.r < box.l || box.b < p.t || p.b < box.t));
      it.el.style.visibility = hit ? 'hidden' : 'visible';
      if (!hit) placed.push(box);
    }
  }, []);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    let raf = 0;
    const run = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        declutterLabels();
      });
    };
    map.on('move', run);
    map.on('zoom', run);
    map.on('resize', run);
    const t = window.setTimeout(run, 60);
    run();
    return () => {
      window.clearTimeout(t);
      if (raf) cancelAnimationFrame(raf);
      map.off('move', run);
      map.off('zoom', run);
      map.off('resize', run);
    };
  }, [mapReady, plan, gapSel, tab, rideActive, closedPreview, previewGapGeometry, declutterLabels]);

  // tab + ride layer visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const isBlind = tab === 'blind';
    const staticRoutes = !isBlind && !rideActive;
    setLayersVisible(map, LAYERS.otherPaths, staticRoutes);
    setLayersVisible(map, LAYERS.fastest, staticRoutes);
    setLayersVisible(map, LAYERS.fastestGap, staticRoutes);
    setLayersVisible(map, LAYERS.dhundh, staticRoutes);
    setLayersVisible(map, LAYERS.dhundhGap, staticRoutes);
    setLayersVisible(map, LAYERS.stops, !isBlind);
    setLayersVisible(map, LAYERS.selectedPlaces, staticRoutes);
    setRideOverlayVisible(map, rideActive && !isBlind);
  }, [tab, mapReady, rideActive]);

  // ---- blind-spot tiles: only the ones intersecting the viewport -----------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const visible = tab === 'blind';
    setBlindTilesVisible(map, blindStateRef.current, visible);
    if (!visible || !cityId) return;
    let alive = true;
    const run = () => {
      if (alive) void syncBlindTiles(map, blindStateRef.current, cityId);
    };
    run();
    map.on('moveend', run);
    return () => {
      alive = false;
      map.off('moveend', run);
    };
  }, [tab, mapReady, cityId]);

  // ---- camera -------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !city) return;
    map.easeTo({
      center: [city.center.lon, city.center.lat],
      zoom: 12.4,
      duration: reduced ? 0 : 600,
    });
  }, [cityId, mapReady, city, reduced]);

  const padFor = useCallback(() => {
    if (isMobile) {
      const top = 88;
      const bottom = Math.min(snapHeight(sheet, vh) + 24, Math.max(24, vh - top - 120));
      return { top, bottom, left: 20, right: 20 };
    }
    return { top: 64, bottom: 64, left: (collapsed ? 56 : panelW) + 40, right: 40 };
  }, [isMobile, sheet, vh, collapsed, panelW]);

  const setAngledBaseFor = (map: maplibregl.Map, angled: boolean) => {
    setAngledBaseLayers(map, angled && tiltRef.current > 25);
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (rideEngineRef.current?.active) return;
    if (tab === 'blind') {
      if (!city) return;
      setAngledBaseLayers(map, false);
      const [minLon, minLat, maxLon, maxLat] = city.bbox;
      fitToCoords(
        map,
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        padFor(),
        { duration: reduced ? 0 : 600, maxZoom: 13.6, pitch: 0, bearing: 0 },
      );
      return;
    }
    const p = planRef.current;
    if (!p) return;
    const all = buildPaths(p).flatMap((x) => x.route.geometry);
    if (all.length < 2) return;
    const angled = viewModeRef.current === 'angled';
    setAngledBaseFor(map, angled);
    fitToCoords(map, all, padFor(), {
      duration: reduced ? 0 : 500,
      maxZoom: 14.2,
      pitch: angled ? tiltRef.current : 0,
      bearing: angled ? idleBearingRef.current : 0,
    });
    // only a new plan / tab / layout change moves the camera — never the slider
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, tab, mapReady, isMobile, panelW, sheet, collapsed, reduced, cityId, fitNonce]);

  // idle camera: Top view / Angled and the tilt slider ease the camera (800 ms)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (rideEngineRef.current?.active) return;
    const key = `${tab}|${viewMode}|${tilt}`;
    const prevKey = viewKeyRef.current;
    viewKeyRef.current = key;
    if (!prevKey || prevKey === key) return;
    const prevTab = prevKey.split('|')[0];
    if (prevTab !== tab) return; // the fit effect frames tab changes
    if (tab === 'blind') return;
    const prevMode = prevKey.split('|')[1];
    const angled = viewMode === 'angled';
    const tiltOnly = prevMode === viewMode;
    setAngledBaseFor(map, angled);
    map.easeTo({
      pitch: angled ? tilt : 0,
      bearing: angled ? idleBearingRef.current : 0,
      duration: reduced ? 0 : tiltOnly ? 250 : 800,
    });
  }, [viewMode, tilt, tab, mapReady, reduced]);

  // ---- layout: panel width, sheet height, map.resize() ---------------------
  useEffect(() => {
    const onResize = () => {
      setVh(window.innerHeight);
      setPanelW((w) => {
        const c = clampPanelWidth(w);
        if (c !== w) storePanelWidth(c);
        return c;
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const el = asideRef.current;
    if (isMobile || collapsed || !el) {
      return;
    }
    const measure = () => {
      if (panelDragRef.current) return;
      const w = clampPanelWidth(el.getBoundingClientRect().width);
      setPanelW((prev) => (prev === w ? prev : w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isMobile, collapsed]);

  const commitPanelWidth = useCallback((raw: number) => {
    const w = clampPanelWidth(raw);
    if (asideRef.current) asideRef.current.style.width = `${w}px`;
    setPanelW(w);
    storePanelWidth(w);
  }, []);

  const onPanelPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = asideRef.current;
    if (!el) return;
    e.preventDefault();
    const startW = el.getBoundingClientRect().width;
    panelDragRef.current = { startX: e.clientX, startW, width: startW, pointerId: e.pointerId };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // capture may not be available
    }
    setPanelDragging(true);
  };
  const onPanelPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = panelDragRef.current;
    if (!d) return;
    const w = clampPanelWidth(d.startW + (e.clientX - d.startX));
    d.width = w;
    if (asideRef.current) asideRef.current.style.width = `${w}px`;
  };
  const onPanelPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = panelDragRef.current;
    if (!d) return;
    panelDragRef.current = null;
    setPanelDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // pointer capture may already be gone
    }
    commitPanelWidth(d.width);
  };
  const onPanelKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    let next: number | null = null;
    if (e.key === 'ArrowLeft') next = panelW - step;
    else if (e.key === 'ArrowRight') next = panelW + step;
    else if (e.key === 'Home') next = PANEL_MIN_W;
    else if (e.key === 'End') next = maxPanelWidth();
    if (next === null) return;
    e.preventDefault();
    commitPanelWidth(next);
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const raf = requestAnimationFrame(() => map.resize());
    return () => cancelAnimationFrame(raf);
  }, [collapsed, sheet, isMobile, mapReady, vh, panelW]);

  // ---- geolocation (only on button press; memory only, rounded to 5 dp) ----
  const useMyLocation = useCallback(() => {
    setGeoMsg(null);
    setGeoCanRetry(false);
    if (!cityListRef.current || cityListRef.current.length === 0) {
      setGeoMsg('Still loading the city list. Try again in a moment.');
      return;
    }
    if (needsHttps()) {
      setGeoMsg(HTTPS_MESSAGE);
      return;
    }
    if (!('geolocation' in navigator)) {
      setGeoMsg(NO_LOCATION_MESSAGE);
      setGeoCanRetry(true);
      return;
    }
    setGeoBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoBusy(false);
        const coord: LngLat = [roundCoord(pos.coords.longitude, 5), roundCoord(pos.coords.latitude, 5)];
        const list = cityListRef.current ?? [];
        const inside = list.find((c) => insideBbox(coord, c.bbox));
        if (!inside) {
          // Outside the three cities: say so and never send the trip to the API.
          setGeoMsg(OUTSIDE_MESSAGE);
          return;
        }
        const accuracy = Math.round(pos.coords.accuracy);
        const value: FieldValue = { name: labelForCoord(coord, inside.presets), coord };
        if (accuracy > 150) {
          setGeoMsg(`Location set (accurate to about ${accuracy} m).`);
        }
        if (inside.id !== cityId) {
          setCityId(inside.id);
          const t = defaultTrip(inside);
          setPickup(value);
          setDrop(t.drop);
          setGapSel('fastest');
          setError(null);
          setArmed(null);
        } else {
          setPickup(value);
          if (!drop) {
            const t = defaultTrip(inside);
            setDrop(t.drop);
          }
        }
      },
      (err) => {
        setGeoBusy(false);
        if (err.code === 1) {
          setGeoMsg(PERMISSION_MESSAGE);
        } else {
          setGeoMsg(NO_LOCATION_MESSAGE);
          setGeoCanRetry(true);
        }
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 0 },
    );
  }, [cityId, drop]);

  const onSwap = useCallback(() => {
    setPickup(drop);
    setDrop(pickup);
  }, [pickup, drop]);

  /** A route picked by hand in the Planner (slider, path list, chart or fog preview). */
  const pickRoute = useCallback((g: GapSelection) => {
    const p = planRef.current;
    setGapSel(g);
    if (p) {
      const sel = selectRoute(p, g);
      const rec = selectRoute(p, recommendedSelection(p, deliveryExtraRef.current));
      setChosenByHand(!sameRoute(sel.route, rec.route));
    } else {
      setChosenByHand(false);
    }
  }, []);

  // ---- tweened numbers ----------------------------------------------------
  const targets = useMemo<PlannerDisplay>(() => {
    if (!plan) {
      return { fastestGap: 0, dhundhGap: 0, extraMin: 0, arrivalMin: departureMin, fastestArrivalMin: departureMin };
    }
    const sel = selectRoute(plan, gapSel);
    return {
      fastestGap: plan.fastest.longestGapM,
      dhundhGap: sel.route.longestGapM,
      extraMin: sel.extraMinutes,
      arrivalMin: departureMin + sel.route.minutes,
      fastestArrivalMin: departureMin + plan.fastest.minutes,
    };
  }, [plan, gapSel, departureMin]);
  const display = useTweenedDisplay(targets, !reduced);

  // ---- place card: the selected place on the current route ----------------
  const selectedRoutePlaces = plan ? selectRoute(plan, gapSel).route.places : null;
  const selectedPlaceIndex = selectedRoutePlaces
    ? selectedRoutePlaces.findIndex((p) => p.id === selectedPlaceId)
    : -1;
  const selectedPlace = selectedPlaceIndex >= 0 && selectedRoutePlaces ? selectedRoutePlaces[selectedPlaceIndex] : null;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedPlace) {
      setCardPos(null);
      return;
    }
    const update = () => {
      const canvas = map.getCanvas();
      const pt = map.project(selectedPlace.coord);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const cardW = Math.min(300, w - 24);
      const cardH = Math.min(340, h - 16);
      const x = Math.max(8, Math.min(w - cardW - 8, pt.x + 14));
      const y = Math.max(8, Math.min(h - cardH - 8, pt.y - 24));
      setCardPos({ x, y });
    };
    update();
    map.on('move', update);
    map.on('zoom', update);
    map.on('resize', update);
    return () => {
      map.off('move', update);
      map.off('zoom', update);
      map.off('resize', update);
    };
  }, [selectedPlace]);

  // ---- fog stops projection ----------------------------------------------
  const getFogStops = useCallback((): FogStop[] => {
    const map = mapRef.current;
    const p = planRef.current;
    if (!map || !p) return [];
    const canvas = map.getCanvas();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const out: FogStop[] = [];
    for (const s of p.stops) {
      const pt = map.project(s.coord);
      if (pt.x < -90 || pt.y < -90 || pt.x > w + 90 || pt.y > h + 90) continue;
      out.push({ x: pt.x, y: pt.y, r: 46 });
    }
    return out;
  }, []);

  const isBlind = tab === 'blind';
  const fogDensity = fogOn ? (isBlind ? 0.26 : 0.72) : 0;
  const thin = fogOn ? (isBlind ? 0.5 : 1) : 0;
  const definitionLabel = plan?.definitionLabel ?? city?.definition_label ?? '…';
  const selForPeek = plan ? selectRoute(plan, gapSel) : null;
  const peekPaths = useMemo(() => (plan ? buildPaths(plan) : []), [plan]);
  const peekPath = plan ? pathForSelection(peekPaths, gapSel) : null;
  const peekHelpLabel = peekPath && isHelpSelection(gapSel)
    ? `Path ${peekPath.letter} · chosen for more places to stop`
    : peekPath && isBackupSelection(gapSel)
      ? `Path ${peekPath.letter} · holds ${formatLimit(peekPath.backupLimitM ?? 0)} if one place is closed`
      : null;

  // ---- panel content ------------------------------------------------------
  const retryCities = () => {
    setCitiesError(null);
    setCitiesRetryTick((n) => n + 1);
  };
  const retryPlan = () => setRetryTick((n) => n + 1);
  const planUnreachable = error !== null && isUnreachable(error);
  const panelBody = (
    <>
      {citiesError ? (
        <ApiErrorCard onRetry={retryCities} />
      ) : !city || !cityList ? (
        <div className="flex h-48 items-center justify-center px-4">
          <span className="mono-label text-[12px] text-mist/70">Loading cities…</span>
        </div>
      ) : tab === 'planner' ? (
        <PlannerPanel
          city={city}
          pickup={pickup}
          drop={drop}
          onPickup={setPickup}
          onDrop={setDrop}
          armed={armed}
          onArm={setArmed}
          onUseLocation={useMyLocation}
          geoBusy={geoBusy}
          geoMsg={geoMsg}
          onGeoRetry={geoCanRetry ? useMyLocation : null}
          onSwap={onSwap}
          gapSel={gapSel}
          onGapSel={pickRoute}
          deliveryExtra={deliveryExtra}
          chosenByHand={chosenByHand}
          fogOn={fogOn}
          onFogOn={setFogOn}
          parkingAvailable={parkingAvailable}
          parkingOn={parkingOn && parkingAvailable}
          onParkingOn={onParkingOn}
          conditionsFeature={conditionsFeature}
          conditions={conditions}
          fogBandLimits={fogBandLimits}
          allowLiveFog={mode !== 'demo'}
          plan={plan}
          loading={loading}
          slow={slow}
          error={error}
          onRetry={retryPlan}
          display={display}
          departureMin={departureMin}
          departureLabel={departureLabel}
          timeMode={timeMode}
          awsRegion={awsRegion}
          samLocal={samLocal}
          closedPlaceId={closedPlaceId}
          onClosePlace={setClosedPlaceId}
          previewGapM={closedPreview ? closedPreview.longestGapM : null}
          reportsEnabled={reportsEnabled}
          reports={reports}
          onReport={onReportPlace}
          highlightedPlaceId={highlightedPlaceId}
          onHighlightPlace={setHighlightedPlaceId}
          selectedPlaceId={selectedPlaceId}
          onSelectPlace={setSelectedPlaceId}
        />
      ) : tab === 'rider' ? (
        plan ? (
          <div className="flex flex-col items-center gap-4 py-1">
            <p className="text-[15px] leading-relaxed text-mist/85">
              For the rider: which route to take, the briefing to hear before leaving, and the ride.
            </p>
            <RiderPhone
              plan={plan}
              gapSel={gapSel}
              departureMin={departureMin}
              timeMode={timeMode}
              pickupName={pickup?.name ?? null}
              dropName={drop?.name ?? null}
              deliveryExtra={deliveryExtra}
              chosenByHand={chosenByHand}
              ride={{ active: rideActive, store: rideStoreRef.current.store, delivered: rideDelivered, kind: rideKind ?? undefined }}
            />
            <Briefing plan={plan} gapSel={gapSel} rideActive={rideActive} />
            <SendToPhone plan={plan} gapSel={gapSel} pickup={pickup} drop={drop} />
            <p className="text-center text-[15px] leading-relaxed text-mist/75">
              One-thumb view for the rider. The next mapped stop, the gap ahead and the distance update as the ride
              moves along the selected route.
            </p>
          </div>
        ) : planUnreachable ? (
          <ApiErrorCard onRetry={retryPlan} />
        ) : (
          <p className="text-[15px] text-mist/75">
            {!pickup || !drop
              ? 'Pick a pickup and a drop to see the rider view.'
              : loading
                ? 'Planning…'
                : 'Waiting for the router…'}
          </p>
        )
      ) : tab === 'delivery' ? (
        <DeliveryAppsPanel
          city={city}
          pickup={pickup}
          drop={drop}
          departureMin={departureMin}
          timeMode={timeMode}
          plan={plan}
          loading={loading}
          error={error}
          onRetry={retryPlan}
          extraMinutes={deliveryExtra}
          onExtraMinutes={setDeliveryExtra}
          pauseBelowM={deliveryPause}
          onPauseBelowM={setDeliveryPause}
          fogBandLimits={fogBandLimits}
          onFogBandLimits={setFogBandLimits}
          gapSel={gapSel}
          chosenByHand={chosenByHand}
        />
      ) : tab === 'customer' ? (
        plan ? (
          <div className="flex flex-col items-center gap-4 py-1">
            <p className="text-[15px] leading-relaxed text-mist/85">
              For the customer: an honest arrival time, and a short reason for any extra minutes.
            </p>
            <p className="mono-label text-center text-[10px] text-sky">Preview of the customer&rsquo;s screen, shown in this browser.</p>
            <CustomerPhone
              plan={plan}
              gapSel={gapSel}
              departureMin={departureMin}
              timeMode={timeMode}
              onDeparture={setDemoDepartureMin}
              ride={{ active: rideActive, store: rideStoreRef.current.store, delivered: rideDelivered, kind: rideKind ?? undefined }}
              dropName={drop?.name ?? null}
              pickupName={pickup?.name ?? null}
              deliveryExtra={deliveryExtra}
              chosenByHand={chosenByHand}
            />
            <p className="text-center text-[15px] leading-relaxed text-mist/75">
              The customer sees the arrival time for the selected route, the rider&rsquo;s position and the remaining
              route, and the difference against the fastest route. This is the same browser showing what a customer
              would see, not orders sent between phones.
            </p>
          </div>
        ) : planUnreachable ? (
          <ApiErrorCard onRetry={retryPlan} />
        ) : (
          <p className="text-[15px] text-mist/75">
            {!pickup || !drop
              ? 'Pick a pickup and a drop to see the customer view.'
              : loading
                ? 'Planning…'
                : 'Waiting for the router…'}
          </p>
        )
      ) : (
        <BlindSpotsPanel city={city} parkingOn={parkingOn && parkingAvailable} />
      )}
    </>
  );

  const panelBodyWithTrip = (
    <>
      <SharedTripLine
        pickupName={pickup?.name ?? null}
        dropName={drop?.name ?? null}
        plan={plan}
        gapSel={gapSel}
        departureMin={departureMin}
        timeMode={timeMode}
        deliveryExtra={deliveryExtra}
        rideActive={rideActive}
        rideKind={rideKind}
        delivered={rideDelivered}
        chosenByHand={chosenByHand}
      />
      {panelBody}
    </>
  );

  const cityPicker = (
    <div role="group" aria-label="City" className="flex gap-1 rounded-xl border border-white/8 bg-night/55 p-1">
      {(cityList ?? []).map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={cityId === c.id}
          onClick={() => {
            if (c.id !== cityId) switchCity(c.id);
          }}
          className={`flex-1 rounded-lg px-2 text-[14px] font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
            cityId === c.id ? 'bg-sky text-night' : 'text-mist/75 hover:bg-white/6 hover:text-frost'
          }`}
          style={{ minHeight: 44 }}
        >
          {c.name}
        </button>
      ))}
    </div>
  );

  const tabsBar = (
    <div
      role="tablist"
      aria-label="App views"
      className="flex flex-wrap gap-1 rounded-xl border border-white/8 bg-night/55 p-1"
    >
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-label={t.label}
          aria-selected={tab === t.id}
          onClick={() => setTab(t.id)}
          className={`min-w-0 flex-1 grow basis-auto whitespace-nowrap rounded-lg px-2 text-[13px] font-medium transition-[background-color,color] duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
            tab === t.id ? 'bg-sky text-night' : 'text-mist/75 hover:bg-white/6 hover:text-frost'
          }`}
          style={{ minHeight: 44 }}
        >
          <span aria-hidden="true">{t.short}</span>
        </button>
      ))}
    </div>
  );

  // ---- bottom sheet drag ---------------------------------------------------
  const dragRef = useRef<{ startY: number; startH: number; moved: boolean } | null>(null);
  const onHandlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const el = sheetRef.current;
    if (!el) return;
    dragRef.current = { startY: e.clientY, startH: el.offsetHeight, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onHandlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    const el = sheetRef.current;
    if (!d || !el) return;
    const dy = e.clientY - d.startY;
    if (Math.abs(dy) > 4) d.moved = true;
    const h = Math.max(96, Math.min(vh - 48, d.startH - dy));
    el.style.height = `${h}px`;
  };
  const endHandleDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    const el = sheetRef.current;
    dragRef.current = null;
    setDragging(false);
    if (!d || !el) return;
    el.style.height = '';
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // pointer capture may already be gone
    }
    if (!d.moved) {
      setSheet((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'));
      return;
    }
    const h = Math.max(96, Math.min(vh - 48, d.startH - (e.clientY - d.startY)));
    const opts: SheetSnap[] = ['peek', 'half', 'full'];
    let best: SheetSnap = 'half';
    let bestDiff = Infinity;
    for (const o of opts) {
      const diff = Math.abs(snapHeight(o, vh) - h);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = o;
      }
    }
    setSheet(best);
  };

  const peekSlider = plan && selForPeek && (
    <div className="px-4 pb-3">
      <div className="grid grid-cols-4 gap-2">
        <div>
          <div className="mono-label text-[12px] text-mist/70">Fastest</div>
          <div className="mono-num text-[15px] text-gap">{formatGap(plan.fastest.longestGapM)}</div>
        </div>
        <div>
          <div className="mono-label text-[12px] text-mist/70">Dhundh</div>
          <div className="mono-num text-[15px] text-sky">{formatGap(selForPeek.route.longestGapM)}</div>
        </div>
        <div>
          <div className="mono-label text-[12px] text-mist/70">Extra</div>
          <div className="mono-num text-[15px] text-frost">+{formatMinutes(selForPeek.extraMinutes)}</div>
        </div>
        <div>
          <div className="mono-label text-[12px] text-mist/70">Arrival</div>
          <div className="mono-num text-[15px] text-sky">{formatClock12(departureMin + selForPeek.route.minutes)}</div>
        </div>
      </div>
      <div className="mt-1 flex items-center gap-3">
        <span className="mono-num text-[12px] text-sky">
          {peekHelpLabel ??
            (gapSel === 'fastest' ? 'Fastest' : typeof gapSel === 'number' ? formatLimit(gapSel) : '')}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(0, lastFeasibleIndex(plan) + 1)}
          step={1}
          value={
            gapSel === 'fastest' || typeof gapSel !== 'number'
              ? 0
              : Math.max(0, plan.options.findIndex((o) => o.limitM === gapSel) + 1)
          }
          aria-label="Longest distance without a mapped place to stop"
          aria-valuetext={
            peekHelpLabel ??
            (gapSel === 'fastest'
              ? 'Fastest route'
              : typeof gapSel === 'number'
                ? `${formatLimit(gapSel)} without a place to stop`
                : '')
          }
          onChange={(e) => {
            const n = Number(e.target.value);
            if (n === 0) setGapSel('fastest');
            else {
              const opt = plan.options[n - 1];
              if (opt && opt.feasible) setGapSel(opt.limitM);
            }
          }}
          className="gap-slider flex-1"
          style={{
            minHeight: 44,
            ['--fill' as string]: `${
              ((gapSel === 'fastest' || typeof gapSel !== 'number'
                ? 0
                : Math.max(0, plan.options.findIndex((o) => o.limitM === gapSel) + 1)) /
                Math.max(1, lastFeasibleIndex(plan) + 1)) *
              100
            }%`,
          }}
        />
      </div>
    </div>
  );

  const canStartRide = Boolean(
    plan && selForPeek && selForPeek.route.geometry.length > 1 && !loading && !error,
  );
  const showChoice =
    !rideActive &&
    !(mode === 'live' && liveStage === 'ready') &&
    (mode === 'choose' || mode === 'live' || (!choiceDismissed && mode !== 'demo'));
  const closeChoice = () => {
    dismissChoice();
    if (mode) navigate('/app', { replace: true });
  };
  const plannedRideName =
    selForPeek && (selForPeek.isHelp || selForPeek.isBackup) && peekPath
      ? `Path ${peekPath.letter}`
      : selForPeek?.isFastest
        ? 'Fastest'
        : 'Dhundh';
  const plannedRideLabel = selForPeek
    ? `Riding: ${plannedRideName} · ${selForPeek.route.distanceKm.toFixed(1)} km · ${formatMinutes(selForPeek.route.minutes)}`
    : 'Riding: —';
  const startFooter = (variant: 'panel' | 'sheet' | 'peek') => {
    if (!plan) return null;
    return (
    <div
      className={
        variant === 'panel'
          ? 'flex-none border-t border-white/8 bg-night/95 px-6 py-4'
          : variant === 'sheet'
            ? 'flex-none border-t border-white/8 px-4 py-3'
            : 'px-4 pb-3 pt-1'
      }
    >
      {rideActive ? (
        <>
          <div className="mono-label mb-2 truncate text-[12px] text-mist/75">{rideLabel || plannedRideLabel}</div>
          <button
            type="button"
            onClick={endRide}
            className="w-full rounded-xl border border-gap/60 bg-gap/15 px-4 text-[15px] font-medium text-frost transition-colors duration-200 hover:bg-gap/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gap"
            style={{ minHeight: 48 }}
          >
            End ride
          </button>
        </>
      ) : (
        <>
          <div className="mono-label mono-label mb-2 truncate text-[12px] text-mist/75">{plannedRideLabel}</div>
          {mode === 'demo' ? (
            <>
              <button
                type="button"
                onClick={startRide}
                disabled={!canStartRide}
                aria-disabled={!canStartRide}
                title={canStartRide ? undefined : 'Plan a trip first'}
                className="w-full rounded-xl bg-sky px-4 text-[16px] font-medium text-night transition-colors duration-200 hover:bg-ice focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice disabled:cursor-not-allowed disabled:bg-sky/30 disabled:text-night/60"
                style={{ minHeight: 48 }}
              >
                Watch demo ride
              </button>
              <p className="mt-1.5 text-[11px] leading-snug text-mist/65">
                Simulated ride in Lucknow. No location needed.
              </p>
              <button
                type="button"
                onClick={startLiveRide}
                disabled={!canStartRide}
                aria-disabled={!canStartRide}
                title={canStartRide ? undefined : 'Plan a trip first'}
                className="mt-2 w-full rounded-xl border border-sky/60 px-4 text-[15px] font-medium text-sky transition-colors duration-200 hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky disabled:cursor-not-allowed disabled:border-white/15 disabled:text-mist/45"
                style={{ minHeight: 48 }}
              >
                Start live ride
              </button>
              <p className="mt-1.5 text-[11px] leading-snug text-mist/65">
                Uses your location while you ride. It stays in this browser.
              </p>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={startLiveRide}
                disabled={!canStartRide}
                aria-disabled={!canStartRide}
                title={canStartRide ? undefined : 'Plan a trip first'}
                className="w-full rounded-xl bg-sky px-4 text-[16px] font-medium text-night transition-colors duration-200 hover:bg-ice focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice disabled:cursor-not-allowed disabled:bg-sky/30 disabled:text-night/60"
                style={{ minHeight: 48 }}
              >
                Start live ride
              </button>
              <p className="mt-1.5 text-[11px] leading-snug text-mist/65">
                Uses your location while you ride. It stays in this browser.
              </p>
              <button
                type="button"
                onClick={startRide}
                disabled={!canStartRide}
                aria-disabled={!canStartRide}
                title={canStartRide ? undefined : 'Plan a trip first'}
                className="mt-2 w-full rounded-xl border border-sky/60 px-4 text-[15px] font-medium text-sky transition-colors duration-200 hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky disabled:cursor-not-allowed disabled:border-white/15 disabled:text-mist/45"
                style={{ minHeight: 48 }}
              >
                Watch demo ride
              </button>
              <p className="mt-1.5 text-[11px] leading-snug text-mist/65">Simulated ride on this route.</p>
            </>
          )}
        </>
      )}
    </div>
    );
  };

  return (
    <div className="relative flex h-[100dvh] w-full overflow-hidden bg-night">
      {/* left panel on tablet/desktop */}
      {!isMobile && (
        <aside
          ref={asideRef}
          aria-label="Dhundh controls"
          className="relative z-30 flex h-full shrink-0 flex-col border-r border-white/8 bg-night/90 backdrop-blur-sm"
          style={{ width: collapsed ? 56 : panelW }}
        >
          {collapsed ? (
            <div className="flex h-full flex-col items-center gap-2 py-4">
              <button
                type="button"
                aria-label="Expand panel"
                onClick={() => setCollapsed(false)}
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/12 text-[18px] text-mist hover:border-sky/50 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
                style={{ minHeight: 44, minWidth: 44 }}
              >
                ›
              </button>
              <Link
                to="/"
                aria-label="Back to the story"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/12 text-mist hover:text-frost"
              >
                ←
              </Link>
            </div>
          ) : (
            <div className="flex h-full min-h-0 flex-col">
              <header className="flex items-center justify-between gap-2 px-6 pb-3 pt-5">
                <Link to="/" aria-label="Back to the story" className="rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky">
                  <Logo tone="light" />
                </Link>
                <div className="flex items-center gap-1.5">
                  <Link
                    to="/"
                    className="mono-label inline-flex items-center gap-1.5 rounded-full border border-white/12 px-3 text-[12px] text-mist/75 transition-colors duration-200 hover:border-white/25 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
                    style={{ minHeight: 44 }}
                  >
                    <span aria-hidden="true">←</span> Story
                  </Link>
                  <button
                    type="button"
                    aria-label="Collapse panel"
                    aria-expanded={!collapsed}
                    onClick={() => setCollapsed(true)}
                    className="flex items-center justify-center rounded-lg border border-white/12 text-[18px] text-mist hover:border-sky/50 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
                    style={{ minHeight: 44, minWidth: 44 }}
                  >
                    ‹
                  </button>
                </div>
              </header>
              {cityList && cityList.length > 0 && <div className="px-6 pb-2.5">{cityPicker}</div>}
              <div className="px-6 pb-3">{tabsBar}</div>
              <div role="tabpanel" className="panel-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6">
                {panelBodyWithTrip}
              </div>
              {tab === 'planner' && startFooter('panel')}
            </div>
          )}
          {!collapsed && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize panel"
              aria-valuenow={panelW}
              aria-valuemin={PANEL_MIN_W}
              aria-valuemax={maxPanelWidth()}
              aria-valuetext={`${panelW} pixels`}
              tabIndex={0}
              data-dragging={panelDragging ? 'true' : undefined}
              title="Drag to resize · double-click to reset · arrow keys also work"
              onPointerDown={onPanelPointerDown}
              onPointerMove={onPanelPointerMove}
              onPointerUp={onPanelPointerUp}
              onPointerCancel={onPanelPointerUp}
              onDoubleClick={() => commitPanelWidth(PANEL_DEFAULT_W)}
              onKeyDown={onPanelKeyDown}
              className="panel-resize-handle absolute inset-y-0 -right-2 z-40 w-4"
            />
          )}
        </aside>
      )}

      {/* map + stop-definition note */}
      <div className="relative flex h-full min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <ErrorBoundary
            fallback={
              <div className="grid-night absolute inset-0 bg-night" aria-hidden="true" />
            }
          >
            <MapView
              className="absolute inset-0"
              center={city ? [city.center.lon, city.center.lat] : [77.095, 28.64]}
              zoom={12.4}
              interactive
              sky
              onReady={handleMapReady}
              onPainted={() => setMapPainted(true)}
              onFail={() => setMapFailed(true)}
              ariaLabel={`Map of ${city?.name ?? 'the city'} showing the fastest route and Dhundh's route`}
            />
          </ErrorBoundary>
          {mapFailed && (
            <p
              role="status"
              className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-white/10 bg-night/80 px-3 py-1.5 text-[13px] text-mist/80"
            >
              The map can&rsquo;t be shown in this browser. Planning still works.
            </p>
          )}
          {/* persistent mode badge: a simulated ride is never shown as live */}
          {(rideKind === 'sim' || (mode === 'demo' && !rideActive)) && (
            <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-full border border-white/15 bg-night/85 px-2.5 py-1">
              <span className="mono-label text-[10px] text-mist/85">Simulated ride</span>
            </div>
          )}
          {rideKind === 'live' && (
            <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-full border border-sky/50 bg-night/85 px-2.5 py-1">
              <span className="mono-label text-[10px] text-sky">Live ride</span>
            </div>
          )}

          {/* demo / live choice: small, dismissable, never blocks the planner */}
          {showChoice && (
            <div className="absolute left-3 right-3 top-24 z-30 sm:bottom-4 sm:left-4 sm:right-auto sm:top-auto sm:w-[340px]">
              <div className="holo relative rounded-xl p-4">
                <button
                  type="button"
                  aria-label="Dismiss the try panel"
                  onClick={closeChoice}
                  className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-lg text-[18px] text-mist/70 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
                >
                  <span aria-hidden="true">×</span>
                </button>
                <div className="mono-label text-[10px] text-sky">Try Dhundh</div>
                <h2 className="mt-1 pr-6 text-[17px] font-medium leading-snug text-frost">
                  See a ride, or use your own location
                </h2>
                <button
                  type="button"
                  onClick={goDemo}
                  className="mt-3 w-full rounded-xl bg-sky px-4 text-[15px] font-medium text-night transition-colors duration-200 hover:bg-ice focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
                  style={{ minHeight: 48 }}
                >
                  Try a demo trip
                </button>
                <p className="mt-1.5 text-[13px] leading-snug text-mist/75">
                  See a simulated ride in Lucknow. No location needed.
                </p>
                <button
                  type="button"
                  onClick={liveLocate}
                  disabled={liveStage === 'locating' || geoBusy || !cityList || cityList.length === 0}
                  className="mt-3 w-full rounded-xl border border-sky/60 px-4 text-[15px] font-medium text-sky transition-colors duration-200 hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky disabled:opacity-60"
                  style={{ minHeight: 48 }}
                >
                  {liveStage === 'locating' ? 'Finding your location…' : 'Try it live'}
                </button>
                <p className="mt-1.5 text-[13px] leading-snug text-mist/75">
                  Dhundh covers Delhi, Lucknow and Navi Mumbai (including Panvel).
                </p>
                <p className="mt-2 text-[11px] leading-snug text-mist/60">
                  Try it live asks your browser for your location once, to set your pickup. It stays in this browser.
                </p>
                {(liveStage === 'outside' || liveStage === 'error') && liveMsg && (
                  <div role="alert" className="mt-2.5 rounded-lg border border-ember/40 bg-ember/10 px-2.5 py-2 text-[13px] leading-snug text-frost">
                    <p>{liveMsg}</p>
                    {liveStage === 'outside' && (
                      <p className="mt-1 text-[12px] text-mist/80">You can still search any two places.</p>
                    )}
                    {liveStage === 'error' && liveMsg === NO_LOCATION_MESSAGE && (
                      <button
                        type="button"
                        onClick={liveLocate}
                        className="mt-1.5 rounded-lg border border-sky/60 px-3 text-[13px] font-medium text-sky hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
                        style={{ minHeight: 44 }}
                      >
                        Try again
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {!rideActive && liveMsg && (liveStage === 'error' || liveStage === 'outside') && !showChoice && (
            <div
              role="alert"
              className="absolute left-3 right-3 top-20 z-30 mx-auto max-w-md rounded-xl border border-ember/40 bg-night/95 p-3 text-[13px] leading-snug text-frost shadow-[0_18px_50px_-18px_rgba(0,0,0,0.8)]"
            >
              <p>{liveMsg}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {liveStage === 'error' && liveMsg === NO_LOCATION_MESSAGE && (
                  <button
                    type="button"
                    onClick={liveLocate}
                    className="rounded-lg border border-sky/60 px-3 text-[13px] font-medium text-sky hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
                    style={{ minHeight: 44 }}
                  >
                    Try again
                  </button>
                )}
                <button
                  type="button"
                  onClick={goDemo}
                  className="rounded-lg bg-sky px-3 text-[13px] font-medium text-night hover:bg-ice focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
                  style={{ minHeight: 44 }}
                >
                  Try a demo trip
                </button>
              </div>
            </div>
          )}

          {selectedPlace && cardPos && tab !== 'blind' && !rideActive && (
            <div
              className="pointer-events-none absolute z-30"
              style={{ left: cardPos.x, top: cardPos.y }}
            >
              <PlaceCard
                place={selectedPlace}
                number={selectedPlaceIndex + 1}
                reportsEnabled={reportsEnabled}
                report={reportsEnabled ? reports[selectedPlace.id] : undefined}
                onReport={onReportPlace}
                onClose={() => setSelectedPlaceId(null)}
              />
            </div>
          )}
          {mapPainted && (
            <ErrorBoundary fallback={null}>
              <FogCanvas
                tone="dark"
                snow={fogOn && !isBlind}
                density={fogDensity}
                getStops={getFogStops}
                thin={thin}
                amber={fogOn}
                className="pointer-events-none absolute inset-0 z-10"
              />
            </ErrorBoundary>
          )}
          {rideActive && rideKind === 'sim' && customerCardOpen && (
            <div
              className="pointer-events-none absolute left-3 z-20"
              style={{ bottom: isMobile ? snapHeight(sheet, vh) + 10 : 12 }}
            >
              <CustomerSeesCard
                store={rideStoreRef.current.store}
                dropName={drop?.name ?? null}
                onClose={() => setCustomerCardOpen(false)}
              />
            </div>
          )}
          {!isBlind && (
            <div
              className={`pointer-events-none absolute inset-x-0 z-20 flex flex-col items-end gap-2 p-3 md:items-center md:top-0 ${
                isMobile && !rideActive ? 'top-28' : 'top-0'
              }`}
            >
              {rideActive && rideKind === 'live' && liveHud && (
                <div className="pointer-events-auto w-full md:w-[min(560px,100%)]">
                  <LiveHud
                    store={rideStoreRef.current.store}
                    live={liveHud}
                    steps={rideDirections}
                    onRecentre={recentreRide}
                    onEnd={endRide}
                    onReplan={replanFromHere}
                    onRetry={retryLiveWatch}
                  />
                </div>
              )}
              {rideActive && rideKind !== 'live' && (
                <div className="pointer-events-auto w-full md:w-[min(560px,100%)]">
                  <RideHud
                    store={rideStoreRef.current.store}
                    paused={ridePaused}
                    speed={rideSpeed}
                    follow={rideFollow}
                    arrived={rideArrived}
                    steps={rideDirections}
                    onPauseToggle={togglePause}
                    onSpeed={changeSpeed}
                    onRecentre={recentreRide}
                    onEnd={endRide}
                  />
                </div>
              )}
              <div className="pointer-events-auto self-end md:absolute md:right-3 md:top-3">
                <MapControls
                  viewMode={viewMode}
                  onViewMode={(v) => {
                    setViewMode(v);
                    viewModeRef.current = v;
                  }}
                  tilt={tilt}
                  onTilt={setTilt}
                  onResetNorth={resetNorth}
                  onOverview={overview}
                />
              </div>
            </div>
          )}
          {!rideActive && !isMobile && <MapCredit className="absolute bottom-3 right-3 z-20" />}
          {isMobile && !rideActive && (
            <div className="absolute left-3 right-3 top-12 z-20 rounded-lg border border-white/10 bg-night/80 px-3 py-1.5 text-[12px] leading-snug text-mist/80 backdrop-blur-sm">
              {city && <span>Stops: {definitionLabel}</span>}
              <span className="block text-mist/65">
                Map data © OpenStreetMap contributors (ODbL){!usingAwsStyle() && ' · tiles by OpenFreeMap'} ·
                Conditions: NOAA Aviation Weather · Air quality: Open-Meteo / CAMS
              </span>
            </div>
          )}
        </div>
        {!isMobile && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/8 bg-night/90 px-4 py-2 text-[12px] text-mist/75">
            {city && <span>Stops: {definitionLabel}</span>}
            <span className="text-mist/65">
              Map data © OpenStreetMap contributors (ODbL) · Conditions: NOAA Aviation Weather · Air quality:
              Open-Meteo / CAMS
            </span>
          </div>
        )}
      </div>

      {/* bottom sheet on phones */}
      {isMobile && (
        <aside
          ref={sheetRef}
          aria-label="Dhundh controls"
          className={`absolute inset-x-0 bottom-0 z-30 ${dragging ? '' : 'transition-[height] duration-300'}`}
          style={{ height: snapHeight(sheet, vh) }}
        >
          <div className="holo flex h-full flex-col overflow-hidden rounded-t-2xl">
            <button
              type="button"
              aria-label={`Bottom sheet, ${sheet}. Tap or drag to change height`}
              onPointerDown={onHandlePointerDown}
              onPointerMove={onHandlePointerMove}
              onPointerUp={endHandleDrag}
              onPointerCancel={endHandleDrag}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSheet((s) => (s === 'peek' ? 'half' : s === 'half' ? 'full' : 'peek'));
                }
              }}
              className="flex w-full flex-none touch-none items-center justify-center"
              style={{ minHeight: 44 }}
            >
              <span className="h-1.5 w-12 rounded-full bg-mist/40" aria-hidden="true" />
            </button>
            {sheet === 'peek' ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 overflow-hidden">
                  {peekSlider ??
                    (citiesError ? (
                      <div className="px-4 pb-3">
                        <ApiErrorCard onRetry={retryCities} />
                      </div>
                    ) : planUnreachable ? (
                      <div className="px-4 pb-3">
                        <ApiErrorCard onRetry={retryPlan} />
                      </div>
                    ) : (
                      <div className="px-4 pb-3 text-[14px] text-mist/70">Pick a pickup and a drop to plan.</div>
                    ))}
                </div>
                {tab !== 'blind' && startFooter('peek')}
              </div>
            ) : (
              <>
                <header className="flex items-center justify-between px-4 pb-2">
                  <Link
                    to="/"
                    aria-label="Back to the story"
                    className="inline-flex items-center"
                    style={{ minHeight: 44 }}
                  >
                    <Logo tone="light" />
                  </Link>
                  <Link
                    to="/"
                    className="mono-label inline-flex items-center gap-1.5 rounded-full border border-white/12 px-3 text-[12px] text-mist/75"
                    style={{ minHeight: 44 }}
                  >
                    <span aria-hidden="true">←</span> Story
                  </Link>
                </header>
                {cityList && cityList.length > 0 && <div className="px-4 pb-2">{cityPicker}</div>}
                <div className="px-4 pb-3">{tabsBar}</div>
                <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6">
                  {panelBodyWithTrip}
                </div>
                {tab === 'planner' && startFooter('sheet')}
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
