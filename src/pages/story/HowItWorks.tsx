import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { SampleTag } from '../../components/MapChrome';
import RouteLegend from '../../components/RouteLegend';
import {
  formatGap,
  formatLimit,
  formatMinutes,
  getBlindSpots,
  getDefaultGapLimit,
  getGapLimits,
  getPlaces,
  getRouteStops,
  getRoutes,
  getStopRoadRadiusM,
  getStops,
} from '../../data/dhundh';
import type { BlindSpots, LngLat, RoutePlan } from '../../data/dhundh';
import { easeOutCubic, lerp, morphLines, offsetPoint } from '../../lib/geo';
import { COLORS } from '../../lib/mapLayers';
import { useIsMobile, useReducedMotion } from '../../lib/motion';
import { distColor, makeProjector, pathOf, type Projector } from '../../lib/svgMap';

gsap.registerPlugin(ScrollTrigger);

const MAP_CREDIT = '© OpenStreetMap contributors';

const DEFAULT_LIMIT = formatLimit(getDefaultGapLimit());

const LAYERS = [
  {
    index: '01',
    title: 'A limit on the gap',
    description: `Say “never more than ${DEFAULT_LIMIT} without a stop.” Dhundh finds the quickest route that keeps that promise.`,
    why: 'Not a guess among a few options: the quickest route that obeys the limit, on the mapped data.',
  },
  {
    index: '02',
    title: 'Minutes for metres',
    description:
      'Every route costs time. Dhundh shows the trade: how many extra minutes buy how many fewer metres between stops.',
    why: 'You choose the point on the curve.',
  },
  {
    index: '03',
    title: 'The blind-spot map',
    description: 'Every road is coloured by how far it is from the nearest place to stop.',
    why: 'Then Dhundh suggests the one new rest point that would help the most trips.',
  },
] as const;

const STOP_FOOTNOTE = `A stop is a hospital, or a fuel station or pharmacy mapped as open 24/7, within ${getStopRoadRadiusM()} m of the road.`;

// ---------------------------------------------------------------------------
// Static SVG helpers
// ---------------------------------------------------------------------------

const VB_W = 400;
const VB_H = 310;

/** Faint grid lines behind the drawn routes. */
function SvgGrid() {
  const lines = [];
  for (let x = 40; x < VB_W; x += 40)
    lines.push(<line key={`v${x}`} x1={x} x2={x} y1={0} y2={VB_H} stroke="rgba(201,214,227,0.07)" strokeWidth="1" />);
  for (let y = 40; y < VB_H; y += 40)
    lines.push(<line key={`h${y}`} x1={0} x2={VB_W} y1={y} y2={y} stroke="rgba(201,214,227,0.07)" strokeWidth="1" />);
  return <g aria-hidden="true">{lines}</g>;
}

/** Keep a panel's heavy SVG mounted while it is active and through the 0.6 s crossfade. */
function useLinger(active: boolean, ms = 700) {
  const [shown, setShown] = useState(active);
  useEffect(() => {
    if (active) {
      setShown(true);
      return;
    }
    const t = window.setTimeout(() => setShown(false), ms);
    return () => window.clearTimeout(t);
  }, [active, ms]);
  return shown;
}

