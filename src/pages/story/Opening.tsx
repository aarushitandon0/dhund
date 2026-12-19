import { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import FogCanvas from '../../components/FogCanvas';
import ErrorBoundary from '../../components/ErrorBoundary';
import { useIsMobile, useReducedMotion } from '../../lib/motion';
import { scrollToRideStart } from '../../lib/scroll';
import { getVisibility } from '../../data/dhundh';

gsap.registerPlugin(ScrollTrigger);

const VIS = getVisibility();
const VISIBILITY_START = VIS.startM;
const VISIBILITY_END = VIS.endM;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (t: number) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

export default function Opening() {
  const reduced = useReducedMotion();
  const isMobile = useIsMobile();

  const sectionRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const headlineRef = useRef<HTMLHeadingElement>(null);
  const visRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLHeadingElement>(null);
  const sublineRef = useRef<HTMLParagraphElement>(null);
  const counterRef = useRef<HTMLSpanElement>(null);
  const cueRef = useRef<HTMLButtonElement>(null);
  const ringRef = useRef<SVGSVGElement>(null);
  const arrowRef = useRef<SVGSVGElement>(null);
  const fogRef = useRef<HTMLDivElement>(null);
  const fogCursorRef = useRef<HTMLDivElement>(null);
  const fogPartRef = useRef<HTMLDivElement>(null);
  const beamLeftRef = useRef<HTMLDivElement>(null);
  const beamRightRef = useRef<HTMLDivElement>(null);

  // ---- entry animation, headlight cursor, scroll cue ------------------------
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    const giant = headlineRef.current;
    const fog = fogRef.current;
    const cursorEl = fogCursorRef.current;
    const counterEl = counterRef.current;

    if (reduced) {
      if (counterEl) counterEl.textContent = `${VISIBILITY_END} m`;
      const tl = gsap.timeline();
      tl.fromTo([headlineRef.current, visRef.current, subRef.current, sublineRef.current], { opacity: 0 }, { opacity: 1, duration: 0.5, stagger: 0.12, ease: 'power2.out' });
      return () => {
        tl.kill();
      };
    }

    // 1-4: fog fades in, the giant visibility counter rises and counts
    // 1000 m -> 50 m over about 2 s while the fog thickens, sub-line fades
    // in last.
    const counter = { v: VISIBILITY_START };
    if (counterEl) counterEl.textContent = `${VISIBILITY_START} m`;
    const tl = gsap.timeline();
    if (fog) tl.fromTo(fog, { opacity: 0 }, { opacity: 0.72, duration: 0.85, ease: 'power2.out' }, 0);
    if (giant) tl.fromTo(giant, { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 1.0, ease: 'expo.out' }, 0.12);
    tl.fromTo(
      counter,
      { v: VISIBILITY_START },
      {
        v: VISIBILITY_END,
        duration: 2.0,
        ease: 'power2.out',
        onUpdate: () => {
          if (counterEl) counterEl.textContent = `${Math.round(counter.v)} m`;
        },
      },
      0.15,
    );
    // the fog thickens as the counter drops
    if (fog) tl.to(fog, { opacity: 1, duration: 2.0, ease: 'power2.inOut' }, 0.15);
    tl.fromTo(subRef.current, { opacity: 0 }, { opacity: 1, duration: 0.55, ease: 'power2.out' }, 0.95);
    tl.fromTo(sublineRef.current, { opacity: 0 }, { opacity: 1, duration: 0.55, ease: 'power2.out' }, 1.1);
    tl.fromTo(cueRef.current, { opacity: 0 }, { opacity: 1, duration: 0.6, ease: 'power2.out' }, 0.95);
    if (visRef.current) tl.fromTo(visRef.current, { opacity: 0 }, { opacity: 1, duration: 0.6, ease: 'power2.out' }, 0.3);

    // Headlight cursor: a soft circle clears the fog around the pointer via
    // CSS variables on the fog layer, followed smoothly with gsap.quickTo.
    const cursor = { x: -999, y: -999 };
    const applyCursor = () => {
      if (!cursorEl) return;
      cursorEl.style.setProperty('--hx', `${cursor.x.toFixed(1)}px`);
      cursorEl.style.setProperty('--hy', `${cursor.y.toFixed(1)}px`);
    };
    const moveX = gsap.quickTo(cursor, 'x', { duration: 0.45, ease: 'power3.out', onUpdate: applyCursor });
    const moveY = gsap.quickTo(cursor, 'y', { duration: 0.45, ease: 'power3.out', onUpdate: applyCursor });
    let pointerSeen = false;
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const rect = section.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (!pointerSeen) {
        pointerSeen = true;
        cursor.x = x;
        cursor.y = y;
        applyCursor();
      } else {
        moveX(x);
        moveY(y);
      }
    };

    const coarse = typeof window !== 'undefined' && window.matchMedia('(hover: none), (pointer: coarse)').matches;
    let drift: gsap.core.Tween | null = null;
    if (coarse) {
      // Touch screens: a slow-drifting circle does the same job.
      const driftState = { x: 0.5, y: 0.46 };
      const applyDrift = () => {
        if (!cursorEl) return;
        cursorEl.style.setProperty('--hx', `${(driftState.x * section.clientWidth).toFixed(1)}px`);
        cursorEl.style.setProperty('--hy', `${(driftState.y * section.clientHeight).toFixed(1)}px`);
      };
      applyDrift();
      drift = gsap.to(driftState, {
        x: 0.68,
        y: 0.56,
        duration: 7,
        ease: 'sine.inOut',
        repeat: -1,
        yoyo: true,
        onUpdate: applyDrift,
      });
      // start the drift from the left side
      gsap.set(driftState, { x: 0.32, y: 0.42 });
      applyDrift();
    } else {
      section.addEventListener('pointermove', onPointerMove);
    }

    // Scroll cue: slow ring rotation, gentle arrow bob, hover speeds the ring up.
    const ringTween = ringRef.current
      ? gsap.to(ringRef.current, { rotation: 360, duration: 18, repeat: -1, ease: 'none', transformOrigin: '50% 50%' })
      : null;
    const arrowTween = arrowRef.current
      ? gsap.to(arrowRef.current, { y: 5, duration: 1.15, repeat: -1, yoyo: true, ease: 'sine.inOut' })
      : null;
    const cue = cueRef.current;
    const onEnter = () => ringTween?.timeScale(3.5);
    const onLeave = () => ringTween?.timeScale(1);
    cue?.addEventListener('mouseenter', onEnter);
    cue?.addEventListener('mouseleave', onLeave);
    cue?.addEventListener('focus', onEnter);
    cue?.addEventListener('blur', onLeave);

    return () => {
      tl.kill();
      ringTween?.kill();
      arrowTween?.kill();
      drift?.kill();
      section.removeEventListener('pointermove', onPointerMove);
      cue?.removeEventListener('mouseenter', onEnter);
      cue?.removeEventListener('mouseleave', onLeave);
      cue?.removeEventListener('focus', onEnter);
      cue?.removeEventListener('blur', onLeave);
    };
  }, [reduced]);

  // ---- leaving the opening (scroll-scrubbed) --------------------------------
  useEffect(() => {
    if (reduced) return;
    const section = sectionRef.current;
    if (!section) return;

    const applyExit = (raw: number) => {
      const p = clamp01(raw);
      // headline grows slightly and fades into the fog
      const headT = smooth(p / 0.55);
      if (headlineRef.current) {
        headlineRef.current.style.transform = `scale(${(1 + 0.16 * headT).toFixed(4)})`;
      }
      if (contentRef.current) {
        contentRef.current.style.opacity = String(1 - headT);
        contentRef.current.style.visibility = headT >= 1 ? 'hidden' : 'visible';
      }
      const lineT = clamp01(p / 0.24);
      if (visRef.current) visRef.current.style.opacity = String(1 - lineT);
      if (subRef.current) subRef.current.style.opacity = String(1 - lineT);
      if (sublineRef.current) sublineRef.current.style.opacity = String(1 - lineT);
      if (cueRef.current) {
        const cueT = clamp01(p / 0.12);
        cueRef.current.style.opacity = String(1 - cueT);
        cueRef.current.style.pointerEvents = cueT >= 1 ? 'none' : 'auto';
      }

      // two soft headlight beams sweep in from the bottom
      const beamT = smooth((p - 0.1) / 0.45);
      const beamOpacity = String(beamT);
      const beamY = `${((1 - beamT) * 26).toFixed(2)}%`;
      if (beamLeftRef.current) {
        beamLeftRef.current.style.opacity = beamOpacity;
        beamLeftRef.current.style.transform = `translate3d(0, ${beamY}, 0) rotate(${(-24 + 12 * beamT).toFixed(2)}deg) scaleY(${(0.7 + 0.3 * beamT).toFixed(3)})`;
        beamLeftRef.current.style.willChange = beamT > 0 && beamT < 1 ? 'transform, opacity' : 'auto';
      }
      if (beamRightRef.current) {
        beamRightRef.current.style.opacity = beamOpacity;
        beamRightRef.current.style.transform = `translate3d(0, ${beamY}, 0) rotate(${(24 - 12 * beamT).toFixed(2)}deg) scaleY(${(0.7 + 0.3 * beamT).toFixed(3)})`;
        beamRightRef.current.style.willChange = beamT > 0 && beamT < 1 ? 'transform, opacity' : 'auto';
      }

      // the fog parts in the middle, revealing the dark night behind it
      const partT = smooth((p - 0.3) / 0.65);
      if (fogPartRef.current) fogPartRef.current.style.setProperty('--part', partT.toFixed(3));
    };

    const st = ScrollTrigger.create({
      trigger: section,
      start: 'top top',
      end: 'bottom bottom',
      onUpdate: (self) => applyExit(self.progress),
      onRefresh: (self) => applyExit(self.progress),
    });
    applyExit(st.progress);
    return () => {
      st.kill();
    };
  }, [reduced]);

  return (
    <section
      ref={sectionRef}
      aria-label="Opening"
      className="relative bg-night text-ice"
      style={{ height: reduced ? '100svh' : isMobile ? '170svh' : '200svh' }}
    >
      <div className="sticky top-0 flex h-[100svh] flex-col overflow-hidden">
        {/* night-to-dawn gradient: --night at the bottom, deep blue above, a faint --sky glow near the top */}
        <div className="opening-sky absolute inset-0" aria-hidden="true" />
        <div className="grid-night absolute inset-0 opacity-60" aria-hidden="true" />

        {/* headline, visibility counter and sub-line sit under the fog */}
        <div
          ref={contentRef}
          className="relative z-10 mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col items-center justify-center px-5 text-center"
          style={{
            paddingTop: 'clamp(4.25rem, 11vh, 6rem)',
            paddingBottom: 'clamp(0.5rem, 2vh, 1.5rem)',
          }}
        >
          <div className="mono-label mb-4 text-[10px] uppercase tracking-[0.24em] text-mist/75 sm:mb-6 sm:text-[11px]">
            BUILT FOR DELIVERY RIDERS
          </div>

          <h1
            ref={headlineRef}
            aria-label="Visibility counter, illustrative"
            className="display max-w-full select-none text-ice"
            style={{
              fontSize: 'clamp(3rem, min(15.5vw, 22vh), 14rem)',
              lineHeight: 0.92,
              letterSpacing: '-0.04em',
            }}
          >
            <span className="relative inline-grid place-items-center">
              <span aria-hidden="true" className="invisible col-start-1 row-start-1 whitespace-nowrap">
                {VISIBILITY_START} m
              </span>
              <span
                ref={counterRef}
                aria-hidden="true"
                className="col-start-1 row-start-1 whitespace-nowrap tabular-nums"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {VISIBILITY_END} m
              </span>
            </span>
          </h1>

          <div
            ref={visRef}
            className="mt-[clamp(0.75rem,2.4vh,2rem)] flex items-baseline gap-3 font-mono text-[0.72rem] uppercase tracking-[0.24em] text-mist sm:text-[0.82rem]"
          >
            <span>Visibility</span>
          </div>

          <h2
            ref={subRef}
            className="mt-[clamp(0.75rem,2.2vh,1.25rem)] max-w-2xl text-balance text-[clamp(1.1rem,2.2vw,1.7rem)] font-medium leading-snug tracking-[-0.02em] text-ice"
          >
            The route planner for riders who deliver through fog.
          </h2>
          <p
            ref={sublineRef}
            className="mt-[clamp(0.4rem,1.4vh,0.75rem)] max-w-xl text-[clamp(0.85rem,1.4vw,1.05rem)] leading-relaxed text-mist"
          >
            Every route compared by time and by the help along the way. Visibility, air quality and an honest arrival
            time, all before the ride begins.
          </p>
        </div>

        {/* fog layer: parting mask (outer) + headlight-cursor mask (inner) */}
        <div ref={fogPartRef} className="opening-fog-part pointer-events-none absolute inset-0 z-20" aria-hidden="true">
          <div ref={fogCursorRef} className="opening-fog-cursor absolute inset-0">
            <div ref={fogRef} className="absolute inset-0">
              <div className="opening-fog-haze absolute inset-0" />
              <ErrorBoundary fallback={null}>
                <FogCanvas tone="dark" density={1} />
              </ErrorBoundary>
            </div>
          </div>
        </div>

        {/* two soft headlight beams sweeping in from the bottom on exit */}
        <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden" aria-hidden="true">
          <div ref={beamLeftRef} className="opening-beam left-[16%] sm:left-[26%]" />
          <div ref={beamRightRef} className="opening-beam left-[52%] sm:left-[46%]" />
        </div>

        {/* big round scroll cue, in normal flow below the hero text */}
        <div className="opening-cue-wrap pointer-events-none relative z-40 flex flex-none justify-center pb-6 sm:pb-9">
          <button
            ref={cueRef}
            type="button"
            onClick={() => scrollToRideStart(1.4)}
            aria-label="Scroll to ride"
            className="opening-cue pointer-events-auto relative flex h-[72px] w-[72px] items-center justify-center rounded-full border border-ice/25 bg-night/45 text-ice transition-colors duration-300 hover:border-ice/55 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-sky sm:h-[104px] sm:w-[104px]"
          >
            <svg ref={ringRef} viewBox="0 0 120 120" className="absolute inset-0 h-full w-full" aria-hidden="true">
              <defs>
                <path id="opening-cue-circle" d="M 60,60 m -44,0 a 44,44 0 1,1 88,0 a 44,44 0 1,1 -88,0" />
              </defs>
              <text className="opening-cue-text">
                <textPath href="#opening-cue-circle" startOffset="0" textLength="276" lengthAdjust="spacing">
                  SCROLL TO RIDE · SCROLL TO RIDE ·
                </textPath>
              </text>
            </svg>
            <svg ref={arrowRef} width="16" height="20" viewBox="0 0 14 18" fill="none" aria-hidden="true" className="relative">
              <path d="M7 1v15M1.5 10.5 7 16l5.5-5.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </div>
    </section>
  );
}
