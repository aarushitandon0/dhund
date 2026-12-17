import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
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
import { easeOutCubic, lerp } from '../../lib/geo';
import { COLORS } from '../../lib/mapLayers';
import { useReducedMotion } from '../../lib/motion';

gsap.registerPlugin(ScrollTrigger);

const MAP_CREDIT = '© OpenStreetMap contributors';

const formatExtra = (v: number) => `+${formatMinutes(v)}`;
const formatTrips = (v: number) => `${Math.round(v)}`;
const formatGapText = (v: number) => formatGap(v);

// ---------------------------------------------------------------------------
// hooks
// ---------------------------------------------------------------------------

function useReveal<T extends HTMLElement>(threshold = 0.22) {
  const ref = useRef<T | null>(null);
  const [shown, setShown] = useState(false);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // mount the panel's SVG a little before it enters the viewport
    const nearIo = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setNear(true);
          nearIo.disconnect();
        }
      },
      { rootMargin: '400px' },
    );
    nearIo.observe(el);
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
    return () => {
      nearIo.disconnect();
      io.disconnect();
    };
  }, [threshold]);
  return { ref, shown, near };
}

/**
 * Writes a count-up number straight into a DOM node — no React state per
 * animation frame. Counts up from 0 the first time `started` is true, then
 * tweens between values when `target` changes.
 */
function useCountText(target: number, started: boolean, format: (v: number) => string) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement | null>(null);
  const curRef = useRef(0);
  const startedOnceRef = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!started) {
      el.textContent = format(0);
      return;
    }
    if (reduced) {
      curRef.current = target;
      startedOnceRef.current = true;
      el.textContent = format(target);
      return;
    }
    const from = startedOnceRef.current ? curRef.current : 0;
    const dur = startedOnceRef.current ? Math.min(520, 900) : 900;
    startedOnceRef.current = true;
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - t0) / dur));
      const v = lerp(from, target, easeOutCubic(t));
      curRef.current = v;
      el.textContent = format(v);
      if (t < 1) raf = requestAnimationFrame(step);
      else curRef.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, started, reduced, format]);

  return ref;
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
// Static SVG map helpers
// ---------------------------------------------------------------------------

const VB_W = 400;
const VB_H = 310;

interface Projector {
  x: (lng: number) => number;
  y: (lat: number) => number;
}

function makeProjector(coords: LngLat[], pad = 18): Projector {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const c of coords) {
    if (c[0] < minLng) minLng = c[0];
    if (c[1] < minLat) minLat = c[1];
    if (c[0] > maxLng) maxLng = c[0];
    if (c[1] > maxLat) maxLat = c[1];
  }
  const kx = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180));
  const spanX = Math.max(1e-6, (maxLng - minLng) * kx);
  const spanY = Math.max(1e-6, maxLat - minLat);
  const s = Math.min((VB_W - pad * 2) / spanX, (VB_H - pad * 2) / spanY);
  const offX = (VB_W - spanX * s) / 2;
  const offY = (VB_H - spanY * s) / 2;
  return {
    x: (lng) => offX + (lng - minLng) * kx * s,
    y: (lat) => VB_H - offY - (lat - minLat) * s,
  };
}

function pathOf(coords: LngLat[], p: Projector): string {
  if (!coords.length) return '';
  let d = '';
  for (let i = 0; i < coords.length; i++) {
    d += `${i === 0 ? 'M' : 'L'}${p.x(coords[i][0]).toFixed(1)} ${p.y(coords[i][1]).toFixed(1)}`;
    if (i < coords.length - 1) d += ' ';
  }
  return d;
}

