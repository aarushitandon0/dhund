import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import MapView from '../../components/MapView';
import ErrorBoundary from '../../components/ErrorBoundary';
import FogCanvas, { type FogStop } from '../../components/FogCanvas';
import { MapCredit } from '../../components/MapChrome';
import RouteLegend from '../../components/RouteLegend';
import {
  formatGap,
  getDefaultGapLimit,
  getPlaces,
  getRideIntro,
  getRideSteps,
  getRouteLabel,
  getRouteStops,
  getRoutes,
  getStoryCityCenter,
} from '../../data/dhundh';
import type { LngLat, RoutePlan, Stop } from '../../data/dhundh';
import { boundsOf, easeOutCubic, lineLength, offsetPoint, pointAtDistance, sliceLineFraction } from '../../lib/geo';
import { RIDE_IDS, RIDE_LAYERS, addRideLayers, lineFC } from '../../lib/mapLayers';
import { useIsMobile, useReducedMotion } from '../../lib/motion';
import SwapText from './SwapText';

gsap.registerPlugin(ScrollTrigger);

type LineKey = 'fastest' | 'fastestGap' | 'dhundh' | 'dhundhGap';

const LINE_KEYS: LineKey[] = ['fastest', 'fastestGap', 'dhundh', 'dhundhGap'];

interface StepState {
  fastest: number;
  fastestGap: number;
  dhundh: number;
  dhundhGap: number;
  stops: number;
  fog: number;
  /** Labels: fastest route, fastest gap, Dhundh route, Dhundh gap. */
  labels: [number, number, number, number];
}

// Each step's resting state. Scroll only picks the step; the transition between
// two steps is played once (camera easeTo + route draw-in + label fade).
const STEP_STATES: StepState[] = [
  // 1 · The fastest route — fastest route draws in
  { fastest: 1, fastestGap: 0, dhundh: 0, dhundhGap: 0, stops: 0, fog: 0, labels: [1, 0, 0, 0] },
  // 2 · In fog, that is the problem — the red stretch (longest gap) lights up
  { fastest: 1, fastestGap: 1, dhundh: 0, dhundhGap: 0, stops: 0, fog: 0, labels: [1, 1, 0, 0] },
  // 3 · Dhundh's route — sky route draws in, stops light up, fog clears
  { fastest: 1, fastestGap: 1, dhundh: 1, dhundhGap: 0, stops: 1, fog: 1, labels: [1, 1, 1, 0] },
  // 4 · What the extra minutes buy — Dhundh's shorter gap joins it
  { fastest: 1, fastestGap: 1, dhundh: 1, dhundhGap: 1, stops: 1, fog: 1, labels: [1, 1, 1, 1] },
  // 5 · The customer knows — everything stays on screen
  { fastest: 1, fastestGap: 1, dhundh: 1, dhundhGap: 1, stops: 1, fog: 1, labels: [1, 1, 1, 1] },
];

const PITCH = 45;
const BEARING = -18;
const FOG_CLEAR_RADIUS_M = 150;
const DOT_LOOP_S = 16;

const C_MIST = '#C9D6E3';
const C_SKY = '#7CC4F0';

function routeLabelHtml(text: string, color: string) {
  return `
    <div style="pointer-events:none;padding:5px 9px;border-radius:7px;background:rgba(11,18,32,0.82);border:1px solid ${color}55;white-space:nowrap">
      <span class="mono-label" style="font-size:10px;letter-spacing:0.12em;color:${color};text-transform:none">${text}</span>
    </div>`;
}

function gapLabelHtml(value: string, color: string) {
  return `
    <div class="holo" style="pointer-events:none;position:relative;display:flex;align-items:baseline;gap:8px;padding:6px 10px;border-radius:9px;white-space:nowrap;border-color:${color}55">
      <span class="mono-label" style="font-size:9.5px;color:rgba(201,214,227,0.75)">LONGEST GAP</span>
      <span class="mono-num" style="font-size:15px;font-weight:500;color:${color}">${value}</span>
    </div>`;
}

