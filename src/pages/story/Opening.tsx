import { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import FogCanvas from '../../components/FogCanvas';
import { useReducedMotion } from '../../lib/motion';

gsap.registerPlugin(ScrollTrigger);

export default function Opening() {
  const sectionRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (reduced) return;
    const ctx = gsap.context(() => {
      gsap.to(contentRef.current, {
        opacity: 0,
        y: -36,
        ease: 'none',
        scrollTrigger: {
          trigger: sectionRef.current,
          start: 'top top',
          end: '75% top',
          scrub: true,
        },
      });
    }, sectionRef);
    return () => ctx.revert();
  }, [reduced]);

  return (
    <section
      ref={sectionRef}
      aria-label="Opening"
      className="grid-frost relative min-h-[100svh] overflow-hidden bg-frost text-night"
    >
      {/* light fog and a few slow snowflakes */}
      <FogCanvas tone="light" density={0.6} snow />

      <div
        ref={contentRef}
        className="relative z-10 mx-auto flex min-h-[100svh] max-w-4xl flex-col items-center justify-center px-5 pb-24 pt-28 text-center"
      >
        <span className="blink-square mb-8" aria-hidden="true" />

        <div className="card-frost rounded-[28px] px-7 py-10 sm:px-14 sm:py-12">
          <div className="mono-label text-[10px] text-slate">Delhi-NCR · winter morning</div>
          <h1 className="display mt-4 text-[clamp(2.15rem,6.2vw,4.35rem)] text-night">
            6:00 AM. Visibility 50 m.
          </h1>
          <p className="mx-auto mt-5 max-w-md text-[1.02rem] leading-relaxed text-slate sm:text-[1.15rem]">
            Someone ordered milk for their morning chai.
          </p>
        </div>

        <div className="mt-10 flex flex-col items-center gap-2.5">
          <span className="mono-label text-[10px] text-slate">Scroll to begin</span>
          <svg width="14" height="18" viewBox="0 0 14 18" fill="none" className="scroll-arrow text-night" aria-hidden="true">
            <path d="M7 1v15M1.5 10.5 7 16l5.5-5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
      </div>
    </section>
  );
}
