import { useEffect } from 'react';
import Lenis from 'lenis';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import PillNav from '../components/PillNav';
import { useReducedMotion } from '../lib/motion';
import { setLenis } from '../lib/scroll';
import Opening from './story/Opening';
import RideSection from './story/RideSection';
import GatherTransition from './story/GatherTransition';
import HowItWorks from './story/HowItWorks';
import TwoScreens from './story/TwoScreens';
import BuiltOnAWS from './story/BuiltOnAWS';
import StoryFooter from './story/StoryFooter';

gsap.registerPlugin(ScrollTrigger);

export default function StoryPage() {
  const reduced = useReducedMotion();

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

    // re-measure once the Geist fonts have settled the layout
    document.fonts?.ready.then(() => ScrollTrigger.refresh()).catch(() => {});

    return () => {
      gsap.ticker.remove(raf);
      lenis.destroy();
      setLenis(null);
    };
  }, [reduced]);

  return (
    <main className="relative bg-frost text-night">
      <PillNav />
      <Opening />
      <RideSection />
      <GatherTransition />
      <HowItWorks />
      <TwoScreens />
      <BuiltOnAWS />
      <StoryFooter />
    </main>
  );
}
