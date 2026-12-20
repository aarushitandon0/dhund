import { Link } from 'react-router-dom';
import { Logo } from '../../components/Logo';
import { getStoryMeta } from '../../data/dhundh';
import { mapCredit } from '../../lib/mapStyle';

export default function StoryFooter() {
  return (
    <footer id="story-end" className="grid-night relative overflow-hidden bg-night px-5 py-24 text-frost sm:px-8 sm:py-28">
      <div className="mx-auto max-w-6xl px-0">
        <span className="blink-square blink-square-light mb-8" aria-hidden="true" />
        <h2 className="display max-w-3xl text-[clamp(2.3rem,6vw,4.6rem)] text-frost">
          Fog is coming. Give every rider a better plan.
        </h2>

        <div className="mt-10 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:gap-4">
          <div className="flex flex-col items-start gap-1.5">
            <Link
              to="/app?mode=demo"
              className="inline-flex items-center gap-2 rounded-full bg-sky px-6 py-3 text-[0.95rem] font-medium text-night transition-[transform,background-color] duration-300 ease-[var(--ease-expo)] hover:bg-ice active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
            >
              Try a demo trip
              <svg width="13" height="13" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <path d="M2.5 9.5 9.5 2.5M4 2.5h5.5V8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
            <span className="text-[12px] text-mist/70">See a simulated ride in Lucknow. No location needed.</span>
          </div>
          <div className="flex flex-col items-start gap-1.5">
            <Link
              to="/app?mode=live"
              className="inline-flex items-center gap-2 rounded-full border border-sky/70 px-6 py-3 text-[0.95rem] font-medium text-sky transition-[transform,background-color] duration-300 ease-[var(--ease-expo)] hover:bg-sky/10 active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
            >
              Try it live
            </Link>
            <span className="text-[12px] text-mist/70">Use your own location in Delhi, Lucknow or Navi Mumbai.</span>
          </div>
        </div>
        <p className="mt-4 text-[12px] leading-snug text-mist/70">
          Dhundh covers Delhi, Lucknow and Navi Mumbai (including Panvel).
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <span className="mono-label text-[10px] text-mist/70">REAL ROUTER RESULTS</span>
        </div>
        <p className="mt-5 max-w-xl text-[0.82rem] leading-relaxed text-mist/70">
          Delhi, Lucknow and Navi Mumbai, whole cities. Travel times without live traffic. Mapped places only: OpenStreetMap may be
          missing some, and opening hours are not confirmed. Conditions are for the whole area, not for one road; air
          quality is modelled. Visibility counter is illustrative. Map data © OpenStreetMap contributors (ODbL).
          Airport weather from NOAA Aviation Weather; air quality from Open-Meteo / CAMS.
        </p>

        <div className="mt-16 flex flex-col gap-6 border-t border-white/10 pt-8 sm:flex-row sm:items-center sm:justify-between">
          <Logo tone="light" />
          <div className="flex flex-col gap-1.5 sm:items-end">
            <span className="font-mono text-[11px] text-mist/75">{mapCredit()}</span>
            <span className="mono-label text-[9.5px] text-mist/70">
              REAL ROUTER RESULTS · {getStoryMeta().capturedAt.slice(0, 10)}
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
}
