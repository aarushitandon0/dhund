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
const BlindSpotsStory = lazy(() => import('./story/BlindSpotsStory'));
const WhyDhundh = lazy(() => import('./story/WhyDhundh'));
const BuiltOnAWS = lazy(() => import('./story/BuiltOnAWS'));
const StoryFooter = lazy(() => import('./story/StoryFooter'));

gsap.registerPlugin(ScrollTrigger);

const loadBelow = () =>
  Promise.all([
    import('./story/RideSection'),
    import('./story/GatherTransition'),
    import('./story/HowItWorks'),
    import('./story/TwoScreens'),
    import('./story/BlindSpotsStory'),
    import('./story/WhyDhundh'),
    import('./story/BuiltOnAWS'),
    import('./story/StoryFooter'),
  ]);

export default function StoryPage() {
  const reduced = useReducedMotion();
  const isMobile = useIsMobile();
  // Mount every section below the opening in one go during idle time soon
  // after load — never in the middle of a scroll — so the page height is
  // final before the visitor reaches them and nothing shifts under them.
  const [belowReady, setBelowReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let idleId: number | undefined;
    let timerId: number | undefined;
    const mount = () => {
      loadBelow().then(() => {
        if (!cancelled) setBelowReady(true);
      });
    };
    if (typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(mount, { timeout: 900 });
    } else {
      timerId = window.setTimeout(mount, 1200);
    }
    return () => {
      cancelled = true;
      if (idleId !== undefined && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
      if (timerId !== undefined) window.clearTimeout(timerId);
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
      lerp: 0.1,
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
          <Suspense
            fallback={
              <div
                className="grid-frost bg-frost"
                style={{ height: isMobile ? '2600px' : '320vh' }}
              />
            }
          >
            <HowItWorks />
          </Suspense>
          <Suspense fallback={<div className="bg-night" style={{ height: isMobile ? '4200px' : '240vh' }} />}>
            <TwoScreens />
            <BlindSpotsStory />
            <WhyDhundh />
            <BuiltOnAWS />
            <StoryFooter />
          </Suspense>
        </>
      )}
    </main>
  );
}
