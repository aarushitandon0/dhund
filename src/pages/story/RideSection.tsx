import { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import MapView from '../../components/MapView';
import FogCanvas, { type FogStop } from '../../components/FogCanvas';
import { MapCredit, SampleTag } from '../../components/MapChrome';
import { formatGap, formatMinutes, getPlaces, getRoutes } from '../../data/dhundh';
import type { LngLat, RoutePlan } from '../../data/dhundh';
import { lineLength, pointAtDistance, sliceLineFraction } from '../../lib/geo';
import { IDS, addDhundhLayers, fitToCoords, lineFC } from '../../lib/mapLayers';
import { useIsMobile, useReducedMotion } from '../../lib/motion';
import SwapText from './SwapText';

gsap.registerPlugin(ScrollTrigger);

const STEPS = [
  'A delivery rider heads out into the fog.',
  'The fastest route.',
  'Its longest stretch with nowhere to stop.',
  "Dhundh's route.",
  'A shorter longest gap, for a few more minutes.',
];

const smooth = (t: number) => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};

function gapLabelHtml(value: string) {
  return `
    <div class="holo" style="position:relative;display:flex;align-items:baseline;gap:10px;padding:7px 10px;border-radius:9px;white-space:nowrap">
      <span class="mono-label" style="font-size:9.5px;color:#C9D6E3">LONGEST GAP</span>
      <span class="mono-num" style="font-size:15px;font-weight:500;color:#E86A6A">${value}</span>
    </div>`;
}

const placeHtml = (label: string, name: string, reverse: boolean) => `
  <div style="display:flex;align-items:center;gap:7px;${reverse ? 'flex-direction:row-reverse;' : ''}">
    <span style="width:10px;height:10px;border-radius:50%;background:#D8EEFB;border:2px solid #0B1220;box-shadow:0 0 0 3px rgba(216,238,251,0.22);flex:none"></span>
    <span class="mono-label" style="font-size:9px;padding:3px 6px;border-radius:5px;background:rgba(11,18,32,0.85);color:#F3F7FB;border:1px solid rgba(201,214,227,0.2);white-space:nowrap">${label} · ${name}</span>
  </div>`;

function markerEl(html: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'map-marker';
  el.innerHTML = html;
  return el;
}

