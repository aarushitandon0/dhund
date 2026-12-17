import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as maplibregl from 'maplibre-gl';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import MapView from '../../components/MapView';
import { SampleTag } from '../../components/MapChrome';
import {
  formatGap,
  formatLimit,
  formatMinutes,
  getBlindSpots,
  getGapLimits,
  getPlaces,
  getRoutes,
  getStops,
} from '../../data/dhundh';
import type { BlindSpots, LngLat, RoutePlan } from '../../data/dhundh';
import { easeOutCubic, lerp, lerpLngLat, resampleLine } from '../../lib/geo';
import { COLORS, fitToCoords, lineFC, stopsFC } from '../../lib/mapLayers';
import { useReducedMotion } from '../../lib/motion';

gsap.registerPlugin(ScrollTrigger);

const MAP_CREDIT = '© OpenStreetMap contributors';

// ---------------------------------------------------------------------------
// hooks
// ---------------------------------------------------------------------------

function useReveal<T extends HTMLElement>(threshold = 0.22) {
  const ref = useRef<T | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return { ref, shown };
}

/** Counts up from 0 when `started`, then tweens between values. */
function useAnimatedNumber(target: number, started: boolean, duration = 900): number {
  const reduced = useReducedMotion();
  const [val, setVal] = useState(0);
  const curRef = useRef(0);
  const rafRef = useRef(0);
  useEffect(() => {
    if (!started) return;
    if (reduced) {
      curRef.current = target;
      setVal(target);
      return;
    }
    const from = curRef.current;
    const t0 = performance.now();
    const dur = from === 0 ? duration : Math.min(duration, 520);
    cancelAnimationFrame(rafRef.current);
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - t0) / dur));
      const v = lerp(from, target, easeOutCubic(t));
      curRef.current = v;
      setVal(v);
      if (t < 1) rafRef.current = requestAnimationFrame(step);
      else curRef.current = target;
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [target, started, duration, reduced]);
  return val;
}

/** Progress of an element through the viewport (0 entering bottom, 1 leaving top), scrubbed. */
function useViewportProgress<T extends HTMLElement>(enabled: boolean) {
  const ref = useRef<T | null>(null);
  const progressRef = useRef(0);
  const subsRef = useRef<Set<(p: number) => void>>(new Set());
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const st = ScrollTrigger.create({
      trigger: el,
      start: 'top bottom',
      end: 'bottom top',
      onUpdate: (self) => {
        progressRef.current = self.progress;
        subsRef.current.forEach((fn) => fn(self.progress));
      },
      onRefresh: (self) => {
        progressRef.current = self.progress;
        subsRef.current.forEach((fn) => fn(self.progress));
      },
    });
    return () => st.kill();
  }, [enabled]);
  const subscribe = useCallback((fn: (p: number) => void) => {
    subsRef.current.add(fn);
    fn(progressRef.current);
    return () => {
      subsRef.current.delete(fn);
    };
  }, []);
  return { ref, subscribe, progressRef };
}

// ---------------------------------------------------------------------------
// Panel 1 — gap-limited router (live mini map, pills toggle with scroll)
// ---------------------------------------------------------------------------

const PILL_LIMITS = [1500, 800, 500];

