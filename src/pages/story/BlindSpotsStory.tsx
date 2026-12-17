import { formatGap, getBlindSpotMaxM } from '../../data/dhundh';
import { BlindSpotPanel } from './HowItWorks';

/** Story section: the blind-spot map, where the city has nowhere to stop. */
export default function BlindSpotsStory() {
  const maxM = getBlindSpotMaxM();
  return (
    <section
      id="blind-spots"
      aria-label="Blind spots"
      className="grid-frost relative bg-frost px-5 py-24 text-night sm:px-8 sm:py-32"
    >
      <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:items-center">
        <div>
          <div className="mono-label text-[10px] text-slate">Blind spots</div>
          <h2 className="display mt-3 text-[clamp(2.1rem,4.6vw,3.4rem)] text-night">
            Where the city has nowhere to stop.
          </h2>
          <p className="mt-4 max-w-[44ch] text-[1.02rem] leading-relaxed text-slate">
            Some roads are up to {formatGap(maxM)} from anything that is open at 6 AM. Dhundh makes them visible, and
            shows the one rest point that would fix the most trips.
          </p>
        </div>
        <div className="holo relative aspect-[4/3.1] overflow-hidden rounded-3xl">
          <BlindSpotPanel active />
        </div>
      </div>
    </section>
  );
}
