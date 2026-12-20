import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import FogCanvas from '../../components/FogCanvas';
import ErrorBoundary from '../../components/ErrorBoundary';
import { PhoneFrame } from '../app/PhoneViews';
import {
  formatClock,
  formatGap,
  formatLimit,
  formatMinutes,
  getDefaultGapLimit,
  getGapLimits,
  getPlaces,
  getRiderSnapshot,
  getRouteStops,
  getRoutes,
} from '../../data/dhundh';
import type { GapOption, RoutePlan, RiderSnapshot } from '../../data/dhundh';
import { haversine, lineLength, sliceLine } from '../../lib/geo';
import { COLORS } from '../../lib/mapLayers';
import { useIsMobile, useReducedMotion } from '../../lib/motion';
import { placeLabel } from '../../lib/placeName';
import { makeProjector, pathOf } from '../../lib/svgMap';

gsap.registerPlugin(ScrollTrigger);

interface OptionPlan {
  option: GapOption;
  plan: RoutePlan;
  rider: RiderSnapshot;
}

function RealBadge() {
  return (
    <span
      className="mono-label whitespace-nowrap rounded-full border border-white/15 px-2 py-0.5 text-[9px] text-mist/75"
      aria-label="Real route, Lucknow"
    >
      Real route · Lucknow
    </span>
  );
}

function StatusBar({ time }: { time: string }) {
  return (
    <div className="flex items-center justify-between px-5 pt-3.5 text-[10px] text-mist/75">
      <span className="mono-num">{time}</span>
      <span className="flex items-center gap-1" aria-hidden="true">
        <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
        <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
        <span className="h-1.5 w-1.5 rounded-full bg-mist/80" />
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small SVG map snippets for the phones
// ---------------------------------------------------------------------------

/** Dhundh's route near the rider, with the rider's dot and the next stop glowing amber. */
function RiderMapSnippet({ plan, rider }: { plan: RoutePlan; rider: RiderSnapshot }) {
  const W = 320;
  const H = 220;
  const { slice, stops, proj } = useMemo(() => {
    const geo = plan.dhundh.geometry;
    const total = lineLength(geo);
    const d = total * rider.progress;
    const s = sliceLine(geo, Math.max(0, d - 1100), Math.min(total, d + 1400));
    const st = getRouteStops(plan, 100)
      .filter((r) => r.onDhundh)
      .map((r) => r.stop)
      .filter((stop) => haversine(stop.coord, rider.position) <= 1700);
    const all = [...s, rider.position, ...st.map((x) => x.coord)];
    if (rider.nextStop) all.push(rider.nextStop.coord);
    return { slice: s, stops: st, proj: makeProjector(all, 18, W, H) };
  }, [plan, rider]);

  const rx = proj.x(rider.position[0]);
  const ry = proj.y(rider.position[1]);
  const next = rider.nextStop;

  return (
    <div className="relative h-full w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <defs>
          <radialGradient id="rider-snippet-bg" cx="50%" cy="45%" r="75%">
            <stop offset="0%" stopColor="#13213a" />
            <stop offset="100%" stopColor="#081120" />
          </radialGradient>
        </defs>
        <rect width={W} height={H} fill="url(#rider-snippet-bg)" />
        {/* faint street grid */}
        {[40, 80, 120, 160, 200, 240, 280].map((x) => (
          <line key={`v${x}`} x1={x} x2={x} y1={0} y2={H} stroke="rgba(201,214,227,0.05)" strokeWidth="1" />
        ))}
        {[40, 80, 120, 160, 200].map((y) => (
          <line key={`h${y}`} x1={0} x2={W} y1={y} y2={y} stroke="rgba(201,214,227,0.05)" strokeWidth="1" />
        ))}
        {/* Dhundh's route */}
        <path d={pathOf(slice, proj)} fill="none" stroke={COLORS.sky} strokeOpacity="0.25" strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" />
        <path d={pathOf(slice, proj)} fill="none" stroke={COLORS.sky} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        {/* other mapped stops nearby */}
        {stops
          .filter((s) => s.id !== next?.id)
          .map((s) => (
            <g key={s.id}>
              <circle cx={proj.x(s.coord[0])} cy={proj.y(s.coord[1])} r="7" fill={COLORS.ember} opacity="0.18" />
              <circle cx={proj.x(s.coord[0])} cy={proj.y(s.coord[1])} r="2.8" fill={COLORS.ember} />
            </g>
          ))}
        {/* rider's dot */}
        <circle cx={rx} cy={ry} r="15" fill={COLORS.sky} opacity="0.18" />
        <circle cx={rx} cy={ry} r="7.5" fill={COLORS.ice} stroke={COLORS.sky} strokeWidth="2.6" />
      </svg>
      {/* next mapped stop: glowing amber with pulsing rings */}
      {next && (
        <div
          className="pointer-events-none absolute"
          style={{ left: `${(proj.x(next.coord[0]) / W) * 100}%`, top: `${(proj.y(next.coord[1]) / H) * 100}%` }}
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
                width: 12,
                height: 12,
                margin: '-6px 0 0 -6px',
                borderRadius: '50%',
                background: '#FFB547',
                border: '2px solid #0B1220',
                boxShadow: '0 0 16px rgba(255,181,71,0.95)',
              }}
            />
          </div>
        </div>
      )}
      <span className="mono-label absolute left-2.5 top-2.5 rounded-md border border-white/10 bg-night/70 px-2 py-1 text-[8px] text-mist/80">
        Near rider
      </span>
    </div>
  );
}