function GapRouterPanel({ started }: { started: boolean }) {
  const reduced = useReducedMotion();
  const { ref: boxRef, subscribe } = useViewportProgress<HTMLDivElement>(!reduced);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapReadyRef = useRef(false);
  const plansRef = useRef<Record<number, RoutePlan>>({});
  const displayedRef = useRef<LngLat[] | null>(null);
  const morphRaf = useRef(0);
  const pillRef = useRef(1);
  const [pill, setPill] = useState(1);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { pickup, drop } = await getPlaces();
      const plans = await Promise.all(PILL_LIMITS.map((l) => getRoutes(pickup, drop, l)));
      if (!alive) return;
      const map: Record<number, RoutePlan> = {};
      plans.forEach((p, i) => (map[PILL_LIMITS[i]] = p));
      plansRef.current = map;
      const mapInst = mapRef.current;
      if (mapInst && mapReadyRef.current) initLayers(mapInst);
      applyPill(map[pillRef.current] ?? plans[1], false);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const initLayers = useCallback((map: maplibregl.Map) => {
    const plan = plansRef.current[PILL_LIMITS[pillRef.current]];
    if (!plan || map.getSource('p1-fastest')) return;
    map.addSource('p1-fastest', { type: 'geojson', data: lineFC(plan.fastest.geometry) as never });
    map.addSource('p1-dhundh', { type: 'geojson', data: lineFC(plan.dhundh.geometry) as never });
    map.addSource('p1-gap', { type: 'geojson', data: lineFC(plan.dhundh.gapSegment) as never });
    map.addSource('p1-stops', { type: 'geojson', data: stopsFC(plan.stops) as never });
    map.addLayer({
      id: 'p1-fastest-line',
      type: 'line',
      source: 'p1-fastest',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': COLORS.mist, 'line-width': 2, 'line-opacity': 0.5 },
    } as maplibregl.LayerSpecification);
    map.addLayer({
      id: 'p1-dhundh-glow',
      type: 'line',
      source: 'p1-dhundh',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': COLORS.sky, 'line-width': 9, 'line-blur': 8, 'line-opacity': 0.3 },
    } as maplibregl.LayerSpecification);
    map.addLayer({
      id: 'p1-dhundh-line',
      type: 'line',
      source: 'p1-dhundh',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': COLORS.sky, 'line-width': 3.2, 'line-opacity': 1 },
    } as maplibregl.LayerSpecification);
    map.addLayer({
      id: 'p1-gap-line',
      type: 'line',
      source: 'p1-gap',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': COLORS.gap, 'line-width': 4.2, 'line-opacity': 1 },
    } as maplibregl.LayerSpecification);
    map.addLayer({
      id: 'p1-stops-glow',
      type: 'circle',
      source: 'p1-stops',
      paint: { 'circle-color': COLORS.ember, 'circle-radius': 7, 'circle-blur': 1.1, 'circle-opacity': 0.3 },
    } as maplibregl.LayerSpecification);
    map.addLayer({
      id: 'p1-stops-dot',
      type: 'circle',
      source: 'p1-stops',
      paint: { 'circle-color': COLORS.ember, 'circle-radius': 2.3, 'circle-stroke-color': COLORS.night, 'circle-stroke-width': 0.8 },
    } as maplibregl.LayerSpecification);
    displayedRef.current = plan.dhundh.geometry;
    fitToCoords(map, [...plan.fastest.geometry, ...plan.dhundh.geometry], 14, { maxZoom: 12.9 });
  }, []);

  const applyPill = useCallback(
    (plan: RoutePlan | undefined, animate: boolean) => {
      if (!plan) return;
      const map = mapRef.current;
      if (!map || !mapReadyRef.current) return;
      const dSrc = map.getSource('p1-dhundh') as maplibregl.GeoJSONSource | undefined;
      const gSrc = map.getSource('p1-gap') as maplibregl.GeoJSONSource | undefined;
      if (!dSrc) return;
      gSrc?.setData(lineFC(plan.dhundh.gapSegment) as never);
      const target = plan.dhundh.geometry;
      const from = displayedRef.current;
      cancelAnimationFrame(morphRaf.current);
      if (!animate || reduced || !from) {
        displayedRef.current = target;
        dSrc.setData(lineFC(target) as never);
        return;
      }
      const N = 200;
      const a = resampleLine(from, N);
      const b = resampleLine(target, N);
      const t0 = performance.now();
      const step = (now: number) => {
        const t = Math.max(0, Math.min(1, (now - t0) / 500));
        const e = easeOutCubic(t);
        const cur = a.map((p, i) => lerpLngLat(p, b[i], e));
        displayedRef.current = cur;
        dSrc.setData(lineFC(cur) as never);
        if (t < 1) morphRaf.current = requestAnimationFrame(step);
        else displayedRef.current = target;
      };
      morphRaf.current = requestAnimationFrame(step);
    },
    [reduced],
  );

  const selectPill = useCallback(
    (index: number) => {
      if (index === pillRef.current) return;
      pillRef.current = index;
      setPill(index);
      applyPill(plansRef.current[PILL_LIMITS[index]], true);
    },
    [applyPill],
  );

  // scroll-scrubbed pill toggle
  useEffect(() => {
    if (reduced) return;
    return subscribe((p) => {
      const idx = p < 0.36 ? 0 : p < 0.7 ? 1 : 2;
      selectPill(idx);
    });
  }, [reduced, subscribe, selectPill]);

  const handleReady = useCallback(
    (map: maplibregl.Map) => {
      mapRef.current = map;
      mapReadyRef.current = true;
      initLayers(map);
    },
    [initLayers],
  );

  const current = plansRef.current[PILL_LIMITS[pill]];
  const gapVal = useAnimatedNumber(current?.dhundh.longestGapM ?? 0, started);
  const extraVal = useAnimatedNumber(current?.extraMinutes ?? 0, started);

  return (
    <div ref={boxRef} className="absolute inset-0">
      <MapView
        className="absolute inset-0"
        center={[77.217, 28.61]}
        zoom={12.2}
        interactive={false}
        minimal
        sky={false}
        onReady={handleReady}
        ariaLabel="Small map: the route redraws as the gap limit changes"
      />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgba(11,18,32,0.82),transparent_55%)]" />

      {/* limit pills */}
      <div className="absolute left-3 top-3 z-10 flex items-center gap-1.5">
        {PILL_LIMITS.map((limit, i) => (
          <button
            key={limit}
            type="button"
            onClick={() => selectPill(i)}
            className={`mono-num rounded-full border px-2.5 py-1 text-[11px] transition-colors duration-300 ${
              pill === i
                ? 'border-sky bg-sky text-night'
                : 'border-white/15 bg-night/70 text-mist/80 hover:text-frost'
            }`}
          >
            {formatLimit(limit)}
          </button>
        ))}
      </div>

      <SampleTag className="absolute right-3 top-3 z-10 !text-[9px]" />

      <div className="holo absolute bottom-3 left-3 z-10 rounded-lg px-3 py-2.5">
        <div className="flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Longest gap</span>
          <span className="mono-num text-[15px] font-medium leading-none text-gap">{formatGap(gapVal)}</span>
        </div>
        <div className="mt-1.5 flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Extra time</span>
          <span className="mono-num text-[13px] leading-none text-frost">+{formatMinutes(extraVal)}</span>
        </div>
      </div>

      <span className="pointer-events-none absolute bottom-3 right-3 z-10 font-mono text-[8.5px] text-mist/70">
        {MAP_CREDIT}
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel 2 — minutes for metres (SVG curve, dot scrubbed by scroll)
// ---------------------------------------------------------------------------