function Readout({ rows }: { rows: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="holo absolute bottom-3 left-3 z-10 rounded-xl px-4 py-3">
      {rows.map((r, i) => (
        <div key={r.label} className={`flex items-baseline gap-4 ${i > 0 ? 'mt-2' : ''}`}>
          <span className="mono-label text-[9px] text-mist/75 md:text-[10px]">{r.label}</span>
          <span className={`mono-num text-[1.05rem] font-medium leading-none md:text-[1.35rem] ${r.color ?? 'text-frost'}`}>{r.value}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Layer 1 — gap-limited router (pills are clickable; route redraws)
// ---------------------------------------------------------------------------

const PILL_LIMITS = [1500, 800, 500];

function GapRouterPanel({ active }: { active: boolean }) {
  const reduced = useReducedMotion();
  const show = useLinger(active);
  const [plans, setPlans] = useState<Record<number, RoutePlan> | null>(null);
  const [pill, setPill] = useState(1);
  const pillRef = useRef(1);
  const pathRef = useRef<SVGPathElement | null>(null);
  const glowPathRef = useRef<SVGPathElement | null>(null);
  const gapPathRef = useRef<SVGPathElement | null>(null);
  const shownGeomRef = useRef<LngLat[] | null>(null);
  const rafRef = useRef(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { pickup, drop } = await getPlaces();
      const list = await Promise.all(PILL_LIMITS.map((l) => getRoutes(pickup, drop, l)));
      if (!alive) return;
      const map: Record<number, RoutePlan> = {};
      list.forEach((p, i) => (map[PILL_LIMITS[i]] = p));
      setPlans(map);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const proj: Projector | null = useMemo(() => {
    if (!plans) return null;
    const all = PILL_LIMITS.flatMap((l) => [...plans[l].fastest.geometry, ...plans[l].dhundh.geometry]);
    return makeProjector(all, 30, VB_W, VB_H);
  }, [plans]);

  const selectPill = useCallback(
    (index: number) => {
      if (index === pillRef.current) return;
      pillRef.current = index;
      setPill(index);
    },
    [],
  );

  // Redraw Dhundh's route when the pill changes: morph from the shown shape.
  useEffect(() => {
    if (!show || !plans || !proj) return;
    const target = plans[PILL_LIMITS[pill]].dhundh.geometry;
    const path = pathRef.current;
    const glow = glowPathRef.current;
    const gapPath = gapPathRef.current;
    if (gapPath) gapPath.setAttribute('d', pathOf(plans[PILL_LIMITS[pill]].dhundh.gapSegment, proj));
    if (!path) return;
    const setD = (geom: LngLat[]) => {
      const d = pathOf(geom, proj);
      path.setAttribute('d', d);
      glow?.setAttribute('d', d);
    };
    const from = shownGeomSafe(shownGeomRef.current, plans);
    cancelAnimationFrame(rafRef.current);
    if (reduced || !from) {
      shownGeomRef.current = target;
      setD(target);
      return;
    }
    const t0 = performance.now();
    const dur = 550;
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - t0) / dur));
      const cur = morphLines(from, target, easeOutCubic(t), 220);
      shownGeomRef.current = cur;
      setD(cur);
      if (t < 1) rafRef.current = requestAnimationFrame(step);
      else shownGeomRef.current = target;
    };
    rafRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafRef.current);
  }, [pill, plans, proj, reduced, show]);

  const activePlan = plans ? plans[PILL_LIMITS[pill]] : null;
  const stops = useMemo(() => (activePlan ? getRouteStops(activePlan, 100) : []), [activePlan]);

  return (
    <div className="absolute inset-0 bg-night" aria-hidden={!active}>
      <SvgGrid />
      {show && plans && proj && (
        <svg
          viewBox={`0 0 ${VB_W} ${VB_H}`}
          className="absolute inset-0 h-full w-full"
          preserveAspectRatio="xMidYMid meet"
          aria-label="Static drawing of the route changing as the gap limit changes"
        >
          {/* fastest route: thin dashed mist */}
          <path
            d={pathOf(plans[PILL_LIMITS[1]].fastest.geometry, proj)}
            fill="none"
            stroke={COLORS.mist}
            strokeOpacity="0.7"
            strokeWidth="2"
            strokeDasharray="4 3.4"
            strokeLinejoin="round"
          />
          {/* stops near the fastest route only: small and dim */}
          {stops
            .filter((s) => !s.onDhundh && s.onFastest)
            .map((s) => (
              <circle
                key={s.stop.id}
                cx={proj.x(s.stop.coord[0])}
                cy={proj.y(s.stop.coord[1])}
                r="2"
                fill={COLORS.ember}
                opacity="0.5"
              />
            ))}
          {/* Dhundh's route: soft glow + thick solid sky; gap in coral.
              `d` is set imperatively so the pill change can morph the route. */}
          <path
            ref={glowPathRef}
            d=""
            fill="none"
            stroke={COLORS.sky}
            strokeOpacity="0.22"
            strokeWidth="12"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            ref={pathRef}
            d=""
            fill="none"
            stroke={COLORS.sky}
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            ref={gapPathRef}
            d=""
            fill="none"
            stroke={COLORS.gap}
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* stops on Dhundh's route: full ember dots with a glow */}
          {stops
            .filter((s) => s.onDhundh)
            .map((s) => (
              <g key={s.stop.id}>
                <circle cx={proj.x(s.stop.coord[0])} cy={proj.y(s.stop.coord[1])} r="7" fill={COLORS.ember} opacity="0.22" />
                <circle
                  cx={proj.x(s.stop.coord[0])}
                  cy={proj.y(s.stop.coord[1])}
                  r="2.6"
                  fill={COLORS.ember}
                  stroke={COLORS.night}
                  strokeWidth="0.9"
                />
              </g>
            ))}
        </svg>
      )}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgba(11,18,32,0.82),transparent_52%)]" />

      {/* limit pills — clickable */}
      <div className="absolute left-3 top-3 z-20 flex items-center gap-1 md:left-4 md:top-4 md:gap-1.5">
        {PILL_LIMITS.map((limit, i) => (
          <button
            key={limit}
            type="button"
            onClick={() => selectPill(i)}
            aria-pressed={pill === i}
            tabIndex={active ? 0 : -1}
            className={`mono-num rounded-full border px-3 py-1.5 text-[12px] transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky ${
              pill === i
                ? 'border-sky bg-sky text-night'
                : 'border-white/15 bg-night/70 text-mist/80 hover:text-frost'
            }`}
          >
            {formatLimit(limit)}
          </button>
        ))}
      </div>

      <SampleTag className="absolute right-3 top-3 z-10 !gap-1.5 !px-2 !py-1 !text-[8px] md:right-4 md:top-4 md:!px-2.5 md:!py-1.5 md:!text-[9px]" />

      {activePlan && (
        <Readout
          rows={[
            { label: 'Longest gap', value: formatGap(activePlan.dhundh.longestGapM), color: 'text-gap' },
            { label: 'Extra time', value: `+${formatMinutes(activePlan.extraMinutes)}` },
          ]}
        />
      )}

      <span className="pointer-events-none absolute bottom-2 right-3 z-10 font-mono text-[8px] text-mist/70 md:text-[9px]">{MAP_CREDIT}</span>
    </div>
  );
}

