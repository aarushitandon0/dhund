import { lazy, Suspense, useEffect, useState } from 'react';
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import PillNav from '../components/PillNav';
import { useIsMobile, useReducedMotion } from '../lib/motion';
import { setLenis } from '../lib/scroll';
import Opening from './story/Opening';

// Everything below the first screen is code-split so the opening paints
// without waiting on the ride map or the later sections.
const RideSection = lazy(() => import('./story/RideSection'));
const GatherTransition = lazy(() => import('./story/GatherTransition'));
const HowItWorks = lazy(() => import('./story/HowItWorks'));
const TwoScreens = lazy(() => import('./story/TwoScreens'));
const BuiltOnAWS = lazy(() => import('./story/BuiltOnAWS'));
const StoryFooter = lazy(() => import('./story/StoryFooter'));

gsap.registerPlugin(ScrollTrigger);

export default function StoryPage() {
  const reduced = useReducedMotion();
  const isMobile = useIsMobile();
  // Mount the sections below the opening once its entry animation has played
  // (or as soon as the visitor starts scrolling), so the opening paints and
  // animates without competing with the ride map's code.
  const [belowReady, setBelowReady] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setBelowReady(true), 1900);
    const onScroll = () => {
      if (window.scrollY > 120) setBelowReady(true);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  // the page grows when the below-fold sections mount — re-measure scroll triggers
  useEffect(() => {
    if (!belowReady) return;
    const raf = requestAnimationFrame(() => ScrollTrigger.refresh());
    return () => cancelAnimationFrame(raf);
  }, [belowReady]);

  useEffect(() => {
    if (reduced) return;
    const lenis = new Lenis({
      duration: 1.15,
      smoothWheel: true,
      wheelMultiplier: 1,
      touchMultiplier: 1.4,
    });
    setLenis(lenis);
    lenis.on('scroll', ScrollTrigger.update);
    const raf = (time: number) => lenis.raf(time * 1000);
    gsap.ticker.add(raf);
    gsap.ticker.lagSmoothing(0);

    // re-measure once fonts and lazy sections have settled the layout
    document.fonts?.ready.then(() => ScrollTrigger.refresh()).catch(() => {});
    const onLoad = () => ScrollTrigger.refresh();
    window.addEventListener('load', onLoad);
    const t = window.setTimeout(() => ScrollTrigger.refresh(), 600);

    return () => {
      window.clearTimeout(t);
      window.removeEventListener('load', onLoad);
      gsap.ticker.remove(raf);
      lenis.destroy();
      setLenis(null);
    };
  }, [reduced]);

  return (
    <main className="relative bg-frost text-night">
      <PillNav />
      <Opening />
      {belowReady && (
        <>
          <Suspense fallback={<div className="bg-night" style={{ height: isMobile ? '360vh' : '500vh' }} />}>
            <RideSection />
          </Suspense>
          <Suspense fallback={<div className="bg-night" style={{ height: isMobile ? '170vh' : '230vh' }} />}>
            <GatherTransition />
          </Suspense>
          <Suspense fallback={null}>
            <HowItWorks />
            <TwoScreens />
            <BuiltOnAWS />
            <StoryFooter />
          </Suspense>
        </>
      )}
    </main>
  );
}
