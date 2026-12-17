import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import * as maplibregl from 'maplibre-gl';
import MapView from '../components/MapView';
import FogCanvas, { type FogStop } from '../components/FogCanvas';
import { MapCredit, SampleTag } from '../components/MapChrome';
import { Logo } from '../components/Logo';
import {
  getBlindSpots,
  getDefaultGapLimit,
  getGapLimits,
  getPlaces,
  getRiderSnapshot,
  getRoutes,
} from '../data/dhundh';
import type { BlindSpots, GapOption, LngLat, Place, RiderSnapshot, RoutePlan } from '../data/dhundh';
import { easeOutCubic, lerp, lerpLngLat, resampleLine } from '../lib/geo';
import { useMediaQuery, useReducedMotion } from '../lib/motion';
import {
  IDS,
  LAYERS,
  addDhundhLayers,
  fitToCoords,
  lineFC,
  setLayersVisible,
} from '../lib/mapLayers';
import PlannerPanel from './app/PlannerPanel';
import { CustomerPhone, RiderPhone } from './app/PhoneViews';
import BlindSpotsPanel from './app/BlindSpotsPanel';

type Tab = 'planner' | 'rider' | 'customer' | 'blind';

const TABS: { id: Tab; label: string; short: string }[] = [
  { id: 'planner', label: 'Planner', short: 'Planner' },
  { id: 'rider', label: 'Rider view', short: 'Rider' },
  { id: 'customer', label: 'Customer view', short: 'Customer' },
  { id: 'blind', label: 'Blind spots', short: 'Blind spots' },
];

function useTweenedNumbers(targets: number[], duration = 500, enabled = true): number[] {
  const [vals, setVals] = useState<number[]>(targets);
  const fromRef = useRef<number[]>(targets);
  const rafRef = useRef(0);
  const key = targets.join(',');
  useEffect(() => {
    if (!enabled) {
      fromRef.current = targets;
      setVals(targets);
      return;
    }
    const from = fromRef.current;
    const t0 = performance.now();
    cancelAnimationFrame(rafRef.current);
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - t0) / duration));
      const e = easeOutCubic(t);
      const next = targets.map((v, i) => lerp(from[i] ?? v, v, e));
      fromRef.current = next;
      setVals(next);
      if (t < 1) rafRef.current = requestAnimationFrame(step);
      else fromRef.current = targets;
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, duration, enabled]);
  return vals;
}

function markerEl(html: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'map-marker';
  el.innerHTML = html;
  return el;
}

const pickupHtml = (name: string) => `
  <div style="display:flex;align-items:center;gap:7px">
    <span style="width:11px;height:11px;border-radius:50%;background:#7CC4F0;border:2px solid #0B1220;box-shadow:0 0 0 3px rgba(124,196,240,0.28);flex:none"></span>
    <span class="mono-label" style="font-size:9px;padding:3px 6px;border-radius:5px;background:rgba(11,18,32,0.85);color:#F3F7FB;border:1px solid rgba(201,214,227,0.2);white-space:nowrap">PICKUP · ${name}</span>
  </div>`;

const dropHtml = (name: string) => `
  <div style="display:flex;align-items:center;gap:7px">
    <span style="width:10px;height:10px;border-radius:2px;background:#D8EEFB;border:2px solid #0B1220;box-shadow:0 0 0 3px rgba(216,238,251,0.24);flex:none"></span>
    <span class="mono-label" style="font-size:9px;padding:3px 6px;border-radius:5px;background:rgba(11,18,32,0.85);color:#F3F7FB;border:1px solid rgba(201,214,227,0.2);white-space:nowrap">DROP · ${name}</span>
  </div>`;