const placeHtml = (label: string, name: string, reverse: boolean) => `
  <div style="pointer-events:none;display:flex;align-items:center;gap:7px;${reverse ? 'flex-direction:row-reverse;' : ''}">
    <span style="width:10px;height:10px;border-radius:50%;background:#D8EEFB;border:2px solid #0B1220;box-shadow:0 0 0 3px rgba(216,238,251,0.22);flex:none"></span>
    <span class="mono-label" style="font-size:9px;padding:3px 6px;border-radius:5px;background:rgba(11,18,32,0.85);color:#F3F7FB;border:1px solid rgba(201,214,227,0.2);white-space:nowrap">${label} · ${name}</span>
  </div>`;

function markerEl(html: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'map-marker';
  el.innerHTML = html;
  return el;
}

function lineCoords(plan: RoutePlan, key: LineKey): LngLat[] {
  if (key === 'fastest') return plan.fastest.geometry;
  if (key === 'fastestGap') return plan.fastest.gapSegment;
  if (key === 'dhundh') return plan.dhundh.geometry;
  return plan.dhundh.gapSegment;
}

function applyLine(map: maplibregl.Map, plan: RoutePlan, key: LineKey, v: number) {
  const src = map.getSource(RIDE_IDS[key]) as maplibregl.GeoJSONSource | undefined;
  if (!src) return;
  const coords = lineCoords(plan, key);
  src.setData(lineFC(v > 0.004 ? sliceLineFraction(coords, v) : []) as never);
  if (key === 'dhundh' && map.getLayer(RIDE_LAYERS.dhundhGlow)) {
    map.setPaintProperty(RIDE_LAYERS.dhundhGlow, 'line-opacity', 0.34 * v);
  }
}

function applyStops(map: maplibregl.Map, v: number) {
  if (map.getLayer(RIDE_LAYERS.stopsOn)) {
    map.setPaintProperty(RIDE_LAYERS.stopsOn, 'circle-opacity', v);
    map.setPaintProperty(RIDE_LAYERS.stopsOn, 'circle-stroke-opacity', v);
  }
  if (map.getLayer(RIDE_LAYERS.stopsOnGlow)) {
    map.setPaintProperty(RIDE_LAYERS.stopsOnGlow, 'circle-opacity', 0.38 * v);
  }
}

interface Labels {
  fastestRoute: HTMLDivElement | null;
  fastestGap: HTMLDivElement | null;
  dhundhRoute: HTMLDivElement | null;
  dhundhGap: HTMLDivElement | null;
}

function applyLabels(labels: Labels, on: [number, number, number, number]) {
  const list: (HTMLDivElement | null)[] = [labels.fastestRoute, labels.fastestGap, labels.dhundhRoute, labels.dhundhGap];
  list.forEach((el, i) => {
    const inner = el?.firstElementChild as HTMLElement | null;
    if (inner) inner.style.opacity = on[i] ? '1' : '0';
  });
}