function MinutesCurvePanel({ started }: { started: boolean }) {
  const reduced = useReducedMotion();
  const { ref: boxRef, subscribe } = useViewportProgress<HTMLDivElement>(!reduced);
  const [data, setData] = useState<{ gapM: number; extraMin: number }[]>([]);
  const [scrub, setScrub] = useState(0.5);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { pickup, drop } = await getPlaces();
      const limits = await getGapLimits();
      const plans = await Promise.all(limits.map((o) => getRoutes(pickup, drop, o.limitM)));
      if (!alive) return;
      const pts = [
        ...plans.map((p) => ({ gapM: p.dhundh.longestGapM, extraMin: p.extraMinutes })),
        { gapM: plans[0].fastest.longestGapM, extraMin: 0 },
      ].sort((a, b) => b.gapM - a.gapM);
      setData(pts);
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (reduced) return;
    return subscribe((p) => {
      // dot travels the curve as the block passes through the viewport
      const t = Math.max(0, Math.min(1, (p - 0.18) / 0.64));
      setScrub(t);
    });
  }, [reduced, subscribe]);

  const W = 400;
  const H = 250;
  const padL = 40;
  const padR = 16;
  const padT = 20;
  const padB = 36;
  const maxGap = 4200;
  const maxExtra = 8;
  const x = (gapM: number) => padL + (1 - gapM / maxGap) * (W - padL - padR);
  const y = (extra: number) => H - padB - (extra / maxExtra) * (H - padT - padB);

  // smooth path through the points (monotone-ish cubic using Catmull-Rom)
  const path = useMemo(() => {
    if (data.length < 2) return '';
    const pts = data.map((d) => [x(d.gapM), y(d.extraMin)] as const);
    let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1x = p1[0] + (p2[0] - p0[0]) / 6;
      const c1y = p1[1] + (p2[1] - p0[1]) / 6;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6;
      const c2y = p2[1] - (p3[1] - p1[1]) / 6;
      d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // position along the point sequence for the scrubbed dot (and the readout)
  const dot = useMemo(() => {
    if (data.length < 2) return { x: 0, y: 0, gapM: 0, extraMin: 0 };
    const seg = scrub * (data.length - 1);
    const i = Math.min(data.length - 2, Math.floor(seg));
    const f = seg - i;
    const a = data[i];
    const b = data[i + 1];
    const gapM = lerp(a.gapM, b.gapM, f);
    const extraMin = lerp(a.extraMin, b.extraMin, f);
    return { x: x(gapM), y: y(extraMin), gapM, extraMin };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, scrub]);

  const countExtra = useAnimatedNumber(dot.extraMin, started, 700);
  const countGap = useAnimatedNumber(dot.gapM, started, 700);

  return (
    <div ref={boxRef} className="absolute inset-0 bg-deep/60">
      <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 40%, rgba(124,196,240,0.10), transparent 70%)' }} />
      <span className="mono-label absolute right-3 top-3 z-10 rounded-md border border-white/12 px-2 py-1 text-[9px] text-mist/75">
        Sample curve
      </span>

      <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid meet" aria-label="Curve of extra minutes against longest gap">
        {/* grid */}
        {[0, 2, 4, 6, 8].map((m) => (
          <g key={m}>
            <line x1={padL} x2={W - padR} y1={y(m)} y2={y(m)} stroke="rgba(201,214,227,0.10)" strokeWidth="1" />
            <text x={padL - 8} y={y(m) + 3} textAnchor="end" className="mono-num" fontSize="8.5" fill="rgba(201,214,227,0.78)">
              +{m}
            </text>
          </g>
        ))}
        {[0, 1000, 2000, 3000, 4000].map((g) => (
          <g key={g}>
            <line x1={x(g)} x2={x(g)} y1={padT} y2={H - padB} stroke="rgba(201,214,227,0.07)" strokeWidth="1" />
            <text x={x(g)} y={H - padB + 14} textAnchor="middle" className="mono-num" fontSize="8.5" fill="rgba(201,214,227,0.78)">
              {g === 0 ? '0' : `${g / 1000} km`}
            </text>
          </g>
        ))}
        <text x={padL - 8} y={padT - 8} textAnchor="end" className="mono-label" fontSize="7.5" fill="rgba(201,214,227,0.75)">
          extra
        </text>
        <text x={W - padR} y={H - 4} textAnchor="end" className="mono-label" fontSize="7.5" fill="rgba(201,214,227,0.75)">
          longest gap
        </text>

        {/* the curve */}
        {path && (
          <>
            <path d={path} fill="none" stroke={COLORS.sky} strokeWidth="7" strokeOpacity="0.22" strokeLinecap="round" style={{ filter: 'blur(4px)' }} />
            <path d={path} fill="none" stroke={COLORS.sky} strokeWidth="2.4" strokeLinecap="round" />
          </>
        )}

        {/* sample points */}
        {data.map((d, i) => (
          <circle key={i} cx={x(d.gapM)} cy={y(d.extraMin)} r="3" fill={COLORS.night} stroke={COLORS.mist} strokeWidth="1.4" />
        ))}

        {/* scrubbed dot: coral drop line marks the longest gap on the x axis */}
        {data.length > 0 && (
          <>
            <line x1={dot.x} x2={dot.x} y1={dot.y} y2={H - padB} stroke={COLORS.gap} strokeWidth="1.2" strokeDasharray="3 3" opacity="0.85" />
            <circle cx={dot.x} cy={dot.y} r="11" fill={COLORS.ice} opacity="0.14" />
            <circle cx={dot.x} cy={dot.y} r="5.2" fill={COLORS.ice} stroke={COLORS.sky} strokeWidth="2" />
          </>
        )}
      </svg>

      <div className="holo absolute bottom-3 left-3 z-10 rounded-lg px-3 py-2.5">
        <div className="flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Longest gap</span>
          <span className="mono-num text-[15px] font-medium leading-none text-gap">{formatGap(countGap)}</span>
        </div>
        <div className="mt-1.5 flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Extra time</span>
          <span className="mono-num text-[13px] leading-none text-frost">+{formatMinutes(countExtra)}</span>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel 3 — blind-spot map (roads fade sky -> gap, suggested rest point pulses)
// ---------------------------------------------------------------------------

const blindColorExpr = ['interpolate', ['linear'], ['get', 'dist'], 0, COLORS.sky, 700, '#9fb0cf', 1500, COLORS.gap, 2600, COLORS.gap];

function BlindSpotPanel({ started }: { started: boolean }) {
  const mapRef = useRef<maplibregl.Map | null>(null);
  const blindRef = useRef<BlindSpots | null>(null);
  const [blind, setBlind] = useState<BlindSpots | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { pickup, drop } = await getPlaces();
      const b = await getBlindSpots(pickup, drop);
      if (!alive) return;
      blindRef.current = b;
      setBlind(b);
      const map = mapRef.current;
      if (map && map.isStyleLoaded()) initLayers(map, b);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const initLayers = useCallback((map: maplibregl.Map, b: BlindSpots) => {
    if (map.getSource('p3-blind')) return;
    map.addSource('p3-blind', { type: 'geojson', data: { type: 'FeatureCollection', features: b.roads.map((r) => ({ type: 'Feature', properties: { dist: r.dist }, geometry: { type: 'LineString', coordinates: r.coords } })) } as never });
    map.addSource('p3-stops', { type: 'geojson', data: stopsFC(getStops()) as never });
    map.addLayer({
      id: 'p3-blind-glow',
      type: 'line',
      source: 'p3-blind',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': blindColorExpr as never, 'line-width': 11, 'line-blur': 10, 'line-opacity': 0.25 },
    } as maplibregl.LayerSpecification);
    map.addLayer({
      id: 'p3-blind-line',
      type: 'line',
      source: 'p3-blind',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': blindColorExpr as never, 'line-width': 2.4, 'line-opacity': 0.85 },
    } as maplibregl.LayerSpecification);
    map.addLayer({
      id: 'p3-stops-glow',
      type: 'circle',
      source: 'p3-stops',
      paint: { 'circle-color': COLORS.ember, 'circle-radius': 6, 'circle-blur': 1.1, 'circle-opacity': 0.28 },
    } as maplibregl.LayerSpecification);
    map.addLayer({
      id: 'p3-stops-dot',
      type: 'circle',
      source: 'p3-stops',
      paint: { 'circle-color': COLORS.ember, 'circle-radius': 2.1, 'circle-stroke-color': COLORS.night, 'circle-stroke-width': 0.7 },
    } as maplibregl.LayerSpecification);

    const el = document.createElement('div');
    el.className = 'map-marker';
    el.innerHTML = `
      <div style="position:relative;width:14px;height:14px">
        <span class="ember-pulse"></span>
        <span class="ember-pulse delay"></span>
        <span style="position:absolute;left:50%;top:50%;width:11px;height:11px;margin:-5.5px 0 0 -5.5px;border-radius:50%;background:#FFB547;border:2px solid #0B1220;box-shadow:0 0 16px rgba(255,181,71,0.95)"></span>
      </div>`;
    new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(b.suggestion.coord).addTo(map);

    fitToCoords(map, b.roads.flatMap((r) => r.coords), 16, { maxZoom: 12.4 });
  }, []);

  const handleReady = useCallback(
    (map: maplibregl.Map) => {
      mapRef.current = map;
      if (blindRef.current) initLayers(map, blindRef.current);
    },
    [initLayers],
  );

  const gapVal = useAnimatedNumber(blind?.suggestion.sampleGapBeforeM ?? 0, started);
  const tripsVal = useAnimatedNumber(blind?.suggestion.sampleTripsHelpedPerDay ?? 0, started);

  return (
    <div className="absolute inset-0">
      <MapView
        className="absolute inset-0"
        center={[77.217, 28.61]}
        zoom={12}
        interactive={false}
        minimal
        sky={false}
        onReady={handleReady}
        ariaLabel="Small map: roads coloured by distance to the nearest mapped stop"
      />
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgba(11,18,32,0.82),transparent_55%)]" />
      <SampleTag className="absolute right-3 top-3 z-10 !text-[9px]" />

      <div className="holo absolute bottom-3 left-3 z-10 rounded-lg px-3 py-2.5">
        <div className="flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Gap at suggestion</span>
          <span className="mono-num text-[15px] font-medium leading-none text-gap">{formatGap(gapVal)}</span>
        </div>
        <div className="mt-1.5 flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Trips helped / day</span>
          <span className="mono-num text-[13px] leading-none text-frost">{Math.round(tripsVal)} <span className="text-mist/70 text-[10px]">sample</span></span>
        </div>
      </div>

      <span className="pointer-events-none absolute bottom-3 right-3 z-10 font-mono text-[8.5px] text-mist/70">
        {MAP_CREDIT}
      </span>
    </div>
  );
}


