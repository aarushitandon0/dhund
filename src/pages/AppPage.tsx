import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Link } from 'react-router-dom';
import * as maplibregl from 'maplibre-gl';
import MapView from '../components/MapView';
import FogCanvas, { type FogStop } from '../components/FogCanvas';
import { MapCredit } from '../components/MapChrome';
import { Logo } from '../components/Logo';
import {
  adaptPlan,
  defaultSelection,
  getCities,
  getPlan,
  insideBbox,
  lastFeasibleIndex,
  roundCoord,
  selectRoute,
  toApiError,
  type ApiError,
  type AppPlan,
  type CityInfo,
  type GapSelection,
} from '../data/api';
import { formatClock, formatGap, formatLimit, formatMinutes, type LngLat } from '../data/dhundh';
import { lineLength, pointAtDistance } from '../lib/geo';
import { useMediaQuery, useReducedMotion } from '../lib/motion';
import {
  COLORS,
  IDS,
  LAYERS,
  addDhundhLayers,
  fitToCoords,
  lineFC,
  setLayersVisible,
  stopsFC,
} from '../lib/mapLayers';
import { createBlindTileState, setBlindTilesVisible, syncBlindTiles } from '../lib/blindTiles';
import PlannerPanel from './app/PlannerPanel';
import { useTweenedDisplay, type PlannerDisplay } from './app/display';
import { CustomerPhone, RiderPhone } from './app/PhoneViews';
import BlindSpotsPanel from './app/BlindSpotsPanel';
import { labelForCoord, type FieldKey, type FieldValue } from './app/PlaceField';

type Tab = 'planner' | 'rider' | 'customer' | 'blind';
type SheetSnap = 'peek' | 'half' | 'full';

const TABS: { id: Tab; label: string; short: string }[] = [
  { id: 'planner', label: 'Planner', short: 'Planner' },
  { id: 'rider', label: 'Rider view', short: 'Rider' },
  { id: 'customer', label: 'Customer view', short: 'Customer' },
  { id: 'blind', label: 'Blind spots', short: 'Blind spots' },
];

const PEEK_H = 128;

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