/** Shown geometry, or the default plan's route the first time. */
function shownGeomSafe(shown: LngLat[] | null, plans: Record<number, RoutePlan>): LngLat[] | null {
  return shown ?? plans[PILL_LIMITS[1]]?.dhundh.geometry ?? null;
}

// ---------------------------------------------------------------------------
// Layer 2 — minutes for metres (drag the dot along the curve)
// ---------------------------------------------------------------------------

const CURVE_W = 400;
const CURVE_H = 310;

function MinutesCurvePanel({ active }: { active: boolean }) {
  const show = useLinger(active);
  const [data, setData] = useState<{ gapM: number; extraMin: number }[]>([]);
  const dataRef = useRef(data);
  dataRef.current = data;

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dotRef = useRef<SVGGElement | null>(null);
  const dropRef = useRef<SVGLineElement | null>(null);
  const gapTextRef = useRef<HTMLSpanElement | null>(null);
  const extraTextRef = useRef<HTMLSpanElement | null>(null);
  const gapRef = useRef<number | null>(null);
  const draggingRef = useRef(false);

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
      const def = plans.find((p) => p.gapLimitM === getDefaultGapLimit()) ?? plans[0];
      gapRef.current = def.dhundh.longestGapM;
      setData(pts);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const W = CURVE_W;
  const H = CURVE_H;
  const padL = 52;
  const padR = 22;
  const padT = 34;
  const padB = 72;

  const domain = useMemo(() => {
    const maxGapData = data.reduce((m, d) => Math.max(m, d.gapM), 0);
    const maxExtraData = data.reduce((m, d) => Math.max(m, d.extraMin), 0);
    return {
      maxGap: Math.max(500, Math.ceil(maxGapData / 500) * 500),
      maxExtra: Math.max(2, Math.ceil(maxExtraData / 2) * 2),
    };
  }, [data]);
  const maxGap = domain.maxGap;
  const maxExtra = domain.maxExtra;

  const x = useCallback((gapM: number) => padL + (1 - gapM / maxGap) * (W - padL - padR), [maxGap]);
  const y = useCallback((extra: number) => H - padB - (extra / maxExtra) * (H - padT - padB), [maxExtra]);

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
  }, [data, x, y]);

  // Position the dot and readouts from a gap value.
  const applyGap = useCallback(
    (gapM: number) => {
      const pts = dataRef.current;
      if (pts.length < 2) return;
      const hi = pts[0].gapM;
      const lo = pts[pts.length - 1].gapM;
      const g = Math.max(lo, Math.min(hi, gapM));
      gapRef.current = g;
      let i = 0;
      while (i < pts.length - 2 && g < pts[i + 1].gapM) i++;
      const a = pts[i];
      const b = pts[i + 1];
      const span = a.gapM - b.gapM || 1;
      const f = Math.max(0, Math.min(1, (a.gapM - g) / span));
      const extraMin = lerp(a.extraMin, b.extraMin, f);
      const px = x(g);
      const py = y(extraMin);
      if (dotRef.current) dotRef.current.setAttribute('transform', `translate(${px.toFixed(1)} ${py.toFixed(1)})`);
      if (dropRef.current) {
        dropRef.current.setAttribute('x1', px.toFixed(1));
        dropRef.current.setAttribute('x2', px.toFixed(1));
        dropRef.current.setAttribute('y1', py.toFixed(1));
      }
      if (gapTextRef.current) gapTextRef.current.textContent = formatGap(g);
      if (extraTextRef.current) extraTextRef.current.textContent = `+${formatMinutes(extraMin)}`;
    },
    [x, y],
  );

  useEffect(() => {
    if (show && data.length >= 2) applyGap(gapRef.current ?? data[0].gapM);
  }, [data, applyGap, show]);

  const gapFromClient = useCallback(
    (clientX: number, clientY: number): number | null => {
      const svg = svgRef.current;
      const ctm = svg?.getScreenCTM();
      if (!svg || !ctm) return null;
      const pt = svg.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const loc = pt.matrixTransform(ctm.inverse());
      const t = Math.max(0, Math.min(1, (loc.x - padL) / (W - padL - padR)));
      return (1 - t) * maxGap;
    },
    [maxGap],
  );

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!active) return;
    const g = gapFromClient(e.clientX, e.clientY);
    if (g == null) return;
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // synthetic pointer events have no active pointer to capture
    }
    applyGap(g);
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    const g = gapFromClient(e.clientX, e.clientY);
    if (g != null) applyGap(g);
  };
  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    draggingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };
  const onKeyDown = (e: ReactKeyboardEvent<SVGSVGElement>) => {
    if (!active || dataRef.current.length < 2) return;
    const range = dataRef.current[0].gapM - dataRef.current[dataRef.current.length - 1].gapM;
    const step = range / 20;
    const cur = gapRef.current ?? dataRef.current[0].gapM;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      applyGap(cur + (e.key === 'ArrowLeft' ? step : -step));
    }
  };

  return (
    <div className="absolute inset-0 bg-deep/60" aria-hidden={!active}>
      <div className="absolute inset-0" style={{ background: 'radial-gradient(ellipse at 50% 40%, rgba(124,196,240,0.10), transparent 70%)' }} />
      <span className="mono-label absolute right-4 top-4 z-10 rounded-md border border-white/12 px-2.5 py-1 text-[10px] text-mist/75">
        Sample curve · drag the dot
      </span>

      {show && (
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="absolute inset-0 h-full w-full touch-none"
        preserveAspectRatio="xMidYMid meet"
        style={{ cursor: active ? 'ew-resize' : 'default' }}
        role="slider"
        tabIndex={active ? 0 : -1}
        aria-label="Longest gap: drag or use the arrow keys"
        aria-valuemin={0}
        aria-valuemax={Math.round(maxGap)}
        aria-valuenow={Math.round(gapRef.current ?? 0)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const m = Math.round(maxExtra * f);
          return (
            <g key={`y${f}`}>
              <line x1={padL} x2={W - padR} y1={y(m)} y2={y(m)} stroke="rgba(201,214,227,0.10)" strokeWidth="1" />
              <text x={padL - 9} y={y(m) + 4} textAnchor="end" className="mono-num" fontSize="7.5" fill="rgba(201,214,227,0.78)">
                +{m}
              </text>
            </g>
          );
        })}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const g = Math.round(maxGap * f);
          return (
            <g key={`x${f}`}>
              <line x1={x(g)} x2={x(g)} y1={padT} y2={H - padB} stroke="rgba(201,214,227,0.07)" strokeWidth="1" />
              <text x={x(g)} y={H - padB + 16} textAnchor="middle" className="mono-num" fontSize="7.5" fill="rgba(201,214,227,0.78)">
                {g === 0 ? '0' : formatGap(g)}
              </text>
            </g>
          );
        })}
        <text x={8} y={padT - 12} textAnchor="start" fontFamily="var(--font-mono)" fontSize="7" fill="rgba(201,214,227,0.75)">
          extra min
        </text>
        <text x={W - padR} y={H - 8} textAnchor="end" fontFamily="var(--font-mono)" fontSize="7" fill="rgba(201,214,227,0.75)">
          longest gap
        </text>

        {path && (
          <>
            <path d={path} fill="none" stroke={COLORS.sky} strokeWidth="9" strokeOpacity="0.22" strokeLinecap="round" />
            <path d={path} fill="none" stroke={COLORS.sky} strokeWidth="3" strokeLinecap="round" />
          </>
        )}

        {data.map((d, i) => (
          <circle key={i} cx={x(d.gapM)} cy={y(d.extraMin)} r="3.6" fill={COLORS.night} stroke={COLORS.mist} strokeWidth="1.8" />
        ))}

        {data.length > 0 && (
          <>
            <line ref={dropRef} x1={0} x2={0} y1={0} y2={H - padB} stroke={COLORS.gap} strokeWidth="1.4" strokeDasharray="4 4" opacity="0.85" />
            <g ref={dotRef} transform={`translate(${x(0)} ${y(0)})`}>
              <circle cx="0" cy="0" r="14" fill={COLORS.ice} opacity="0.14" />
              <circle cx="0" cy="0" r="7" fill={COLORS.ice} stroke={COLORS.sky} strokeWidth="2.6" />
            </g>
          </>
        )}
      </svg>
      )}

      {/* live readout values written straight into the DOM */}
      <span className="sr-only" aria-live="polite">
        Longest gap and extra time update as the dot is dragged.
      </span>
      <ReadoutBridge gapRef={gapTextRef} extraRef={extraTextRef} />

    </div>
  );
}