function lerpColor(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const c = pa.map((v, i) => Math.round(lerp(v, pb[i], Math.max(0, Math.min(1, t)))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function distColor(dist: number): string {
  if (dist <= 700) return lerpColor(COLORS.sky, '#9fb0cf', dist / 700);
  if (dist <= 1500) return lerpColor('#9fb0cf', COLORS.gap, (dist - 700) / 800);
  return COLORS.gap;
}

/** Faint grid lines behind the drawn routes. */
function SvgGrid() {
  const lines = [];
  for (let x = 40; x < VB_W; x += 40) lines.push(<line key={`v${x}`} x1={x} x2={x} y1={0} y2={VB_H} stroke="rgba(201,214,227,0.07)" strokeWidth="1" />);
  for (let y = 40; y < VB_H; y += 40) lines.push(<line key={`h${y}`} x1={0} x2={VB_W} y1={y} y2={y} stroke="rgba(201,214,227,0.07)" strokeWidth="1" />);
  return <g aria-hidden="true">{lines}</g>;
}

// ---------------------------------------------------------------------------
// Panel 1 — gap-limited router (static SVG, pills toggle with scroll)
// ---------------------------------------------------------------------------

const PILL_LIMITS = [1500, 800, 500];

function GapRouterPanel({ started }: { started: boolean }) {
  const reduced = useReducedMotion();
  const { ref: boxRef, subscribe } = useViewportProgress<HTMLDivElement>(!reduced);
  const plansRef = useRef<Record<number, RoutePlan>>({});
  const [plans, setPlans] = useState<Record<number, RoutePlan> | null>(null);
  const pillRef = useRef(1);
  const [pill, setPill] = useState(1);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { pickup, drop } = await getPlaces();
      const list = await Promise.all(PILL_LIMITS.map((l) => getRoutes(pickup, drop, l)));
      if (!alive) return;
      const map: Record<number, RoutePlan> = {};
      list.forEach((p, i) => (map[PILL_LIMITS[i]] = p));
      plansRef.current = map;
      setPlans(map);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const selectPill = useCallback((index: number) => {
    if (index === pillRef.current) return;
    pillRef.current = index;
    setPill(index);
  }, []);

  // scroll-scrubbed pill toggle
  useEffect(() => {
    if (reduced) return;
    return subscribe((p) => {
      const idx = p < 0.36 ? 0 : p < 0.7 ? 1 : 2;
      selectPill(idx);
    });
  }, [reduced, subscribe, selectPill]);

  const active = plans ? plans[PILL_LIMITS[pill]] : null;
  const proj = useMemo(() => {
    if (!plans) return null;
    const all = PILL_LIMITS.flatMap((l) => [...plans[l].fastest.geometry, ...plans[l].dhundh.geometry]);
    return makeProjector(all, 22);
  }, [plans]);

  const gapVal = useCountText(active?.dhundh.longestGapM ?? 0, started, formatGapText);
  const extraVal = useCountText(active?.extraMinutes ?? 0, started, formatExtra);

  return (
    <div ref={boxRef} className="absolute inset-0 bg-night">
      <SvgGrid />
      {plans && proj && (
        <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid meet" aria-label="Static drawing of the route changing as the gap limit changes">
          {/* fastest route: static in --mist */}
          <path d={pathOf(plans[PILL_LIMITS[1]].fastest.geometry, proj)} fill="none" stroke={COLORS.mist} strokeWidth="2" strokeOpacity="0.45" strokeLinecap="round" strokeLinejoin="round" />
          {/* Dhundh's route for each limit, cross-faded by pill */}
          {PILL_LIMITS.map((limit, i) => {
            const plan = plans[limit];
            return (
              <g key={limit} style={{ opacity: pill === i ? 1 : 0, transition: 'opacity 0.45s cubic-bezier(0.16, 1, 0.3, 1)' }}>
                <path d={pathOf(plan.dhundh.geometry, proj)} fill="none" stroke={COLORS.sky} strokeWidth="9" strokeOpacity="0.16" strokeLinecap="round" strokeLinejoin="round" />
                <path d={pathOf(plan.dhundh.geometry, proj)} fill="none" stroke={COLORS.sky} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
                <path d={pathOf(plan.dhundh.gapSegment, proj)} fill="none" stroke={COLORS.gap} strokeWidth="3.8" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            );
          })}
          {/* mapped stops: amber dots with a soft glow */}
          {plan1Stops(plans).map((s) => (
            <g key={s.id}>
              <circle cx={proj.x(s.coord[0])} cy={proj.y(s.coord[1])} r="7" fill={COLORS.ember} opacity="0.18" />
              <circle cx={proj.x(s.coord[0])} cy={proj.y(s.coord[1])} r="2.2" fill={COLORS.ember} stroke={COLORS.night} strokeWidth="0.8" />
            </g>
          ))}
        </svg>
      )}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgba(11,18,32,0.82),transparent_55%)]" />

      {/* limit pills */}
      <div className="absolute left-2.5 top-2.5 z-10 flex items-center gap-1">
        {PILL_LIMITS.map((limit, i) => (
          <button
            key={limit}
            type="button"
            onClick={() => selectPill(i)}
            className={`mono-num rounded-full border px-2 py-[3px] text-[10px] transition-colors duration-300 ${
              pill === i
                ? 'border-sky bg-sky text-night'
                : 'border-white/15 bg-night/70 text-mist/80 hover:text-frost'
            }`}
          >
            {formatLimit(limit)}
          </button>
        ))}
      </div>

      <SampleTag className="absolute right-2.5 top-2.5 z-10 !gap-1.5 !px-2 !py-1 !text-[8.5px]" />

      <div className="holo absolute bottom-3 left-3 z-10 rounded-lg px-3 py-2.5">
        <div className="flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Longest gap</span>
          <span className="mono-num text-[15px] font-medium leading-none text-gap">
            <span ref={gapVal} />
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Extra time</span>
          <span className="mono-num text-[13px] leading-none text-frost">
            <span ref={extraVal} />
          </span>
        </div>
      </div>

      <span className="pointer-events-none absolute bottom-3 right-3 z-10 font-mono text-[8.5px] text-mist/70">
        {MAP_CREDIT}
      </span>
    </div>
  );
}

function plan1Stops(plans: Record<number, RoutePlan>) {
  return plans[PILL_LIMITS[0]]?.stops ?? [];
}

// ---------------------------------------------------------------------------
// Panel 2 — minutes for metres (SVG curve, dot scrubbed by scroll)
// ---------------------------------------------------------------------------

const CURVE_W = 400;
const CURVE_H = 250;

function MinutesCurvePanel({ started }: { started: boolean }) {
  const reduced = useReducedMotion();
  const { ref: boxRef, subscribe } = useViewportProgress<HTMLDivElement>(!reduced);
  const [data, setData] = useState<{ gapM: number; extraMin: number }[]>([]);
  const dataRef = useRef(data);
  dataRef.current = data;

  const dotRef = useRef<SVGGElement | null>(null);
  const dropRef = useRef<SVGLineElement | null>(null);
  const gapTextRef = useRef<HTMLSpanElement | null>(null);
  const extraTextRef = useRef<HTMLSpanElement | null>(null);
  const scrubRef = useRef(0.5);
  const startedOnceRef = useRef(false);
  const countRafRef = useRef(0);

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

  const W = CURVE_W;
  const H = CURVE_H;
  const padL = 40;
  const padR = 16;
  const padT = 20;
  const padB = 36;
  const maxGap = 4200;
  const maxExtra = 8;
  const x = (gapM: number) => padL + (1 - gapM / maxGap) * (W - padL - padR);
  const y = (extra: number) => H - padB - (extra / maxExtra) * (H - padT - padB);

  // smooth path through the points (Catmull-Rom)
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

  // Update the scrubbed dot and readouts directly in the DOM (no React state per scroll).
  const applyDot = useCallback(
    (scrub: number, scale: number) => {
      const pts = dataRef.current;
      const dotG = dotRef.current;
      const dropLine = dropRef.current;
      const gapEl = gapTextRef.current;
      const extraEl = extraTextRef.current;
      if (pts.length < 2) return;
      const seg = scrub * (pts.length - 1);
      const i = Math.min(pts.length - 2, Math.floor(seg));
      const f = seg - i;
      const gapM = lerp(pts[i].gapM, pts[i + 1].gapM, f);
      const extraMin = lerp(pts[i].extraMin, pts[i + 1].extraMin, f);
      const px = x(gapM);
      const py = y(extraMin);
      if (dotG) dotG.setAttribute('transform', `translate(${px.toFixed(1)} ${py.toFixed(1)})`);
      if (dropLine) {
        dropLine.setAttribute('x1', px.toFixed(1));
        dropLine.setAttribute('x2', px.toFixed(1));
        dropLine.setAttribute('y1', py.toFixed(1));
      }
      if (gapEl) gapEl.textContent = formatGap(gapM * scale);
      if (extraEl) extraEl.textContent = `+${formatMinutes(extraMin * scale)}`;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // initial paint once data arrives
  useEffect(() => {
    if (data.length >= 2) applyDot(scrubRef.current, startedOnceRef.current ? 1 : 0);
  }, [data, applyDot]);

  // scroll scrub -> direct DOM updates
  useEffect(() => {
    if (reduced) return;
    return subscribe((p) => {
      const t = Math.max(0, Math.min(1, (p - 0.18) / 0.64));
      scrubRef.current = t;
      applyDot(t, startedOnceRef.current ? 1 : 0);
    });
  }, [reduced, subscribe, applyDot]);

  // count up when the block first appears
  useEffect(() => {
    if (!started) return;
    if (reduced) {
      startedOnceRef.current = true;
      applyDot(scrubRef.current, 1);
      return;
    }
    if (startedOnceRef.current) return;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - t0) / 900));
      const e = easeOutCubic(t);
      applyDot(scrubRef.current, e);
      if (t < 1) countRafRef.current = requestAnimationFrame(step);
      else startedOnceRef.current = true;
    };
    countRafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(countRafRef.current);
  }, [started, reduced, applyDot]);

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
        <text x={6} y={padT - 8} textAnchor="start" className="mono-label" fontSize="7.5" fill="rgba(201,214,227,0.75)">
          extra
        </text>
        <text x={W - padR} y={H - 4} textAnchor="end" className="mono-label" fontSize="7.5" fill="rgba(201,214,227,0.75)">
          longest gap
        </text>

        {/* the curve */}
        {path && (
          <>
            <path d={path} fill="none" stroke={COLORS.sky} strokeWidth="7" strokeOpacity="0.22" strokeLinecap="round" />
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
            <line ref={dropRef} x1={0} x2={0} y1={0} y2={H - padB} stroke={COLORS.gap} strokeWidth="1.2" strokeDasharray="3 3" opacity="0.85" />
            <g ref={dotRef} transform={`translate(${x(0)} ${y(0)})`}>
              <circle cx="0" cy="0" r="11" fill={COLORS.ice} opacity="0.14" />
              <circle cx="0" cy="0" r="5.2" fill={COLORS.ice} stroke={COLORS.sky} strokeWidth="2" />
            </g>
          </>
        )}
      </svg>

      <div className="holo absolute bottom-3 left-3 z-10 rounded-lg px-3 py-2.5">
        <div className="flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Longest gap</span>
          <span className="mono-num text-[15px] font-medium leading-none text-gap">
            <span ref={gapTextRef} />
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Extra time</span>
          <span className="mono-num text-[13px] leading-none text-frost">
            <span ref={extraTextRef} />
          </span>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel 3 — blind-spot map (static SVG, roads fade sky -> gap, suggested rest point pulses)