export default function RideSection() {
  const reduced = useReducedMotion();
  const isMobile = useIsMobile();

  const sectionRef = useRef<HTMLElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapReadyRef = useRef(false);
  const planRef = useRef<RoutePlan | null>(null);
  const progressRef = useRef(0);
  const stepRef = useRef(0);
  const labelsRef = useRef<{ fastest: HTMLDivElement | null; dhundh: HTMLDivElement | null }>({ fastest: null, dhundh: null });
  const liveFogRef = useRef({ thin: 0, density: 1, snow: true });
  const stickyRef = useRef<HTMLDivElement>(null);
  const camRef = useRef<{ center: LngLat; zoom: number; latShift: number } | null>(null);
  const camRafRef = useRef(0);
  const lastDrawRef = useRef({ fastest: -1, fastestGap: -1, dhundh: -1, dhundhGap: -1, stops: -1 });

  const [plan, setPlan] = useState<RoutePlan | null>(null);
  planRef.current = plan;
  const [step, setStep] = useState(0);
  const [mapInView, setMapInView] = useState(false);

  // Only keep a live map while the ride section is near the screen; the map
  // is destroyed when it leaves and rebuilt if the visitor scrolls back.
  // The generous rootMargin gives it a head start so it is ready on arrival.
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
    }
  }, [mapInView]);

  useEffect(() => () => cancelAnimationFrame(camRafRef.current), []);

  // ---- data ---------------------------------------------------------------
  useEffect(() => {
    let alive = true;
    (async () => {
      const { pickup, drop } = await getPlaces();
      const p = await getRoutes(pickup, drop, 800);
      if (alive) setPlan(p);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // ---- scroll-scrubbed map + card ----------------------------------------
  const applyProgress = useCallback(
    (raw: number) => {
      progressRef.current = raw;
      const p = Math.max(0, Math.min(1, raw));
      const nextStep = Math.min(4, Math.floor(p * 5 + 1e-6));
      if (nextStep !== stepRef.current) {
        stepRef.current = nextStep;
        setStep(nextStep);
      }

      const active = planRef.current;
      const map = mapRef.current;
      if (!active || !map || !mapReadyRef.current) return;

      const fastestDraw = reduced ? (p >= 0.2 ? 1 : 0) : smooth((p - 0.2) / 0.16);
      const fastestGapDraw = reduced ? (p >= 0.4 ? 1 : 0) : smooth((p - 0.4) / 0.06);
      const dhundhDraw = reduced ? (p >= 0.6 ? 1 : 0) : smooth((p - 0.6) / 0.16);
      const dhundhGapDraw = reduced ? (p >= 0.8 ? 1 : 0) : smooth((p - 0.8) / 0.05);
      const stopsLight = reduced ? (p >= 0.6 ? 1 : 0) : smooth((p - 0.62) / 0.14);

      const src = (id: string) => map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      const last = lastDrawRef.current;
      const changed = (key: keyof typeof last, value: number) => {
        if (Math.abs(last[key] - value) < 0.002) return false;
        last[key] = value;
        return true;
      };
      if (changed('fastest', fastestDraw)) {
        src(IDS.fastest)?.setData(lineFC(fastestDraw > 0.004 ? sliceLineFraction(active.fastest.geometry, fastestDraw) : []) as never);
      }
      if (changed('fastestGap', fastestGapDraw)) {
        src(IDS.fastestGap)?.setData(lineFC(fastestGapDraw > 0.004 ? sliceLineFraction(active.fastest.gapSegment, fastestGapDraw) : []) as never);
      }
      if (changed('dhundh', dhundhDraw)) {
        src(IDS.dhundh)?.setData(lineFC(dhundhDraw > 0.004 ? sliceLineFraction(active.dhundh.geometry, dhundhDraw) : []) as never);
      }
      if (changed('dhundhGap', dhundhGapDraw)) {
        src(IDS.dhundhGap)?.setData(lineFC(dhundhGapDraw > 0.004 ? sliceLineFraction(active.dhundh.gapSegment, dhundhGapDraw) : []) as never);
      }

      if (map.getLayer('stops-dot') && changed('stops', stopsLight)) {
        map.setPaintProperty('stops-dot', 'circle-opacity', stopsLight);
        map.setPaintProperty('stops-dot', 'circle-stroke-opacity', stopsLight);
        map.setPaintProperty('stops-glow', 'circle-opacity', 0.34 * stopsLight);
      }

      if (labelsRef.current.fastest) labelsRef.current.fastest.style.opacity = fastestGapDraw > 0.5 ? '1' : '0';
      if (labelsRef.current.dhundh) labelsRef.current.dhundh.style.opacity = dhundhGapDraw > 0.5 ? '1' : '0';

      liveFogRef.current.thin = stopsLight;

      if (reduced) return;

      // camera follows the route, scrubbed to scroll
      const fsLen = lineLength(active.fastest.geometry);
      const dLen = lineLength(active.dhundh.geometry);
      const pickupC = active.pickup.coord;
      const dropC = active.drop.coord;
      const mid: LngLat = [(pickupC[0] + dropC[0]) / 2, (pickupC[1] + dropC[1]) / 2];
      let center: LngLat = pickupC;
      let zoom = 13.8;

      if (p < 0.2) {
        center = [pickupC[0] + 0.006, pickupC[1] + 0.004];
        zoom = 13.9 - 0.6 * smooth(p / 0.2);
      } else if (p < 0.4) {
        const t = smooth((p - 0.2) / 0.2);
        center = pointAtDistance(active.fastest.geometry, fsLen * t);
        zoom = 13.3 - 0.7 * t;
      } else if (p < 0.6) {
        const t = Math.min(1, ((p - 0.4) / 0.2) * 2.2);
        const endC = pointAtDistance(active.fastest.geometry, fsLen);
        const gapC = active.fastest.gapMidpoint;
        center = [endC[0] + (gapC[0] - endC[0]) * smooth(t), endC[1] + (gapC[1] - endC[1]) * smooth(t)];
        zoom = 12.6 + 0.8 * smooth(t);
      } else if (p < 0.8) {
        const t = smooth((p - 0.6) / 0.2);
        const gapC = active.fastest.gapMidpoint;
        const routeC = pointAtDistance(active.dhundh.geometry, dLen * t);
        const blend = Math.min(1, t * 6);
        center = [gapC[0] + (routeC[0] - gapC[0]) * blend, gapC[1] + (routeC[1] - gapC[1]) * blend];
        zoom = 13.4 - 0.8 * t;
      } else {
        const t = smooth((p - 0.8) / 0.2);
        const endC = pointAtDistance(active.dhundh.geometry, dLen);
        center = [endC[0] + (mid[0] - endC[0]) * t, endC[1] + (mid[1] - endC[1]) * t];
        zoom = 12.6 - 0.5 * t;
      }

      // apply the camera at most once per animation frame
      camRef.current = { center, zoom: zoom - (isMobile ? 0.35 : 0), latShift: isMobile ? -0.0075 : 0.0005 };
      if (!camRafRef.current) {
        camRafRef.current = requestAnimationFrame(() => {
          camRafRef.current = 0;
          const cam = camRef.current;
          const m = mapRef.current;
          if (!cam || !m || !mapReadyRef.current) return;
          m.jumpTo({
            center: [cam.center[0], cam.center[1] + cam.latShift],
            zoom: cam.zoom,
            pitch: 55,
            bearing: -18,
          });
        });
      }
    },
    [reduced, isMobile],
  );

  const setupMap = useCallback(
    (map: maplibregl.Map, active: RoutePlan) => {
      addDhundhLayers(
        map,
        { fastest: [], fastestGap: [], dhundh: [], dhundhGap: [], stops: active.stops },
        { withBlind: false },
      );
      if (map.getLayer('stops-dot')) {
        map.setPaintProperty('stops-dot', 'circle-opacity', 0);
        map.setPaintProperty('stops-dot', 'circle-stroke-opacity', 0);
        map.setPaintProperty('stops-glow', 'circle-opacity', 0);
      }

      // gap labels in dark hologram panels
      const fastestEl = markerEl(gapLabelHtml(formatGap(active.fastest.longestGapM)));
      const dhundhEl = markerEl(gapLabelHtml(formatGap(active.dhundh.longestGapM)));
      for (const el of [fastestEl, dhundhEl]) {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.35s ease';
      }
      new maplibregl.Marker({ element: fastestEl, anchor: 'bottom', offset: [0, -14] })
        .setLngLat(active.fastest.gapMidpoint)
        .addTo(map);
      new maplibregl.Marker({ element: dhundhEl, anchor: 'bottom', offset: [0, -14] })
        .setLngLat(active.dhundh.gapMidpoint)
        .addTo(map);
      labelsRef.current = { fastest: fastestEl, dhundh: dhundhEl };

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
    },
    [],
  );

  // reduced motion: no camera moves — frame both routes once, statically
  const frameBothRoutes = useCallback(
    (map: maplibregl.Map, active: RoutePlan) => {
      fitToCoords(map, [...active.fastest.geometry, ...active.dhundh.geometry], isMobile ? { top: 70, bottom: 330, left: 24, right: 24 } : { top: 70, bottom: 220, left: 40, right: 40 }, { pitch: 0, bearing: 0, maxZoom: 13 });
    },
    [isMobile],
  );

  const handleMapReady = useCallback(
    (map: maplibregl.Map) => {
      mapRef.current = map;
      mapReadyRef.current = true;
      lastDrawRef.current = { fastest: -1, fastestGap: -1, dhundh: -1, dhundhGap: -1, stops: -1 };
      const active = planRef.current;
      if (active) {
        setupMap(map, active);
        if (reduced) frameBothRoutes(map, active);
      }
      applyProgress(progressRef.current);
    },
    [applyProgress, setupMap, reduced, frameBothRoutes],
  );

  // if the map was ready before the data arrived
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !plan || !mapReadyRef.current) return;
    if (!map.getSource(IDS.fastest)) {
      setupMap(map, plan);
      if (reduced) frameBothRoutes(map, plan);
    }
    applyProgress(progressRef.current);
  }, [plan, setupMap, applyProgress, reduced, frameBothRoutes]);

  // ---- ScrollTrigger scrub -------------------------------------------------
  useEffect(() => {
    if (!plan) return;
    const el = sectionRef.current;
    if (!el) return;
    const st = ScrollTrigger.create({
      trigger: el,
      start: 'top top',
      end: 'bottom bottom',
      onUpdate: (self) => applyProgress(self.progress),
      onRefresh: (self) => applyProgress(self.progress),
    });
    applyProgress(st.progress);
    return () => {
      st.kill();
    };
  }, [plan, applyProgress]);

  // ---- fog projection --------------------------------------------------------
  const getFogStops = useCallback((): FogStop[] => {
    const map = mapRef.current;
    const active = planRef.current;
    if (!map || !active) return [];
    const w = map.getCanvas().clientWidth;
    const h = map.getCanvas().clientHeight;
    const out: FogStop[] = [];
    for (const s of active.stops) {
      const pt = map.project(s.coord);
      if (pt.x < -80 || pt.y < -80 || pt.x > w + 80 || pt.y > h + 80) continue;
      out.push({ x: pt.x, y: pt.y, r: 52 });
    }
    return out;
  }, []);

  const subs = plan
    ? [
        `5:51 AM · ${plan.pickup.name.toUpperCase()} → ${plan.drop.name.toUpperCase()}`,
        `FASTEST · ${plan.fastest.distanceKm.toFixed(1)} KM · ${formatMinutes(plan.fastest.durationMin).toUpperCase()}`,
        `LONGEST GAP · ${formatGap(plan.fastest.longestGapM)}`,
        `DHUNDH · ${plan.dhundh.distanceKm.toFixed(1)} KM · ${formatMinutes(plan.dhundh.durationMin).toUpperCase()}`,
        `LONGEST GAP ${formatGap(plan.fastest.longestGapM)} → ${formatGap(plan.dhundh.longestGapM)} · EXTRA TIME +${formatMinutes(plan.extraMinutes)}`,
      ]
    : [];

  return (
    <section
      ref={sectionRef}
      id="ride"
      aria-label="The ride"
      className="relative bg-night"
      style={{ height: isMobile ? '360vh' : '500vh' }}
    >
      <div ref={stickyRef} className="sticky top-0 h-[100svh] overflow-hidden bg-night">
        {mapInView && (
          <MapView
            className="absolute inset-0"
            center={[77.196, 28.648]}
            zoom={13.8}
            pitch={reduced ? 0 : 55}
            bearing={reduced ? 0 : -18}
            interactive={false}
            sky
            onReady={handleMapReady}
            ariaLabel="Dark map of central Delhi tilted over the route"
          />
        )}

        {/* heavy fog that thins around mapped stops */}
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

        {/* vignette so the card and labels stay readable */}
        <div
          className="pointer-events-none absolute inset-0 z-20"
          style={{
            background:
              'radial-gradient(ellipse at 55% 42%, transparent 42%, rgba(11,18,32,0.62) 100%), linear-gradient(to top, rgba(11,18,32,0.82) 0%, transparent 38%)',
          }}
          aria-hidden="true"
        />

        <SampleTag className="absolute right-4 top-20 z-30 sm:top-24" />
        <MapCredit className="absolute right-4 top-32 z-30 sm:bottom-4 sm:top-auto" />

        {/* fixed card */}
        <div className="absolute bottom-4 left-4 right-4 z-30 sm:bottom-6 sm:left-6 sm:right-auto sm:w-[440px]">
          <div className="card-frost relative rounded-2xl px-5 py-5 sm:px-6 sm:py-6">
            <div className="flex items-center justify-between gap-4">
              <span className="mono-label text-[10px] text-slate">
                The ride · {String(step + 1).padStart(2, '0')} / 05
              </span>
              <span className="mono-label text-[10px] text-slate">Sample data</span>
            </div>

            <div className="mt-3 min-h-[4.4rem] sm:min-h-[5.2rem]">
              <SwapText
                step={step}
                render={(s) => (
                  <p className="text-[1.42rem] font-medium leading-[1.12] tracking-[-0.025em] text-night sm:text-[1.75rem]">
                    {STEPS[s]}
                  </p>
                )}
              />
            </div>

            <div className="mt-3 min-h-[1.2rem] border-t border-night/10 pt-3">
              {plan && (
                <SwapText
                  step={step}
                  render={(s) => <p className="mono-label text-[10px] text-slate">{subs[s]}</p>}
                />
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