const suggestionHtml = `
  <div style="position:relative;width:16px;height:16px">
    <span class="ember-pulse"></span>
    <span class="ember-pulse delay"></span>
    <span style="position:absolute;left:50%;top:50%;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:50%;background:#FFB547;border:2px solid #0B1220;box-shadow:0 0 18px rgba(255,181,71,0.9)"></span>
    <span class="mono-label" style="position:absolute;left:20px;top:50%;transform:translateY(-50%);font-size:9px;padding:3px 6px;border-radius:5px;background:rgba(11,18,32,0.88);color:#F3F7FF;border:1px solid rgba(255,181,71,0.45);white-space:nowrap">SUGGESTED REST POINT · SAMPLE</span>
  </div>`;

export default function AppPage() {
  const reduced = useReducedMotion();
  const isMobile = useMediaQuery('(max-width: 899px)');

  const [places, setPlaces] = useState<{ pickup: Place; drop: Place } | null>(null);
  const [gapOptions, setGapOptions] = useState<GapOption[]>([]);
  const [gapLimit, setGapLimit] = useState<number>(() => getDefaultGapLimit());
  const [fogOn, setFogOn] = useState(true);
  const [tab, setTab] = useState<Tab>('planner');
  const [sheetOpen, setSheetOpen] = useState(true);
  const [plan, setPlan] = useState<RoutePlan | null>(null);
  const [rider, setRider] = useState<RiderSnapshot | null>(null);
  const [blind, setBlind] = useState<BlindSpots | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const mapRef = useRef<maplibregl.Map | null>(null);
  const planRef = useRef<RoutePlan | null>(null);
  planRef.current = plan;
  const blindRef = useRef<BlindSpots | null>(null);
  blindRef.current = blind;
  const displayedGeomRef = useRef<LngLat[] | null>(null);
  const morphRafRef = useRef(0);
  const markersRef = useRef<{ pickup: maplibregl.Marker; drop: maplibregl.Marker; suggestion: maplibregl.Marker } | null>(null);

  // ---- data ---------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    (async () => {
      const [p, limits, bs] = await Promise.all([getPlaces(), getGapLimits(), getBlindSpots({ name: '', coord: [0, 0] }, { name: '', coord: [0, 0] })]);
      if (!alive) return;
      setPlaces(p);
      setGapOptions(limits);
      setBlind(bs);
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!places || gapOptions.length === 0) return;
    let alive = true;
    (async () => {
      const next = await getRoutes(places.pickup, places.drop, gapLimit);
      const snap = await getRiderSnapshot(next);
      if (!alive) return;
      setPlan(next);
      setRider(snap);
    })();
    return () => {
      alive = false;
    };
  }, [places, gapOptions, gapLimit]);

  // ---- map setup ----------------------------------------------------------
  const handleMapReady = useCallback((map: maplibregl.Map) => {
    mapRef.current = map;
    setMapReady(true);
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !plan || !blind) return;

    if (!map.getSource(IDS.fastest)) {
      addDhundhLayers(
        map,
        {
          fastest: plan.fastest.geometry,
          fastestGap: plan.fastest.gapSegment,
          dhundh: plan.dhundh.geometry,
          dhundhGap: plan.dhundh.gapSegment,
          stops: plan.stops,
          blind: blind.roads,
        },
        { withBlind: false },
      );
      displayedGeomRef.current = plan.dhundh.geometry;
    }

    if (!markersRef.current) {
      const pickup = new maplibregl.Marker({ element: markerEl(pickupHtml(plan.pickup.name.toUpperCase())), anchor: 'left' })
        .setLngLat(plan.pickup.coord)
        .addTo(map);
      const drop = new maplibregl.Marker({ element: markerEl(dropHtml(plan.drop.name.toUpperCase())), anchor: 'left' })
        .setLngLat(plan.drop.coord)
        .addTo(map);
      const suggestion = new maplibregl.Marker({ element: markerEl(suggestionHtml), anchor: 'center' })
        .setLngLat(blind.suggestion.coord)
        .addTo(map);
      markersRef.current = { pickup, drop, suggestion };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, plan, blind]);

  // ---- route morph when the gap limit changes -----------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !plan) return;
    const src = map.getSource(IDS.dhundh) as maplibregl.GeoJSONSource | undefined;
    const gapSrc = map.getSource(IDS.dhundhGap) as maplibregl.GeoJSONSource | undefined;
    if (!src) return;

    const target = plan.dhundh.geometry;
    gapSrc?.setData(lineFC(plan.dhundh.gapSegment) as never);

    const from = displayedGeomRef.current;
    cancelAnimationFrame(morphRafRef.current);
    if (!from || reduced) {
      displayedGeomRef.current = target;
      src.setData(lineFC(target) as never);
      return;
    }

    const N = 240;
    const fromR = resampleLine(from, N);
    const toR = resampleLine(target, N);
    const t0 = performance.now();
    const duration = 500;
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - t0) / duration));
      const e = easeOutCubic(t);
      const cur = fromR.map((p, i) => lerpLngLat(p, toR[i], e));
      displayedGeomRef.current = cur;
      src.setData(lineFC(cur) as never);
      if (t < 1) {
        morphRafRef.current = requestAnimationFrame(step);
      } else {
        displayedGeomRef.current = target;
      }
    };
    morphRafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(morphRafRef.current);
  }, [plan, mapReady, reduced]);

  // ---- tab layers + markers ----------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const isBlind = tab === 'blind';
    setLayersVisible(map, LAYERS.blind, isBlind);
    setLayersVisible(map, LAYERS.fastest, !isBlind);
    setLayersVisible(map, LAYERS.fastestGap, !isBlind);
    setLayersVisible(map, LAYERS.dhundh, !isBlind);
    setLayersVisible(map, LAYERS.dhundhGap, !isBlind);
    setLayersVisible(map, LAYERS.stops, true);

    const m = markersRef.current;
    if (m) {
      m.pickup.getElement().style.display = isBlind ? 'none' : '';
      m.drop.getElement().style.display = isBlind ? 'none' : '';
      m.suggestion.getElement().style.display = isBlind ? '' : 'none';
    }
  }, [tab, mapReady, blind]);

  // ---- camera -------------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    const p = planRef.current;
    const b = blindRef.current;
    if (!map || !mapReady || !p || !b) return;

    const padding = isMobile
      ? { top: 64, bottom: Math.round(window.innerHeight * 0.56), left: 24, right: 24 }
      : { top: 64, bottom: 64, left: 448, right: 64 };

    if (tab === 'blind') {
      fitToCoords(map, b.roads.flatMap((r) => r.coords), padding, { duration: reduced ? 0 : 700, maxZoom: 13.6 });
    } else {
      const all = [...p.fastest.geometry, ...p.dhundh.geometry];
      fitToCoords(map, all, padding, { duration: reduced ? 0 : 700, maxZoom: 14.2 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, mapReady, isMobile, reduced]);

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

  // ---- tweened result numbers ---------------------------------------------
  const targets = useMemo(
    () =>
      plan
        ? [plan.fastest.longestGapM, plan.dhundh.longestGapM, plan.extraMinutes, plan.arrivalMin, plan.fastestArrivalMin]
        : [0, 0, 0, 0, 0],
    [plan],
  );
  const tweened = useTweenedNumbers(targets, 500, !reduced);
  const display = useMemo(
    () => ({
      fastestGap: tweened[0],
      dhundhGap: tweened[1],
      extraMin: tweened[2],
      arrivalMin: tweened[3],
      fastestArrivalMin: tweened[4],
    }),
    [tweened],
  );

  const isBlind = tab === 'blind';
  const fogDensity = fogOn ? (isBlind ? 0.26 : 0.72) : 0;
  const thin = fogOn ? (isBlind ? 0.5 : 1) : 0;

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-night">
      <MapView
        className="absolute inset-0"
        center={[77.217, 28.61]}
        zoom={12.4}
        interactive
        sky
        onReady={handleMapReady}
        ariaLabel="Map of central Delhi showing the fastest route and Dhundh's route"
      />

      <FogCanvas
        tone="dark"
        snow={fogOn && !isBlind}
        density={fogDensity}
        getStops={getFogStops}
        thin={thin}
        amber={fogOn}
        className="z-10"
      />

      <SampleTag className="absolute right-4 top-4 z-20" />
      <MapCredit className={`absolute right-4 z-20 ${isMobile ? 'top-14' : 'bottom-4'}`} />

      {/* Panel — side panel on desktop, bottom sheet on mobile */}
      <aside
        aria-label="Dhundh controls"
        className={
          isMobile
            ? 'absolute inset-x-0 bottom-0 z-30 mx-auto w-full max-w-[620px] px-2 pb-2'
            : 'absolute bottom-4 left-4 top-4 z-30 flex w-[404px] flex-col'
        }
      >
        <div
          className={`holo relative flex min-h-0 flex-col overflow-hidden rounded-2xl ${
            isMobile ? 'rounded-b-2xl' : 'h-full'
          }`}
        >
          {isMobile && (
            <button
              type="button"
              aria-label={sheetOpen ? 'Collapse panel' : 'Expand panel'}
              aria-expanded={sheetOpen}
              onClick={() => setSheetOpen((v) => !v)}
              className="flex w-full justify-center py-2.5"
            >
              <span className="h-1 w-10 rounded-full bg-mist/35" aria-hidden="true" />
            </button>
          )}

          <header className={`flex items-center justify-between px-4 ${isMobile ? 'pb-2' : 'pb-3 pt-4'}`}>
            <Link to="/" aria-label="Back to the story" className="rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky">
              <Logo tone="light" />
            </Link>
            <Link
              to="/"
              className="mono-label inline-flex items-center gap-1.5 rounded-full border border-white/12 px-2.5 py-1.5 text-[10px] text-mist/70 transition-colors duration-200 hover:border-white/25 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
            >
              <span aria-hidden="true">←</span> Story
            </Link>
          </header>

          <div
            role="tablist"
            aria-label="App views"
            className={`mx-4 mb-3 flex gap-1 rounded-xl border border-white/8 bg-night/55 p-1 ${isMobile && !sheetOpen ? 'mb-2' : ''}`}
          >
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => {
                  setTab(t.id);
                  if (isMobile) setSheetOpen(true);
                }}
                className={`flex-1 whitespace-nowrap rounded-lg px-1 py-2 text-[0.74rem] font-medium transition-[background-color,color] duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                  tab === t.id ? 'bg-sky text-night' : 'text-mist/75 hover:bg-white/6 hover:text-frost'
                }`}
              >
                <span className="sm:hidden">{t.short}</span>
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            ))}
          </div>

          {(!isMobile || sheetOpen) && (
            <div
              role="tabpanel"
              className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-5 ${isMobile ? 'max-h-[56dvh]' : ''}`}
            >
              {!plan || !places || !blind ? (
                <div className="flex h-48 items-center justify-center">
                  <span className="mono-label text-mist/70">Loading sample data…</span>
                </div>
              ) : tab === 'planner' ? (
                <PlannerPanel
                  places={places}
                  gapLimit={gapLimit}
                  gapOptions={gapOptions}
                  onGapLimit={setGapLimit}
                  fogOn={fogOn}
                  onFogOn={setFogOn}
                  plan={plan}
                  display={display}
                />
              ) : tab === 'rider' && rider ? (
                <div className="flex flex-col items-center gap-4 py-1">
                  <RiderPhone rider={rider} />
                  <p className="text-center text-[0.78rem] leading-relaxed text-mist/70">
                    One-thumb view for the rider. The next mapped stop and its distance update with the gap slider.
                  </p>
                </div>
              ) : tab === 'customer' ? (
                <div className="flex flex-col items-center gap-4 py-1">
                  <CustomerPhone plan={plan} display={display} />
                  <p className="text-center text-[0.78rem] leading-relaxed text-mist/70">
                    The customer sees the arrival time for Dhundh&rsquo;s route, and how many minutes it adds.
                  </p>
                </div>
              ) : (
                <BlindSpotsPanel blind={blind} />
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