/** Small preview of both routes for the customer phone. */
function CustomerRoutePreview({ plan }: { plan: RoutePlan }) {
  const W = 320;
  const H = 150;
  const { proj, stops } = useMemo(() => {
    const all = [...plan.fastest.geometry, ...plan.dhundh.geometry];
    const p = makeProjector(all, 16, W, H);
    const st = getRouteStops(plan, 100)
      .filter((r) => r.onDhundh)
      .map((r) => r.stop);
    return { proj: p, stops: st };
  }, [plan]);

  return (
    <div className="relative h-full w-full">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <rect width={W} height={H} fill="#081120" />
        {/* fastest route: thin dashed mist */}
        <path
          d={pathOf(plan.fastest.geometry, proj)}
          fill="none"
          stroke={COLORS.mist}
          strokeOpacity="0.7"
          strokeWidth="2"
          strokeDasharray="4 3.4"
          strokeLinejoin="round"
        />
        {/* Dhundh's route: thick solid sky with glow */}
        <path d={pathOf(plan.dhundh.geometry, proj)} fill="none" stroke={COLORS.sky} strokeOpacity="0.25" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
        <path d={pathOf(plan.dhundh.geometry, proj)} fill="none" stroke={COLORS.sky} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        {stops.map((s) => (
          <circle key={s.id} cx={proj.x(s.coord[0])} cy={proj.y(s.coord[1])} r="3" fill={COLORS.ember} opacity="0.9" />
        ))}
        <circle cx={proj.x(plan.pickup.coord[0])} cy={proj.y(plan.pickup.coord[1])} r="4" fill={COLORS.ice} stroke={COLORS.sky} strokeWidth="1.6" />
        <circle cx={proj.x(plan.drop.coord[0])} cy={proj.y(plan.drop.coord[1])} r="4" fill={COLORS.ice} stroke={COLORS.sky} strokeWidth="1.6" />
      </svg>
      <span className="mono-label absolute left-2.5 top-2.5 rounded-md border border-white/10 bg-night/70 px-2 py-1 text-[8px] text-mist/80">
        Route preview
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Phones
// ---------------------------------------------------------------------------

const PHONE_WIDTH = 'max-w-[300px] sm:max-w-[330px] lg:max-w-[352px]';

function RiderPhoneMock({ plan, rider }: { plan: RoutePlan; rider: RiderSnapshot }) {
  const dist = Math.round(rider.distanceToNextStopM / 10) * 10;
  const pct = Math.round(rider.progress * 100);
  return (
    <PhoneFrame widthClass={PHONE_WIDTH} label="Rider phone mock-up: next mapped stop, real mapped route">
      <div className="flex h-full flex-col bg-night text-frost">
        <StatusBar time={plan.departureLabel.replace(' AM', '').replace(' PM', '')} />
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-5 pt-6">
          <span className="mono-label whitespace-nowrap text-[9.5px] text-mist/70">Rider view</span>
          <RealBadge />
        </div>

        {/* top half: small dark map snippet of Dhundh's route near the rider */}
        <div className="relative mx-3 mt-3 h-[42%] overflow-hidden rounded-2xl border border-white/10 bg-[#081120]">
          <RiderMapSnippet plan={plan} rider={rider} />
        </div>

        <div className="flex flex-1 flex-col px-5 pb-5 pt-4">
          <div className="mono-label text-[10px] text-mist/75">Next mapped stop</div>
          <div className="mono-num mt-1.5 text-[3.6rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">
            {dist}
            <span className="ml-1 text-[1.35rem] font-normal text-mist/70">m</span>
          </div>
          <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5">
            <span className="h-2.5 w-2.5 flex-none rounded-full bg-ember shadow-[0_0_12px_rgba(255,181,71,0.8)]" aria-hidden="true" />
            <span className="text-[0.85rem] leading-tight text-frost">
              {rider.nextStop ? placeLabel(rider.nextStop.name, rider.nextStop.kind) : 'No mapped stop ahead'}
            </span>
          </div>

          <div className="mt-auto pt-4">
            <div className="relative h-[3px] w-full rounded-full bg-white/12" aria-hidden="true">
              <div className="absolute inset-y-0 left-0 rounded-full bg-sky" style={{ width: `${pct}%` }} />
              <div
                className="absolute top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-night bg-ice"
                style={{ left: `calc(${pct}% - 6px)` }}
              />
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="mono-label text-[9.5px] text-mist/70">Arriving {formatClock(rider.arrivalMin)}</span>
              <span className="mono-num text-[11px] text-sky">{formatMinutes(rider.remainingMin)} left</span>
            </div>
          </div>
        </div>
      </div>
    </PhoneFrame>
  );
}

function CustomerPhoneMock({ plan }: { plan: RoutePlan }) {
  const extra = Math.max(0, Math.round(plan.extraMinutes));
  return (
    <PhoneFrame widthClass={PHONE_WIDTH} label="Customer phone mock-up: arrival time and route preview, real mapped route">
      <div className="flex h-full flex-col bg-night text-frost">
        <StatusBar time={plan.departureLabel.replace(' AM', '').replace(' PM', '')} />
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-5 pt-6">
          <span className="mono-label whitespace-nowrap text-[9.5px] text-mist/70">Customer view</span>
          <RealBadge />
        </div>

        {/* small route preview */}
        <div className="relative mx-3 mt-3 h-[25%] overflow-hidden rounded-2xl border border-white/10 bg-[#081120]">
          <CustomerRoutePreview plan={plan} />
        </div>

        <div className="flex flex-1 flex-col px-5 pb-5 pt-4">
          <div className="mt-auto">
            <div className="mono-label text-[10px] text-mist/75">Arriving</div>
            <div className="mono-num mt-1.5 text-[3.6rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">
              {formatClock(plan.arrivalMin)}
            </div>
            <p className="mt-3 text-[0.95rem] leading-snug text-frost">
              {extra === 0 ? (
                <span className="text-sky">The fastest route already meets this limit. No delay.</span>
              ) : (
                <>
                  Foggy morning.{' '}
                  <span className="text-sky">{extra} min later than the fastest route</span>, so your rider has help
                  closer along the way.
                </>
              )}
            </p>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div>
              <div className="mono-label text-[9px] text-mist/70">Longest gap</div>
              <div className="mono-num mt-1 text-[0.95rem] text-gap">{formatGap(plan.dhundh.longestGapM)}</div>
            </div>
            <div>
              <div className="mono-label text-[9px] text-mist/70">Distance</div>
              <div className="mono-num mt-1 text-[0.95rem] text-frost">{plan.dhundh.distanceKm.toFixed(1)} km</div>
            </div>
          </div>
        </div>
      </div>
    </PhoneFrame>
  );
}

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

interface Lines {
  r: { x1: number; y1: number; x2: number; y2: number };
  c: { x1: number; y1: number; x2: number; y2: number };
}

export default function TwoScreens() {
  const reduced = useReducedMotion();
  const isMobile = useIsMobile();
  const sectionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const riderColRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const custColRef = useRef<HTMLDivElement>(null);
  const riderFloatRef = useRef<HTMLDivElement>(null);
  const custFloatRef = useRef<HTMLDivElement>(null);

  const [options, setOptions] = useState<OptionPlan[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [pulseKey, setPulseKey] = useState(0);
  const [lines, setLines] = useState<Lines | null>(null);
  const [shown, setShown] = useState(false);

  // ---- data: one plan + rider snapshot per gap-limit option ----------------
  useEffect(() => {
    let alive = true;
    (async () => {
      const [{ pickup, drop }, limits] = await Promise.all([getPlaces(), getGapLimits()]);
      const list = await Promise.all(
        limits.map(async (option) => {
          const plan = await getRoutes(pickup, drop, option.limitM);
          const rider = await getRiderSnapshot(plan, 0.54);
          return { option, plan, rider };
        }),
      );
      if (!alive) return;
      const def = getDefaultGapLimit();
      const defIdx = Math.max(0, list.findIndex((o) => o.option.limitM === def));
      setOptions(list);
      setIdx(defIdx);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const current = options ? options[idx] : null;
  const plan = current?.plan ?? null;
  const rider = current?.rider ?? null;

  // ---- reveal on enter (opacity only — transform is used by the float) ------
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // ---- gentle parallax float on scroll --------------------------------------
  useEffect(() => {
    if (reduced) return;
    const el = sectionRef.current;
    if (!el) return;
    const st = ScrollTrigger.create({
      trigger: el,
      start: 'top bottom',
      end: 'bottom top',
      onUpdate: (self) => {
        const p = self.progress * 2 - 1;
        if (riderFloatRef.current) riderFloatRef.current.style.transform = `translate3d(0, ${(-p * 20).toFixed(2)}px, 0)`;
        if (custFloatRef.current) custFloatRef.current.style.transform = `translate3d(0, ${(p * 20).toFixed(2)}px, 0)`;
      },
    });
    return () => {
      st.kill();
    };
  }, [reduced]);

  // ---- measure connector lines from the slider to each phone ----------------
  const measure = useCallback(() => {
    const stage = stageRef.current;
    const r = riderColRef.current?.getBoundingClientRect();
    const s = sliderRef.current?.getBoundingClientRect();
    const c = custColRef.current?.getBoundingClientRect();
    if (!stage || !r || !s || !c) return;
    const o = stage.getBoundingClientRect();
    const rel = (x: number, y: number) => ({ x: x - o.left, y: y - o.top });
    const rCx = r.left + r.width / 2;
    const rCy = r.top + r.height / 2;
    const sCx = s.left + s.width / 2;
    const sCy = s.top + s.height / 2;
    const cCx = c.left + c.width / 2;
    const cCy = c.top + c.height / 2;
    const sideBySide = Math.abs(sCy - rCy) < r.height * 0.75 && Math.abs(sCx - cCx) > 10;
    if (sideBySide) {
      const a1 = rel(sCx, sCy);
      const a2 = rel(r.right, rCy);
      const b1 = rel(sCx, sCy);
      const b2 = rel(c.left, cCy);
      setLines({
        r: { x1: a1.x, y1: a1.y, x2: a2.x, y2: a2.y },
        c: { x1: b1.x, y1: b1.y, x2: b2.x, y2: b2.y },
      });
    } else {
      const a1 = rel(rCx, r.bottom);
      const a2 = rel(sCx, s.top);
      const b1 = rel(sCx, s.bottom);
      const b2 = rel(cCx, c.top);
      setLines({
        r: { x1: a1.x, y1: a1.y, x2: a2.x, y2: a2.y },
        c: { x1: b1.x, y1: b1.y, x2: b2.x, y2: b2.y },
      });
    }
  }, []);

  useLayoutEffect(() => {
    measure();
    const raf = requestAnimationFrame(measure);
    const t = window.setTimeout(measure, 450);
    const ro = new ResizeObserver(() => measure());
    if (stageRef.current) ro.observe(stageRef.current);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure, options, isMobile]);

  const onSlider = (e: ChangeEvent<HTMLInputElement>) => {
    const next = Number(e.target.value);
    if (next === idx) return;
    setIdx(next);
    setPulseKey((k) => k + 1);
  };

  const fillPct = options && options.length > 1 ? (idx / (options.length - 1)) * 100 : 0;
  const limit = current?.option.limitM ?? 0;

  return (
    <section
      ref={sectionRef}
      aria-label="Two screens"
      className="grid-night relative overflow-hidden bg-night px-5 py-24 text-frost sm:px-8 sm:py-32"
    >
      <ErrorBoundary fallback={null}>
        <FogCanvas tone="dark" density={0.4} snow />
      </ErrorBoundary>

      <div className="relative z-10 mx-auto max-w-6xl">
        <div className="reveal-up max-w-3xl" data-shown={shown}>
          <div className="mono-label text-[10px] text-mist/75">Two screens</div>
          <h2 className="display mt-3 text-[clamp(2.3rem,5.2vw,4rem)] text-frost">One route. Two screens.</h2>
          <p className="mt-4 max-w-[52ch] text-[1.05rem] leading-relaxed text-mist">
            The rider leaves with one clear plan. The customer sees the real arrival time from the first minute, so
            nobody has to race the clock.
          </p>
        </div>

        <div
          ref={stageRef}
          className="relative mt-16 flex flex-col items-center gap-7 transition-opacity duration-700 lg:flex-row lg:items-center lg:justify-center lg:gap-6"
          style={{ opacity: shown ? 1 : 0 }}
        >
          {/* pulse overlay: thin sky lines from the slider to each phone */}
          {lines && pulseKey > 0 && (
            <svg
              key={pulseKey}
              className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible"
              aria-hidden="true"
            >
              <line className="sky-pulse-line" pathLength={1} x1={lines.r.x1} y1={lines.r.y1} x2={lines.r.x2} y2={lines.r.y2} />
              <line className="sky-pulse-line" pathLength={1} x1={lines.c.x1} y1={lines.c.y1} x2={lines.c.x2} y2={lines.c.y2} />
            </svg>
          )}

          {/* rider phone */}
          <div ref={riderColRef} className="order-1 flex w-full flex-col items-center lg:w-[352px] lg:shrink-0">
            <div ref={riderFloatRef} style={{ willChange: 'transform' }}>
              <div style={{ transform: 'rotate(4deg)' }}>
                {plan && rider ? (
                  <RiderPhoneMock plan={plan} rider={rider} />
                ) : (
                  <div className={`phone mx-auto w-full ${PHONE_WIDTH}`}>
                    <div className="phone-screen aspect-[9/18.5]" />
                  </div>
                )}
              </div>
            </div>
            <p className="mt-5 max-w-[34ch] text-center text-[0.84rem] leading-relaxed text-mist/80">
              <span className="font-medium text-frost">For the rider:</span> the route, the next mapped stop and the
              gap ahead, planned before leaving. In Hindi or English, read aloud.
            </p>
          </div>

          {/* gap slider between the phones */}
          <div ref={sliderRef} className="order-2 w-full max-w-[300px] shrink-0 lg:mb-10 lg:w-[250px] lg:max-w-none">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="mono-label text-[10px] text-mist/75">Gap slider</span>
              <RealBadge />
            </div>
            <p className="mt-2 text-[0.95rem] leading-snug text-frost">
              Never more than <span className="mono-num whitespace-nowrap text-sky">{formatLimit(limit)}</span> without a
              mapped place to stop.
            </p>
            <input
              type="range"
              min={0}
              max={Math.max(0, (options?.length ?? 1) - 1)}
              step={1}
              value={idx}
              onChange={onSlider}
              disabled={!options}
              aria-label="Gap limit — never more than this far without a place to stop"
              className="gap-slider mt-3"
              style={{ '--fill': `${fillPct}%` } as CSSProperties}
            />
            {options && options.length > 1 && (
              <div className="mono-label flex justify-between text-[9px] text-mist/60" aria-hidden="true">
                <span>{formatLimit(options[0].option.limitM)}</span>
                <span>{formatLimit(options[options.length - 1].option.limitM)}</span>
              </div>
            )}
            {plan && (
              <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[0.82rem]">
                <span className="mono-num text-gap">Longest gap {formatGap(plan.dhundh.longestGapM)}</span>
                <span className="mono-num text-mist">+{formatMinutes(plan.extraMinutes)}</span>
              </div>
            )}
            <p className="mt-4 text-[0.8rem] leading-relaxed text-mist/75">
              One limit. Dhundh plans the route and updates both screens.
            </p>
          </div>

          {/* customer phone */}
          <div ref={custColRef} className="order-3 flex w-full flex-col items-center lg:w-[352px] lg:shrink-0">
            <div ref={custFloatRef} style={{ willChange: 'transform' }}>
              <div style={{ transform: 'rotate(-4deg)' }}>
                {plan ? (
                  <CustomerPhoneMock plan={plan} />
                ) : (
                  <div className={`phone mx-auto w-full ${PHONE_WIDTH}`}>
                    <div className="phone-screen aspect-[9/18.5]" />
                  </div>
                )}
              </div>
            </div>
            <p className="mt-5 max-w-[34ch] text-center text-[0.84rem] leading-relaxed text-mist/80">
              <span className="font-medium text-frost">For the customer:</span> an arrival time that already counts the
              fog.
            </p>
          </div>
        </div>

        <p className="mono-label mt-12 text-center text-[10px] text-mist/70">
          Real mapped data · drag the slider. Rider position is simulated.
        </p>
      </div>
    </section>
  );
}
