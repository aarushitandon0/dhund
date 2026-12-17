import type { BlindSpots } from '../../data/dhundh';
import { formatGap } from '../../data/dhundh';

export default function BlindSpotsPanel({ blind }: { blind: BlindSpots }) {
  const s = blind.suggestion;
  return (
    <div className="flex flex-col gap-5">
      <section>
        <span className="mono-label text-[10px] text-mist/70">Blind-spot map</span>
        <h2 className="display mt-2 text-[1.5rem] text-frost">Where the fog has no place to stop.</h2>
        <p className="mt-2 text-[0.9rem] leading-relaxed text-mist/70">
          Roads are coloured by their distance to the nearest mapped stop. Coral stretches are far from any
          hospital, 24/7 fuel station or 24/7 pharmacy.
        </p>
      </section>

      <section aria-label="Legend" className="rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
        <div className="mono-label text-[9.5px] text-mist/70">Distance to nearest mapped stop</div>
        <div
          className="mt-2.5 h-2 w-full rounded-full"
          style={{ background: 'linear-gradient(to right, var(--sky) 0%, #9fb0cf 45%, var(--gap) 85%)' }}
          aria-hidden="true"
        />
        <div className="mono-num mt-1.5 flex justify-between text-[10px] text-mist/70">
          <span>near a stop</span>
          <span>far from a stop</span>
        </div>
        <div className="mt-3 flex items-center gap-2 border-t border-white/8 pt-3">
          <span className="h-2.5 w-2.5 flex-none rounded-full bg-ember shadow-[0_0_10px_rgba(255,181,71,0.8)]" aria-hidden="true" />
          <span className="text-[0.78rem] text-mist/70">Mapped place to stop</span>
        </div>
      </section>

      <section aria-label="Suggested rest point" className="holo relative rounded-xl p-4">
        <div className="flex items-center justify-between">
          <span className="mono-label text-[10px] text-mist/70">Suggested rest point</span>
          <span className="mono-label rounded-full border border-ember/40 px-2 py-0.5 text-[9px] text-ember">
            Sample estimate
          </span>
        </div>
        <div className="mt-2 flex items-center gap-2.5">
          <span className="h-3 w-3 flex-none rounded-full bg-ember shadow-[0_0_16px_rgba(255,181,71,0.9)]" aria-hidden="true" />
          <div>
            <div className="text-[1.05rem] font-medium text-frost">{s.area}</div>
            <div className="mono-num text-[10px] text-mist/70">
              {s.coord[1].toFixed(4)}° N, {s.coord[0].toFixed(4)}° E
            </div>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-3.5">
          <div>
            <div className="mono-label text-[9.5px] text-mist/70">Gap here today</div>
            <div className="mono-num mt-1 text-[1.15rem] text-gap">{formatGap(s.sampleGapBeforeM)}</div>
          </div>
          <div className="border-l border-white/10 pl-3">
            <div className="mono-label text-[9.5px] text-mist/70">With one rest point</div>
            <div className="mono-num mt-1 text-[1.15rem] text-frost">≈ {formatGap(s.sampleGapAfterM)}</div>
          </div>
        </div>
        <p className="mt-3 text-[0.8rem] leading-relaxed text-mist/75">
          In the sample, about <span className="mono-num text-frost">{s.sampleTripsHelpedPerDay}</span> trips a day
          pass through this gap on the fastest route. One new rider rest point here would shorten it the most.
        </p>
      </section>

      <p className="text-[0.72rem] leading-relaxed text-mist/70">
        Sample roads, sample stops and sample trip counts. The suggestion is where one new rest point would help
        the most trips in this sample.
      </p>
    </div>
  );
}