// ---------------------------------------------------------------------------
// section
// ---------------------------------------------------------------------------

function Block({
  index,
  title,
  description,
  children,
}: {
  index: string;
  title: string;
  description: string;
  children: (started: boolean) => ReactNode;
}) {
  const { ref, shown } = useReveal<HTMLElement>(0.2);
  return (
    <article ref={ref} className="reveal-up" data-shown={shown}>
      <div className="holo relative aspect-[4/3.1] overflow-hidden rounded-2xl">
        {children(shown)}
      </div>
      <div className="mt-5 flex items-baseline gap-3">
        <span className="mono-label text-[10px] text-slate">{index}</span>
        <h3 className="display text-[1.45rem] text-night sm:text-[1.6rem]">{title}</h3>
      </div>
      <p className="mt-2 max-w-[34ch] text-[0.95rem] leading-relaxed text-slate">{description}</p>
    </article>
  );
}

export default function HowItWorks() {
  return (
    <section id="how-it-works" className="grid-frost relative bg-frost px-5 py-24 text-night sm:px-8 sm:py-32">
      <div className="mx-auto max-w-6xl">
        <div className="max-w-2xl">
          <div className="mono-label text-[10px] text-slate">How it works</div>
          <h2 className="display mt-3 text-[clamp(2.1rem,4.6vw,3.4rem)] text-night">Three layers. One job.</h2>
          <p className="mt-4 text-[1.02rem] leading-relaxed text-slate">
            Dhundh finds the quickest route that never goes too long without a mapped place to stop — a hospital, or
            a fuel station or pharmacy mapped open 24/7.
          </p>
        </div>

        <div className="mt-14 grid gap-10 md:grid-cols-3 md:gap-6 lg:gap-8">
          <Block
            index="01"
            title="Gap-limited router"
            description="Finds the quickest route that never goes more than your limit without a mapped place to stop."
          >
            {(started) => <GapRouterPanel started={started} />}
          </Block>
          <Block
            index="02"
            title="Minutes for metres"
            description="Every extra minute can shorten the longest gap. The rider's route and the arrival time update together."
          >
            {(started) => <MinutesCurvePanel started={started} />}
          </Block>
          <Block
            index="03"
            title="Blind-spot map"
            description="Roads are coloured by distance to the nearest mapped stop. One suggested rest point shows where it helps most."
          >
            {(started) => <BlindSpotPanel started={started} />}
          </Block>
        </div>
      </div>
    </section>
  );
}