// ---------------------------------------------------------------------------

function BlindSpotPanel({ started }: { started: boolean }) {
  const [blind, setBlind] = useState<BlindSpots | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { pickup, drop } = await getPlaces();
      const b = await getBlindSpots(pickup, drop);
      if (!alive) return;
      setBlind(b);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const stops = useMemo(() => getStops(), []);
  const proj = useMemo(() => {
    if (!blind) return null;
    const all = [...blind.roads.flatMap((r) => r.coords), ...stops.map((s) => s.coord), blind.suggestion.coord];
    return makeProjector(all, 22);
  }, [blind, stops]);

  const gapVal = useCountText(blind?.suggestion.sampleGapBeforeM ?? 0, started, formatGapText);
  const tripsVal = useCountText(blind?.suggestion.sampleTripsHelpedPerDay ?? 0, started, formatTrips);

  return (
    <div className="absolute inset-0 bg-night">
      <SvgGrid />
      {blind && proj && (
        <>
          <svg viewBox={`0 0 ${VB_W} ${VB_H}`} className="absolute inset-0 h-full w-full" preserveAspectRatio="xMidYMid meet" aria-label="Static drawing: roads coloured by distance to the nearest mapped stop">
            {blind.roads.map((r, i) => (
              <g key={i}>
                <path d={pathOf(r.coords, proj)} fill="none" stroke={distColor(r.dist)} strokeWidth="8" strokeOpacity="0.16" strokeLinecap="round" strokeLinejoin="round" />
                <path d={pathOf(r.coords, proj)} fill="none" stroke={distColor(r.dist)} strokeWidth="2.2" strokeOpacity="0.85" strokeLinecap="round" strokeLinejoin="round" />
              </g>
            ))}
            {stops.map((s) => (
              <g key={s.id}>
                <circle cx={proj.x(s.coord[0])} cy={proj.y(s.coord[1])} r="6" fill={COLORS.ember} opacity="0.2" />
                <circle cx={proj.x(s.coord[0])} cy={proj.y(s.coord[1])} r="2" fill={COLORS.ember} stroke={COLORS.night} strokeWidth="0.7" />
              </g>
            ))}
          </svg>
          {/* suggested rest point: pulsing ember marker */}
          <div
            className="pointer-events-none absolute"
            style={{
              left: `${(proj.x(blind.suggestion.coord[0]) / VB_W) * 100}%`,
              top: `${(proj.y(blind.suggestion.coord[1]) / VB_H) * 100}%`,
            }}
            aria-hidden="true"
          >
            <div style={{ position: 'relative', width: 14, height: 14, transform: 'translate(-50%, -50%)' }}>
              <span className="ember-pulse" />
              <span className="ember-pulse delay" />
              <span
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: 11,
                  height: 11,
                  margin: '-5.5px 0 0 -5.5px',
                  borderRadius: '50%',
                  background: '#FFB547',
                  border: '2px solid #0B1220',
                  boxShadow: '0 0 16px rgba(255,181,71,0.95)',
                }}
              />
            </div>
          </div>
        </>
      )}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgba(11,18,32,0.82),transparent_55%)]" />
      <SampleTag className="absolute right-2.5 top-2.5 z-10 !gap-1.5 !px-2 !py-1 !text-[8.5px]" />

      <div className="holo absolute bottom-3 left-3 z-10 rounded-lg px-3 py-2.5">
        <div className="flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Gap at suggestion</span>
          <span className="mono-num text-[15px] font-medium leading-none text-gap">
            <span ref={gapVal} />
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline gap-3">
          <span className="mono-label text-[9px] text-mist/70">Trips helped / day</span>
          <span className="mono-num text-[13px] leading-none text-frost">
            <span ref={tripsVal} /> <span className="text-[10px] text-mist/70">sample</span>
          </span>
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
  const { ref, shown, near } = useReveal<HTMLElement>(0.2);
  return (
    <article ref={ref} className="reveal-up" data-shown={shown}>
      <div className="holo relative aspect-[4/3.1] overflow-hidden rounded-2xl">
        {near ? children(shown) : null}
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