/** Invisible bridge: renders the readout box with refs for direct DOM updates. */
function ReadoutBridge({
  gapRef,
  extraRef,
}: {
  gapRef: RefObject<HTMLSpanElement | null>;
  extraRef: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <div className="holo absolute bottom-3 left-3 z-10 rounded-xl px-4 py-3">
      <div className="flex items-baseline gap-4">
        <span className="mono-label text-[9px] text-mist/75 md:text-[10px]">Longest gap</span>
        <span className="mono-num text-[1.05rem] font-medium leading-none md:text-[1.35rem] text-gap">
          <span ref={gapRef} />
        </span>
      </div>
      <div className="mt-2 flex items-baseline gap-4">
        <span className="mono-label text-[9px] text-mist/75 md:text-[10px]">Extra time</span>
        <span className="mono-num text-[1.05rem] font-medium leading-none md:text-[1.35rem] text-frost">
          <span ref={extraRef} />
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Layer 3 — blind-spot map (roads sky -> gap, suggestion pulses, dashed limit ring)
// ---------------------------------------------------------------------------

export function BlindSpotPanel({ active }: { active: boolean }) {
  const show = useLinger(active);
  const [blind, setBlind] = useState<BlindSpots | null>(null);
  const limitM = getDefaultGapLimit();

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
  const proj: Projector | null = useMemo(() => {
    if (!blind) return null;
    const all = [...blind.roads.flatMap((r) => r.coords), ...stops.map((s) => s.coord), blind.suggestion.coord];
    return makeProjector(all, 22, VB_W, VB_H);
  }, [blind, stops]);

  const ring = useMemo(() => {
    if (!blind || !proj) return null;
    const c = blind.suggestion.coord;
    const edge = offsetPoint(c, limitM, 90);
    const cx = proj.x(c[0]);
    const cy = proj.y(c[1]);
    const r = Math.hypot(proj.x(edge[0]) - cx, proj.y(edge[1]) - cy);
    return { cx, cy, r };
  }, [blind, proj, limitM]);

  return (
    <div className="absolute inset-0 bg-night" aria-hidden={!active}>
      <SvgGrid />
      {show && blind && proj && (
        <>
          <svg
            viewBox={`0 0 ${VB_W} ${VB_H}`}
            className="absolute inset-0 h-full w-full"
            preserveAspectRatio="xMidYMid meet"
            aria-label="Static drawing: roads coloured by distance to the nearest mapped stop, with a dashed ring around the suggested rest point"
          >
            {blind.roads.map((r, i) => (
              <g key={i}>
                <path
                  d={pathOf(r.coords, proj)}
                  fill="none"
                  stroke={distColor(r.dist, blind.thresholds.nearM * 2.8, blind.thresholds.farM)}
                  strokeWidth="10"
                  strokeOpacity="0.16"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={pathOf(r.coords, proj)}
                  fill="none"
                  stroke={distColor(r.dist, blind.thresholds.nearM * 2.8, blind.thresholds.farM)}
                  strokeWidth="2.8"
                  strokeOpacity="0.85"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            ))}
            {/* dashed ring: the roads one new rest point brings within the limit */}
            {ring && (
              <g>
                <circle cx={ring.cx} cy={ring.cy} r={ring.r} fill={COLORS.sky} fillOpacity="0.06" stroke={COLORS.sky} strokeWidth="2" strokeDasharray="7 6" strokeOpacity="0.9" />
                <text x={ring.cx} y={Math.max(12, ring.cy - ring.r - 6)} textAnchor="middle" fontFamily="var(--font-mono)" fontSize="7.5" letterSpacing="0.08em" fill={COLORS.sky}>
                  WITHIN {formatLimit(limitM)}
                </text>
              </g>
            )}
            {stops.map((s) => (
              <g key={s.id}>
                <circle cx={proj.x(s.coord[0])} cy={proj.y(s.coord[1])} r="7" fill={COLORS.ember} opacity="0.2" />
                <circle cx={proj.x(s.coord[0])} cy={proj.y(s.coord[1])} r="2.4" fill={COLORS.ember} stroke={COLORS.night} strokeWidth="0.8" />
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
            <div style={{ position: 'relative', width: 16, height: 16, transform: 'translate(-50%, -50%)' }}>
              <span className="ember-pulse" />
              <span className="ember-pulse delay" />
              <span
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  width: 13,
                  height: 13,
                  margin: '-6.5px 0 0 -6.5px',
                  borderRadius: '50%',
                  background: '#FFB547',
                  border: '2px solid #0B1220',
                  boxShadow: '0 0 18px rgba(255,181,71,0.95)',
                }}
              />
            </div>
          </div>
        </>
      )}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgba(11,18,32,0.82),transparent_55%)]" />
      <SampleTag className="absolute right-3 top-3 z-10 !gap-1.5 !px-2 !py-1 !text-[8px] md:right-4 md:top-4 md:!px-2.5 md:!py-1.5 md:!text-[9px]" />

      {blind && (
        <Readout
          rows={[
            { label: 'Gap at suggestion', value: formatGap(blind.suggestion.sampleGapBeforeM), color: 'text-gap' },
            { label: 'Trips helped / day', value: `${Math.round(blind.suggestion.sampleTripsHelpedPerDay)} sample` },
          ]}
        />
      )}

      <span className="pointer-events-none absolute bottom-2 right-3 z-10 font-mono text-[8px] text-mist/70 md:text-[9px]">{MAP_CREDIT}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

function RowBody({ layer }: { layer: (typeof LAYERS)[number] }) {
  return (
    <>
      <p className="mt-2 max-w-[48ch] text-[0.9rem] leading-relaxed text-slate">{layer.description}</p>
      <p className="mt-2.5 max-w-[48ch] text-[0.88rem] leading-snug text-night">
        <span className="mono-label mr-2 text-[9px] text-slate">Why</span>
        {layer.why}
      </p>
    </>
  );
}

export default function HowItWorks() {
  const isMobile = useIsMobile();
  const reduced = useReducedMotion();
  const sectionRef = useRef<HTMLElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const activeRef = useRef(0);

  // Desktop: pinned section — scroll picks the active layer, progress line follows scroll.
  useEffect(() => {
    if (isMobile) return;
    const el = sectionRef.current;
    if (!el) return;
    const pick = (p: number) => Math.min(2, Math.max(0, Math.floor(p * 3 - 1e-6 + 1e-6)));
    const st = ScrollTrigger.create({
      trigger: el,
      start: 'top top',
      end: 'bottom bottom',
      anticipatePin: 1,
      onUpdate: (self) => {
        const p = self.progress;
        if (progressRef.current) progressRef.current.style.transform = `scaleY(${reduced ? 1 : p.toFixed(4)})`;
        const next = pick(p);
        if (next !== activeRef.current) {
          activeRef.current = next;
          setActive(next);
        }
      },
      onRefresh: (self) => {
        const p = self.progress;
        if (progressRef.current) progressRef.current.style.transform = `scaleY(${reduced ? 1 : p.toFixed(4)})`;
        const next = pick(p);
        if (next !== activeRef.current) {
          activeRef.current = next;
          setActive(next);
        }
      },
    });
    return () => {
      st.kill();
    };
  }, [isMobile, reduced]);

  if (isMobile) {
    return (
      <section id="how-it-works" className="grid-frost relative bg-frost px-5 py-24 text-night">
        <div className="mx-auto max-w-2xl">
          <div className="mono-label text-[10px] text-slate">How it works</div>
          <h2 className="display mt-3 text-[clamp(2.1rem,4.6vw,3.4rem)] text-night">Three ideas. One route.</h2>
          <RouteLegend className="mt-5" />
        </div>

        {LAYERS.map((layer, i) => (
          <article key={layer.index} className="mx-auto mt-12 max-w-2xl">
            <div className="holo relative aspect-[4/3.2] overflow-hidden rounded-2xl">
              {i === 0 && <GapRouterPanel active />}
              {i === 1 && <MinutesCurvePanel active />}
              {i === 2 && <BlindSpotPanel active />}
            </div>
            <div className="mt-5 flex items-baseline gap-3">
              <span className="mono-label text-[10px] text-slate">{layer.index}</span>
              <h3 className="display text-[1.45rem] text-night sm:text-[1.6rem]">{layer.title}</h3>
            </div>
            <RowBody layer={layer} />
          </article>
        ))}
        <p className="mx-auto mt-10 max-w-2xl text-[0.85rem] leading-relaxed text-slate">{STOP_FOOTNOTE}</p>
      </section>
    );
  }

  return (
    <section
      ref={sectionRef}
      id="how-it-works"
      className="relative bg-frost text-night"
      style={{ height: '320vh' }}
    >
      <div className="sticky top-0 h-[100svh] overflow-hidden">
        <div className="grid-frost absolute inset-0" aria-hidden="true" />
        <div className="relative mx-auto flex h-full max-w-[1420px] items-stretch gap-8 px-8 py-14 lg:gap-12 lg:px-12">
          {/* left: heading stays at top, rows below with a thin progress line */}
          <div className="flex w-[35%] max-w-[470px] shrink-0 flex-col pt-4">
            <div className="mono-label text-[10px] text-slate">How it works</div>
            <h2 className="display mt-3 text-[clamp(2.1rem,3.6vw,3.3rem)] text-night">Three ideas. One route.</h2>

            <div className="mt-9 flex min-h-0 flex-1 gap-5">
              <div className="relative w-[2px] shrink-0 overflow-hidden rounded-full bg-night/10" aria-hidden="true">
                <div ref={progressRef} className="absolute inset-0 origin-top rounded-full bg-sky" style={{ transform: 'scaleY(0)' }} />
              </div>
              <div className="flex flex-1 flex-col justify-between pb-4">
                {LAYERS.map((layer, i) => {
                  const on = active === i;
                  return (
                    <div key={layer.index} className="transition-opacity duration-500" style={{ opacity: on ? 1 : 0.38 }}>
                      <div className="flex items-baseline gap-3">
                        <span className="mono-label text-[10px] text-slate">{layer.index}</span>
                        <h3 className="text-[1.3rem] font-medium leading-tight tracking-[-0.02em] text-night">{layer.title}</h3>
                      </div>
                      <div
                        className={`grid transition-[grid-template-rows,opacity] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                          on ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                        }`}
                        aria-hidden={!on}
                      >
                        <div className="overflow-hidden">
                          <RowBody layer={layer} />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <RouteLegend className="mt-5" />
          </div>

          {/* right: one large dark panel that crossfades between the three layers */}
          <div className="flex flex-1 flex-col justify-center self-center">
            <div className="holo relative h-[70vh] min-h-[440px] w-full overflow-hidden rounded-3xl">
              <div
                className="absolute inset-0 transition-opacity duration-[600ms] ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{ opacity: active === 0 ? 1 : 0, pointerEvents: active === 0 ? 'auto' : 'none' }}
              >
                <GapRouterPanel active={active === 0} />
              </div>
              <div
                className="absolute inset-0 transition-opacity duration-[600ms] ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{ opacity: active === 1 ? 1 : 0, pointerEvents: active === 1 ? 'auto' : 'none' }}
              >
                <MinutesCurvePanel active={active === 1} />
              </div>
              <div
                className="absolute inset-0 transition-opacity duration-[600ms] ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{ opacity: active === 2 ? 1 : 0, pointerEvents: active === 2 ? 'auto' : 'none' }}
              >
                <BlindSpotPanel active={active === 2} />
              </div>
            </div>
            <p className="mt-4 text-[0.82rem] leading-relaxed text-slate">{STOP_FOOTNOTE}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