export default function AppPage() {
  const reduced = useReducedMotion();
  const isMobile = useMediaQuery('(max-width: 767px)');

  const [cityList, setCityList] = useState<CityInfo[] | null>(null);
  const [citiesError, setCitiesError] = useState<ApiError | null>(null);
  const [cityId, setCityId] = useState<string>('');
  const [pickup, setPickup] = useState<FieldValue | null>(null);
  const [drop, setDrop] = useState<FieldValue | null>(null);
  const [gapSel, setGapSel] = useState<GapSelection>('fastest');
  const [plan, setPlan] = useState<AppPlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [armed, setArmed] = useState<FieldKey | null>(null);
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoMsg, setGeoMsg] = useState<string | null>(null);
  const [fogOn, setFogOn] = useState(true);
  const [tab, setTab] = useState<Tab>('planner');
  const [collapsed, setCollapsed] = useState(false);
  const [sheet, setSheet] = useState<SheetSnap>('half');
  const [dragging, setDragging] = useState(false);
  const [vh, setVh] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 800));
  const [mapReady, setMapReady] = useState(false);
  const [panelW, setPanelW] = useState(380);
  const [departureMin, setDepartureMin] = useState(360); // 6:00 AM

  const city = useMemo(() => cityList?.find((c) => c.id === cityId) ?? null, [cityList, cityId]);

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
  const blindStateRef = useRef(createBlindTileState());
  const clickHandlerRef = useRef<(ll: LngLat) => void>(() => {});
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

  // ---- cities -------------------------------------------------------------
  useEffect(() => {
    let alive = true;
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
  }, []);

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
      setLoading(false);
      return;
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
        );
        if (cancelled || seq !== reqSeq.current) return;
        const cName = cityListRef.current?.find((c) => c.id === cityId)?.name ?? '';
        const adapted = adaptPlan(wire, cName);
        setPlan(adapted);
        setGapSel(defaultSelection(adapted));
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
  }, [cityId, pickup, drop, retryTick]);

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
    map.on('click', (e) => clickHandlerRef.current([e.lngLat.lng, e.lngLat.lat]));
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
        dhundhGap: mk(COLORS.gap),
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
    const sel = selectRoute(plan, gapSel);
    const showDhundhGap = sel.route.longestGapM >= plan.fastest.longestGapM;
    (map.getSource(IDS.fastest) as maplibregl.GeoJSONSource).setData(lineFC(plan.fastest.geometry) as never);
    (map.getSource(IDS.fastestGap) as maplibregl.GeoJSONSource).setData(lineFC(plan.fastest.gapSegment) as never);
    (map.getSource(IDS.dhundh) as maplibregl.GeoJSONSource).setData(lineFC(sel.route.geometry) as never);
    (map.getSource(IDS.dhundhGap) as maplibregl.GeoJSONSource).setData(
      lineFC(showDhundhGap ? sel.route.gapSegment : []) as never,
    );
    (map.getSource(IDS.stops) as maplibregl.GeoJSONSource).setData(stopsFC(plan.stops) as never);
  }, [plan, gapSel, mapReady]);

  // route labels (text + position from the response)
  useEffect(() => {
    const fl = labelsRef.current;
    if (!fl) return;
    const show = tab !== 'blind' && !!plan;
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
      return;
    }
    const fast = plan.fastest;
    const sel = selectRoute(plan, gapSel);
    const showDhundhGap = sel.route.longestGapM >= fast.longestGapM;
    set(
      fl.fastest,
      `FASTEST · ${(fast.distanceM / 1000).toFixed(1)} km · ${formatMinutes(fast.minutes)}`,
      fast.geometry.length > 1 ? midpoint(fast.geometry, 0.35) : null,
      show,
    );
    set(
      fl.dhundh,
      `DHUNDH · ${(sel.route.distanceM / 1000).toFixed(1)} km · ${formatMinutes(sel.route.minutes)}`,
      sel.route.geometry.length > 1 ? midpoint(sel.route.geometry, 0.65) : null,
      show,
    );
    set(
      fl.fastestGap,
      `LONGEST GAP ${fast.longestGapM} m`,
      fast.gapSegment.length > 1 ? midpoint(fast.gapSegment) : null,
      show,
    );
    set(
      fl.dhundhGap,
      `LONGEST GAP ${sel.route.longestGapM} m`,
      sel.route.gapSegment.length > 1 ? midpoint(sel.route.gapSegment) : null,
      show && showDhundhGap,
    );
  }, [plan, gapSel, tab, mapReady]);

  // tab layer visibility
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const isBlind = tab === 'blind';
    setLayersVisible(map, LAYERS.fastest, !isBlind);
    setLayersVisible(map, LAYERS.fastestGap, !isBlind);
    setLayersVisible(map, LAYERS.dhundh, !isBlind);
    setLayersVisible(map, LAYERS.dhundhGap, !isBlind);
    setLayersVisible(map, LAYERS.stops, !isBlind);
  }, [tab, mapReady]);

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

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (tab === 'blind') {
      if (!city) return;
      const [minLon, minLat, maxLon, maxLat] = city.bbox;
      fitToCoords(
        map,
        [
          [minLon, minLat],
          [maxLon, maxLat],
        ],
        padFor(),
        { duration: reduced ? 0 : 600, maxZoom: 13.6 },
      );
      return;
    }
    const p = planRef.current;
    if (!p) return;
    const sel = selectRoute(p, gapSelRef.current);
    const all = [...p.fastest.geometry, ...sel.route.geometry];
    if (all.length < 2) return;
    fitToCoords(map, all, padFor(), { duration: reduced ? 0 : 500, maxZoom: 14.2 });
    // only a new plan / tab / layout change moves the camera — never the slider
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, tab, mapReady, isMobile, panelW, sheet, collapsed, reduced, cityId]);

  // ---- layout: panel width, sheet height, map.resize() ---------------------
  useEffect(() => {
    const onResize = () => setVh(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const el = asideRef.current;
    if (isMobile || collapsed || !el) {
      setPanelW(collapsed ? 56 : 0);
      return;
    }
    const measure = () => setPanelW(Math.round(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isMobile, collapsed]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const raf = requestAnimationFrame(() => map.resize());
    return () => cancelAnimationFrame(raf);
  }, [collapsed, sheet, isMobile, mapReady, vh, panelW]);

  // ---- geolocation (only on button press; memory only, rounded to 5 dp) ----
  const useMyLocation = useCallback(() => {
    setGeoMsg(null);
    if (!('geolocation' in navigator)) {
      setGeoMsg("Couldn't get your location. Pick a place instead.");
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
          setGeoMsg(
            "You're outside Delhi and Lucknow. Dhundh covers those two cities for now. Pick a place on the map.",
          );
          return;
        }
        const value: FieldValue = { name: labelForCoord(coord, inside.presets), coord };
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
          setGeoMsg('Location is off. Pick a place on the map instead.');
        } else {
          setGeoMsg("Couldn't get your location. Pick a place instead.");
        }
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 0 },
    );
  }, [cityId, drop]);

  const onSwap = useCallback(() => {
    setPickup(drop);
    setDrop(pickup);
  }, [pickup, drop]);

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

  // ---- panel content ------------------------------------------------------
  const panelBody = (
    <>
      {!city || !cityList ? (
        <div className="flex h-48 items-center justify-center px-4">
          <span className="mono-label text-[12px] text-mist/70">
            {citiesError ? citiesError.message : 'Loading Delhi and Lucknow…'}
          </span>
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
          onSwap={onSwap}
          gapSel={gapSel}
          onGapSel={setGapSel}
          fogOn={fogOn}
          onFogOn={setFogOn}
          plan={plan}
          loading={loading}
          slow={slow}
          error={error}
          onRetry={() => setRetryTick((n) => n + 1)}
          display={display}
          departureMin={departureMin}
        />
      ) : tab === 'rider' ? (
        plan ? (
          <div className="flex flex-col items-center gap-4 py-1">
            <RiderPhone plan={plan} gapSel={gapSel} departureMin={departureMin} />
            <p className="text-center text-[15px] leading-relaxed text-mist/75">
              One-thumb view for the rider. The next mapped stop, the gap ahead and the distance update as the ride
              moves along the selected route.
            </p>
          </div>
        ) : (
          <p className="text-[15px] text-mist/75">Pick a pickup and a drop to see the rider view.</p>
        )
      ) : tab === 'customer' ? (
        plan ? (
          <div className="flex flex-col items-center gap-4 py-1">
            <CustomerPhone
              plan={plan}
              gapSel={gapSel}
              departureMin={departureMin}
              onDeparture={setDepartureMin}
            />
            <p className="text-center text-[15px] leading-relaxed text-mist/75">
              The customer sees the arrival time for the selected route, and the difference against the fastest route.
            </p>
          </div>
        ) : (
          <p className="text-[15px] text-mist/75">Pick a pickup and a drop to see the customer view.</p>
        )
      ) : (
        <BlindSpotsPanel city={city} />
      )}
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
      className="flex gap-1 rounded-xl border border-white/8 bg-night/55 p-1"
    >
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          onClick={() => setTab(t.id)}
          className={`flex-1 whitespace-nowrap rounded-lg px-1 text-[13px] font-medium transition-[background-color,color] duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
            tab === t.id ? 'bg-sky text-night' : 'text-mist/75 hover:bg-white/6 hover:text-frost'
          }`}
          style={{ minHeight: 44 }}
        >
          <span className="md:hidden">{t.short}</span>
          <span className="hidden md:inline">{t.label}</span>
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
          <div className="mono-num text-[15px] text-gap">{formatGap(selForPeek.route.longestGapM)}</div>
        </div>
        <div>
          <div className="mono-label text-[12px] text-mist/70">Extra</div>
          <div className="mono-num text-[15px] text-frost">+{formatMinutes(selForPeek.extraMinutes)}</div>
        </div>
        <div>
          <div className="mono-label text-[12px] text-mist/70">Arrival</div>
          <div className="mono-num text-[15px] text-sky">{formatClock(departureMin + selForPeek.route.minutes)}</div>
        </div>
      </div>
      <div className="mt-1 flex items-center gap-3">
        <span className="mono-num text-[12px] text-sky">
          {gapSel === 'fastest' ? 'Fastest' : formatLimit(gapSel)}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(0, lastFeasibleIndex(plan) + 1)}
          step={1}
          value={gapSel === 'fastest' ? 0 : Math.max(0, plan.options.findIndex((o) => o.limitM === gapSel) + 1)}
          aria-label="Longest distance without a mapped place to stop"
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
            ['--fill' as string]: `${
              ((gapSel === 'fastest' ? 0 : Math.max(0, plan.options.findIndex((o) => o.limitM === gapSel) + 1)) /
                Math.max(1, lastFeasibleIndex(plan) + 1)) *
              100
            }%`,
          }}
        />
      </div>
    </div>
  );

  return (
    <div className="relative flex h-[100dvh] w-full overflow-hidden bg-night">
      {/* left panel on tablet/desktop */}
      {!isMobile && (
        <aside
          ref={asideRef}
          aria-label="Dhundh controls"
          className={`relative z-30 flex h-full shrink-0 flex-col border-r border-white/8 bg-night/90 backdrop-blur-sm ${
            collapsed ? 'w-[56px]' : 'w-[380px] xl:w-[clamp(400px,30vw,480px)]'
          }`}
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
              <div className="px-6 pb-2.5">{cityPicker}</div>
              <div className="px-6 pb-3">{tabsBar}</div>
              <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6">
                {panelBody}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* map + stop-definition note */}
      <div className="relative flex h-full min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <MapView
            className="absolute inset-0"
            center={city ? [city.center.lon, city.center.lat] : [77.095, 28.64]}
            zoom={12.4}
            interactive
            sky
            onReady={handleMapReady}
            ariaLabel={`Map of ${city?.name ?? 'the city'} showing the fastest route and Dhundh's route`}
          />
          <FogCanvas
            tone="dark"
            snow={fogOn && !isBlind}
            density={fogDensity}
            getStops={getFogStops}
            thin={thin}
            amber={fogOn}
            className="pointer-events-none absolute inset-0 z-10"
          />
          <MapCredit className={`absolute right-3 z-20 ${isMobile ? 'top-3' : 'bottom-3'}`} />
          {isMobile && (
            <div className="absolute left-3 right-3 top-12 z-20 rounded-lg border border-white/10 bg-night/80 px-3 py-1.5 text-[12px] leading-snug text-mist/80 backdrop-blur-sm">
              <span>Stops: {definitionLabel}</span>
              <span className="block text-mist/65">Map data © OpenStreetMap contributors</span>
            </div>
          )}
        </div>
        {!isMobile && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/8 bg-night/90 px-4 py-2 text-[12px] text-mist/75">
            <span>Stops: {definitionLabel}</span>
            <span className="text-mist/65">Map data © OpenStreetMap contributors</span>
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
              className="flex w-full flex-none touch-none justify-center py-2.5"
            >
              <span className="h-1.5 w-12 rounded-full bg-mist/40" aria-hidden="true" />
            </button>
            {sheet === 'peek' ? (
              peekSlider ?? (
                <div className="px-4 pb-3 text-[14px] text-mist/70">Pick a pickup and a drop to plan.</div>
              )
            ) : (
              <>
                <header className="flex items-center justify-between px-4 pb-2">
                  <Link to="/" aria-label="Back to the story">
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
                <div className="px-4 pb-2">{cityPicker}</div>
                <div className="px-4 pb-3">{tabsBar}</div>
                <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-6">
                  {panelBody}
                </div>
              </>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
