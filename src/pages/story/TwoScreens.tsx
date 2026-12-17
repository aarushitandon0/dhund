import { useEffect, useRef, useState } from 'react';
import FogCanvas from '../../components/FogCanvas';
import { PhoneFrame } from '../app/PhoneViews';

function useReveal<T extends HTMLElement>() {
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
      { threshold: 0.2 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref, shown };
}

function ExampleBadge() {
  return (
    <span className="mono-label whitespace-nowrap rounded-full border border-white/15 px-2 py-0.5 text-[9px] text-mist/75" aria-label="Example values">
      Example
    </span>
  );
}

function RiderExamplePhone() {
  return (
    <PhoneFrame label="Rider phone mock-up: next mapped stop 300 metres, example values">
      <div className="flex h-full flex-col bg-night text-frost">
        <div className="flex items-center justify-between px-5 pt-3.5 text-[10px] text-mist/75">
          <span className="mono-num">5:51</span>
          <span className="flex items-center gap-1" aria-hidden="true">
            <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
            <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
            <span className="h-1.5 w-1.5 rounded-full bg-mist/80" />
          </span>
        </div>
        <div className="flex flex-1 flex-col px-5 pb-6 pt-8">
          <div className="flex items-center justify-between">
            <span className="mono-label whitespace-nowrap text-[9.5px] text-mist/70">Rider view</span>
            <ExampleBadge />
          </div>

          <div className="mt-auto">
            <div className="mono-label text-[10px] text-mist/75">Next mapped stop</div>
            <div className="mono-num mt-2 text-[4.3rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">
              300<span className="ml-1 text-[1.5rem] font-normal text-mist/70">m</span>
            </div>
            <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
              <span className="h-2.5 w-2.5 flex-none rounded-full bg-ember shadow-[0_0_12px_rgba(255,181,71,0.8)]" aria-hidden="true" />
              <span className="text-[0.9rem] leading-tight text-frost">Hospital · Paharganj</span>
            </div>
          </div>

          <div className="mt-6">
            <div className="relative h-[3px] w-full rounded-full bg-white/12" aria-hidden="true">
              <div className="absolute inset-y-0 left-0 w-[58%] rounded-full bg-sky" />
              <div className="absolute left-[58%] top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-night bg-ice" style={{ transform: 'translate(-50%, -50%)' }} />
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="mono-label text-[9.5px] text-mist/70">Arriving 6:14</span>
              <span className="mono-num text-[11px] text-sky">5 min left</span>
            </div>
          </div>

          <p className="mt-4 text-[0.68rem] leading-relaxed text-mist/70">
            One-thumb view. The distance to the next mapped stop is shown big.
          </p>
        </div>
      </div>
    </PhoneFrame>
  );
}

function CustomerExamplePhone() {
  return (
    <PhoneFrame label="Customer phone mock-up: arriving 6:14, example values">
      <div className="flex h-full flex-col bg-night text-frost">
        <div className="flex items-center justify-between px-5 pt-3.5 text-[10px] text-mist/75">
          <span className="mono-num">5:51</span>
          <span className="flex items-center gap-1" aria-hidden="true">
            <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
            <span className="h-1.5 w-1.5 rounded-full bg-mist/50" />
            <span className="h-1.5 w-1.5 rounded-full bg-mist/80" />
          </span>
        </div>
        <div className="flex flex-1 flex-col px-5 pb-6 pt-8">
          <div className="flex items-center justify-between">
            <span className="mono-label whitespace-nowrap text-[9.5px] text-mist/70">Customer view</span>
            <ExampleBadge />
          </div>

          <div className="mt-auto">
            <div className="mono-label text-[10px] text-mist/75">Arriving</div>
            <div className="mono-num mt-2 text-[4.3rem] font-medium leading-[0.9] tracking-[-0.04em] text-frost">6:14</div>
            <p className="mt-4 text-[1.02rem] leading-snug text-frost">
              Foggy morning. <span className="text-sky">4 extra minutes</span> for a route with more places to stop.
            </p>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-white/[0.04] p-3">
            <div>
              <div className="mono-label text-[9px] text-mist/70">Longest gap</div>
              <div className="mono-num mt-1 text-[0.95rem] text-gap">500 m</div>
            </div>
            <div>
              <div className="mono-label text-[9px] text-mist/70">Distance</div>
              <div className="mono-num mt-1 text-[0.95rem] text-frost">16.4 km</div>
            </div>
          </div>

          <p className="mt-4 text-[0.68rem] leading-relaxed text-mist/70">
            The arrival time and the extra minutes update together with the rider&rsquo;s route.
          </p>
        </div>
      </div>
    </PhoneFrame>
  );
}

export default function TwoScreens() {
  const { ref, shown } = useReveal<HTMLElement>();
  return (
    <section ref={ref} aria-label="Two screens" className="grid-night relative overflow-hidden bg-night px-5 py-24 text-frost sm:px-8 sm:py-32">
      <FogCanvas tone="dark" density={0.4} snow />

      <div className="relative z-10 mx-auto max-w-6xl">
        <div className="max-w-2xl">
          <div className="mono-label text-[10px] text-mist/75">Two screens</div>
          <h2 className="display mt-3 text-[clamp(2.1rem,4.6vw,3.4rem)] text-frost">
            The rider sees the next place to stop. The customer sees when it arrives.
          </h2>
        </div>

        <div className="mt-14 flex flex-col items-center justify-center gap-12 sm:flex-row sm:items-stretch sm:gap-10 lg:gap-20">
          <div className="reveal-up w-full max-w-[272px]" data-shown={shown}>
            <RiderExamplePhone />
            <p className="mono-label mt-5 text-center text-[10px] text-mist/70">Rider · next mapped stop</p>
          </div>
          <div className="reveal-up w-full max-w-[272px]" data-shown={shown} style={{ transitionDelay: '0.12s' }}>
            <CustomerExamplePhone />
            <p className="mono-label mt-5 text-center text-[10px] text-mist/70">Customer · arrival time</p>
          </div>
        </div>

        <p className="mono-label mt-12 text-center text-[10px] text-mist/70">
          Example values · sample data
        </p>
      </div>
    </section>
  );
}
