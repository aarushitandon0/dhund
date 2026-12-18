import { formatSharePercent } from '../../data/api';
import { formatGap, getBlindSpotSummary, getBlindSpotWorst } from '../../data/dhundh';
import { BlindSpotPanel } from './HowItWorks';

/** Story section: the blind-spot map, where the city has nowhere to stop. */
export default function BlindSpotsStory() {
  const worst = getBlindSpotWorst();
  const summary = getBlindSpotSummary();
  const share800 = formatSharePercent(summary?.share_within_m['800'] ?? 0);
  const maxText = worst ? formatGap(worst.distM) : '—';
  const maxSentence =
    worst && worst.city !== 'Delhi'
      ? `Some roads in ${worst.city} are up to ${maxText} away, and Dhundh shows exactly which.`
      : `Some roads are up to ${maxText} away, and Dhundh shows exactly which.`;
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
            Two whole cities, road by road.
          </h2>
          <p className="mt-4 max-w-[44ch] text-[1.02rem] leading-relaxed text-slate">
            Dhundh maps over 1.1 million road points and more than 2,000 places to stop across Delhi and Lucknow. In
            Delhi, only {share800} of road length is within 800 m of one. {maxSentence}
          </p>
        </div>
        <div className="holo relative aspect-[4/3.1] overflow-hidden rounded-3xl">
          <BlindSpotPanel active />
        </div>
      </div>
    </section>
  );
}