export default function RideSection() {
  const reduced = useReducedMotion();
  const isMobile = useIsMobile();

  const sectionRef = useRef<HTMLElement>(null);
  const stickyRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapReadyRef = useRef(false);
  const planRef = useRef<RoutePlan | null>(null);
  const stepRef = useRef(0);
  const lastAppliedRef = useRef(-1);
  const drawRef = useRef<Record<LineKey, number> & { stops: number; fog: number }>({
    fastest: 0,
    fastestGap: 0,
    dhundh: 0,
    dhundhGap: 0,
    stops: 0,
    fog: 0,
  });
  const labelsRef = useRef<Labels>({ fastestRoute: null, fastestGap: null, dhundhRoute: null, dhundhGap: null });
  const liveFogRef = useRef({ thin: 0, density: 1, snow: true });
  const camRef = useRef<{ center: LngLat; zoom: number }[] | null>(null);
  const routeStopsRef = useRef<Stop[]>([]);
  const dotMarkerRef = useRef<maplibregl.Marker | null>(null);
  const dotElRef = useRef<HTMLElement | null>(null);
  const dotRafRef = useRef(0);
  const tweenRef = useRef<gsap.core.Timeline | null>(null);

  const [plan, setPlan] = useState<RoutePlan | null>(null);
  planRef.current = plan;
  const [step, setStep] = useState(0);
  stepRef.current = step;
  const [mapInView, setMapInView] = useState(false);

  const steps = useMemo(() => (plan ? getRideSteps(plan) : []), [plan]);

  // Only keep a live map while the ride section is near the screen.
  useEffect(() => {
    const el = stickyRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => setMapInView(entries[0]?.isIntersecting ?? false),
      { rootMargin: '100% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!mapInView) {
      mapRef.current = null;
      mapReadyRef.current = false;
      lastAppliedRef.current = -1;
      dotMarkerRef.current = null;
      dotElRef.current = null;
    }
  }, [mapInView]);

  // ---- data ---------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    (async () => {
      const { pickup, drop } = await getPlaces();
      const p = await getRoutes(pickup, drop, getDefaultGapLimit());
      if (!alive) return;
      routeStopsRef.current = getRouteStops(p, 100)
        .filter((s) => s.onDhundh)
        .map((s) => s.stop);
      setPlan(p);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // ---- camera targets -----------------------------------------------------
  const computeCameras = useCallback(
    (map: maplibregl.Map, active: RoutePlan) => {
      const padding = isMobile
        ? { top: 80, bottom: 320, left: 20, right: 20 }
        : { top: 72, bottom: 84, left: 44, right: 44 };
      const base = map.cameraForBounds(boundsOf([...active.fastest.geometry, ...active.dhundh.geometry]), {
        padding,
        bearing: BEARING,
        pitch: PITCH,
      });
      if (!base || base.zoom == null || base.center == null) return null;
      const bc = maplibregl.LngLat.convert(base.center);
      const center: LngLat = [bc.lng, bc.lat];
      const zoom = base.zoom;
      const mix = (to: LngLat, k: number): LngLat => [
        center[0] + (to[0] - center[0]) * k,
        center[1] + (to[1] - center[1]) * k,
      ];
      const fastestMid = pointAtDistance(active.fastest.geometry, lineLength(active.fastest.geometry) / 2);
      const dhundhMid = pointAtDistance(active.dhundh.geometry, lineLength(active.dhundh.geometry) / 2);
      return [
        { center: mix(fastestMid, 0.05), zoom: zoom + 0.06 },
        { center: mix(active.fastest.gapMidpoint, 0.06), zoom: zoom + 0.08 },
        { center: mix(dhundhMid, 0.05), zoom: zoom + 0.06 },
        { center, zoom: zoom - 0.02 },
        { center, zoom: zoom - 0.02 },
      ];
    },
    [isMobile],
  );

  const cameraFor = useCallback(
    (map: maplibregl.Map, active: RoutePlan, index: number) => {
      if (!camRef.current) camRef.current = computeCameras(map, active);
      return camRef.current?.[index] ?? null;
    },
    [computeCameras],
  );

  // ---- map setup ----------------------------------------------------------
  const setupMap = useCallback((map: maplibregl.Map, active: RoutePlan) => {
    const routeStops = getRouteStops(active, 100);
    const stopsOn = routeStops.filter((s) => s.onDhundh).map((s) => s.stop);
    const stopsNear = routeStops.filter((s) => !s.onDhundh && s.onFastest).map((s) => s.stop);
    addRideLayers(map, { stopsOn, stopsNear });

    const fade = (el: HTMLDivElement) => {
      const inner = el.firstElementChild as HTMLElement | null;
      if (inner) {
        inner.style.opacity = '0';
        inner.style.transition = 'opacity 0.45s cubic-bezier(0.16, 1, 0.3, 1)';
      }
      return el;
    };

    // route labels at the middle of each route
    const fastestMid = pointAtDistance(active.fastest.geometry, lineLength(active.fastest.geometry) / 2);
    const dhundhMid = pointAtDistance(active.dhundh.geometry, lineLength(active.dhundh.geometry) / 2);
    const fastestRouteEl = fade(markerEl(routeLabelHtml(getRouteLabel('fastest', active.fastest), C_MIST)));
    const dhundhRouteEl = fade(markerEl(routeLabelHtml(getRouteLabel('dhundh', active.dhundh), C_SKY)));
    new maplibregl.Marker({ element: fastestRouteEl, anchor: 'center', offset: [0, -16] }).setLngLat(fastestMid).addTo(map);
    new maplibregl.Marker({ element: dhundhRouteEl, anchor: 'center', offset: [50, 40] }).setLngLat(dhundhMid).addTo(map);

    // LONGEST GAP labels on each route's gap, coloured like its route
    const fastestGapEl = fade(markerEl(gapLabelHtml(formatGap(active.fastest.longestGapM), C_MIST)));
    const dhundhGapEl = fade(markerEl(gapLabelHtml(formatGap(active.dhundh.longestGapM), C_SKY)));
    new maplibregl.Marker({ element: fastestGapEl, anchor: 'bottom', offset: [0, -64] })
      .setLngLat(active.fastest.gapMidpoint)
      .addTo(map);
    new maplibregl.Marker({ element: dhundhGapEl, anchor: 'right', offset: [-14, 0] })
      .setLngLat(active.dhundh.gapMidpoint)
      .addTo(map);

    // trip ends
    new maplibregl.Marker({
      element: markerEl(placeHtml('PICKUP', active.pickup.name.toUpperCase(), false)),
      anchor: 'left',
    })
      .setLngLat(active.pickup.coord)
      .addTo(map);
    new maplibregl.Marker({
      element: markerEl(placeHtml('DROP', active.drop.name.toUpperCase(), true)),
      anchor: 'right',
    })
      .setLngLat(active.drop.coord)
      .addTo(map);

    // small bright dot that travels along Dhundh's route in a slow loop
    const dotWrap = document.createElement('div');
    dotWrap.className = 'map-marker';
    const dotEl = document.createElement('span');
    dotEl.style.cssText =
      'display:block;pointer-events:none;width:11px;height:11px;border-radius:50%;background:#D8EEFB;border:2px solid rgba(124,196,240,0.95);box-shadow:0 0 14px 4px rgba(124,196,240,0.85);opacity:0;transition:opacity 0.4s ease';
    dotWrap.appendChild(dotEl);
    dotMarkerRef.current = new maplibregl.Marker({ element: dotWrap, anchor: 'center' }).setLngLat(active.dhundh.geometry[0]).addTo(map);
    dotElRef.current = dotEl;

    labelsRef.current = {
      fastestRoute: fastestRouteEl,
      fastestGap: fastestGapEl,
      dhundhRoute: dhundhRouteEl,
      dhundhGap: dhundhGapEl,
    };
  }, []);

  // ---- snap (no animation): used on map ready, refresh and reduced motion ---
  const snapToStep = useCallback(
    (map: maplibregl.Map, active: RoutePlan, index: number) => {
      const s = STEP_STATES[index];
      tweenRef.current?.kill();
      drawRef.current.fastest = s.fastest;
      drawRef.current.fastestGap = s.fastestGap;
      drawRef.current.dhundh = s.dhundh;
      drawRef.current.dhundhGap = s.dhundhGap;
      drawRef.current.stops = s.stops;
      drawRef.current.fog = s.fog;
      for (const key of LINE_KEYS) applyLine(map, active, key, drawRef.current[key]);
      applyStops(map, s.stops);
      applyLabels(labelsRef.current, s.labels);
      liveFogRef.current.thin = s.fog;
      const cam = cameraFor(map, active, index);
      if (cam) {
        map.jumpTo({ center: cam.center, zoom: cam.zoom, pitch: reduced ? 0 : PITCH, bearing: reduced ? 0 : BEARING });
      }
    },
    [cameraFor, reduced],
  );

  // ---- transition between steps: played once per step change ---------------
  const animateToStep = useCallback(
    (map: maplibregl.Map, active: RoutePlan, prev: number, next: number) => {
      if (reduced) {
        snapToStep(map, active, next);
        return;
      }
      const target = STEP_STATES[next];
      const cur = drawRef.current;
      tweenRef.current?.kill();

      // The line that belongs to the step being entered (or left, when going
      // back) draws in / retracts over ~1 s. Any other line snaps — so at most
      // one line ever calls setData per frame.
      const changedLines = LINE_KEYS.filter((k) => STEP_STATES[prev][k] !== target[k]);
      const primary: LineKey | null =
        changedLines.length === 1
          ? changedLines[0]
          : next > prev && changedLines.length > 0
            ? changedLines[changedLines.length - 1]
            : null;

      for (const key of LINE_KEYS) {
        if (key === primary) continue;
        if (cur[key] !== target[key]) {
          cur[key] = target[key];
          applyLine(map, active, key, target[key]);
        }
      }

      const proxy = { stops: cur.stops, fog: cur.fog };
      const tl = gsap.timeline();
      if (primary) {
        const from = cur[primary];
        const to = target[primary];
        const lineProxy = { v: from };
        tl.to(
          lineProxy,
          {
            v: to,
            duration: 1,
            ease: 'power3.out',
            onUpdate: () => {
              cur[primary] = lineProxy.v;
              applyLine(map, active, primary, lineProxy.v);
            },
            onComplete: () => {
              cur[primary] = to;
              applyLine(map, active, primary, to);
            },
          },
          0,
        );
      }
      if (proxy.stops !== target.stops) {
        tl.to(
          proxy,
          {
            stops: target.stops,
            duration: 0.9,
            ease: 'power3.out',
            onUpdate: () => {
              cur.stops = proxy.stops;
              applyStops(map, proxy.stops);
            },
          },
          0.1,
        );
      }
      if (proxy.fog !== target.fog) {
        tl.to(
          proxy,
          {
            fog: target.fog,
            duration: 1,
            ease: 'power3.out',
            onUpdate: () => {
              cur.fog = proxy.fog;
              liveFogRef.current.thin = proxy.fog;
            },
          },
          0,
        );
      }
      tweenRef.current = tl;

      applyLabels(labelsRef.current, target.labels);

      const cam = cameraFor(map, active, next);
      if (cam) {
        map.easeTo({
          center: cam.center,
          zoom: cam.zoom,
          pitch: PITCH,
          bearing: BEARING,
          duration: 1200,
          easing: easeOutCubic,
        });
      }
    },
    [cameraFor, reduced, snapToStep],
  );

  const handleMapReady = useCallback(
    (map: maplibregl.Map) => {
      mapRef.current = map;
      mapReadyRef.current = true;
      camRef.current = null;
      const active = planRef.current;
      if (!active) return;
      setupMap(map, active);
      const current = stepRef.current;
      lastAppliedRef.current = current;
      snapToStep(map, active, current);
    },
    [setupMap, snapToStep],
  );

  // step changed -> play that step's transition once
  useEffect(() => {
    const map = mapRef.current;
    const active = planRef.current;
    if (!map || !mapReadyRef.current || !active) return;
    if (lastAppliedRef.current === step) return;
    const prev = lastAppliedRef.current < 0 ? step : lastAppliedRef.current;
    lastAppliedRef.current = step;
    animateToStep(map, active, prev, step);
  }, [step, plan, animateToStep]);

  // ---- ScrollTrigger: scroll only decides which step is active -------------
  useEffect(() => {
    if (!plan) return;
    const el = sectionRef.current;
    if (!el) return;
    const pick = (p: number) => Math.min(4, Math.max(0, Math.floor(p * 5 + 1e-6)));
    const st = ScrollTrigger.create({
      trigger: el,
      start: 'top top',
      end: 'bottom bottom',
      anticipatePin: 1,
      onUpdate: (self) => {
        const next = pick(self.progress);
        setStep((s) => (s === next ? s : next));
      },
      onRefresh: (self) => {
        const next = pick(self.progress);
        setStep((s) => (s === next ? s : next));
        const map = mapRef.current;
        const active = planRef.current;
        if (map && mapReadyRef.current && active && lastAppliedRef.current !== next) {
          lastAppliedRef.current = next;
          snapToStep(map, active, next);
        }
      },
    });
    return () => {
      st.kill();
    };
  }, [plan, snapToStep]);

  // ---- travelling dot loop (DOM marker only; the map stays still) ----------
  useEffect(() => {
    if (reduced) return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const map = mapRef.current;
      const active = planRef.current;
      const marker = dotMarkerRef.current;
      const el = dotElRef.current;
      if (!map || !active || !marker || !el || !mapReadyRef.current || document.hidden) return;
      const shown = drawRef.current.dhundh >= 0.985;
      el.style.opacity = shown ? '1' : '0';
      if (!shown) return;
      const total = lineLength(active.dhundh.geometry);
      const t = ((now - t0) / 1000 / DOT_LOOP_S) % 1;
      marker.setLngLat(pointAtDistance(active.dhundh.geometry, total * t));
    };
    raf = requestAnimationFrame(tick);
    dotRafRef.current = raf;
    return () => cancelAnimationFrame(raf);
  }, [reduced]);

  useEffect(
    () => () => {
      tweenRef.current?.kill();
      cancelAnimationFrame(dotRafRef.current);
    },
    [],
  );

  // ---- fog: clears in ~150 m circles around stops on Dhundh's route only ----
  const getFogStops = useCallback((): FogStop[] => {
    const map = mapRef.current;
    if (!map) return [];
    const w = map.getCanvas().clientWidth;
    const h = map.getCanvas().clientHeight;
    const out: FogStop[] = [];
    for (const s of routeStopsRef.current) {
      const pt = map.project(s.coord);
      if (pt.x < -60 || pt.y < -60 || pt.x > w + 60 || pt.y > h + 60) continue;
      const edge = map.project(offsetPoint(s.coord, FOG_CLEAR_RADIUS_M, 90));
      const rPx = Math.hypot(edge.x - pt.x, edge.y - pt.y);
      out.push({ x: pt.x, y: pt.y, r: Math.max(11, rPx) });
    }
    return out;
  }, []);

  return (
    <section
      ref={sectionRef}
      id="ride"
      aria-label="The ride"
      className="relative bg-night"
      style={{ height: isMobile ? '360vh' : '500vh' }}
    >
      <div ref={stickyRef} className="sticky top-0 h-[100svh] overflow-hidden bg-night">
        {mapInView && plan && (
          <ErrorBoundary fallback={<div className="absolute inset-0 bg-night" aria-hidden="true" />}>
            <MapView
              className="absolute inset-0"
              center={getStoryCityCenter()}
              zoom={13.2}
              pitch={reduced ? 0 : PITCH}
              bearing={reduced ? 0 : BEARING}
              interactive={false}
              sky
              onReady={handleMapReady}
              ariaLabel="Dark map of Lucknow tilted over the route"
            />
          </ErrorBoundary>
        )}

        {/* dim the base map a little more so the routes stand out */}
        <div className="pointer-events-none absolute inset-0 z-[5] bg-[rgba(11,18,32,0.42)]" aria-hidden="true" />

        {/* heavy fog that thins in small circles around stops on Dhundh's route */}
        <ErrorBoundary fallback={null}>
          <FogCanvas
            className="z-10"
            tone="dark"
            snow
            density={1}
            getStops={getFogStops}
            thin={0}
            amber
            liveRef={liveFogRef}
          />
        </ErrorBoundary>

        {/* vignette so the card and labels stay readable */}
        <div
          className="pointer-events-none absolute inset-0 z-20"
          style={{
            background:
              'radial-gradient(ellipse at 55% 42%, transparent 46%, rgba(11,18,32,0.6) 100%), linear-gradient(to top, rgba(11,18,32,0.8) 0%, transparent 38%)',
          }}
          aria-hidden="true"
        />

        <MapCredit className="absolute right-4 top-32 z-30 sm:bottom-4 sm:top-auto" />

        {/* fixed card */}
        <div className="absolute bottom-4 left-4 right-4 z-30 sm:bottom-6 sm:left-6 sm:right-auto sm:w-[470px]">
          {step === 0 && (
            <div className="mb-2.5 flex items-center gap-2 px-1">
              <span className="blink-square blink-square-light" style={{ width: 7, height: 7 }} aria-hidden="true" />
              <span className="mono-label text-[10px] text-ice drop-shadow-[0_1px_4px_rgba(11,18,32,0.9)]">
                {getRideIntro()}
              </span>
            </div>
          )}
          <div className="card-frost relative rounded-2xl px-5 py-5 sm:px-6 sm:py-6">
            <div className="flex items-center justify-between gap-4">
              <span className="mono-label text-[10px] text-slate">
                The ride · {String(step + 1).padStart(2, '0')} / 05
              </span>
            </div>

            <div className="mt-3 min-h-[3.6rem] sm:min-h-[4rem]">
              {steps.length > 0 && (
                <SwapText
                  step={step}
                  render={(s) => (
                    <p className="text-[1.4rem] font-medium leading-[1.12] tracking-[-0.025em] text-night sm:text-[1.65rem]">
                      {steps[s].title}
                    </p>
                  )}
                />
              )}
            </div>

            <div className="mt-2 min-h-[4.1rem]">
              {steps.length > 0 && (
                <SwapText
                  step={step}
                  render={(s) => <p className="text-[0.94rem] leading-relaxed text-slate">{steps[s].body}</p>}
                />
              )}
            </div>

            <div className="mt-3 border-t border-night/10 pt-3">
              <RouteLegend />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
