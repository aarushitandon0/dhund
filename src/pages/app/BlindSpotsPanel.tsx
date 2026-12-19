import type { CityInfo } from '../../data/api';
import { formatSharePercent } from '../../data/api';
import { BLIND_BANDS } from '../../lib/blindTiles';

export default function BlindSpotsPanel({ city, parkingOn = false }: { city: CityInfo; parkingOn?: boolean }) {
  const s = city.blindspot_summary;
  const within800 = s.share_within_m['800'] ?? 0;
  const within1500 = s.share_within_m['1500'] ?? 0;
  return (
    <div className="flex flex-col gap-5">
      <section>
        <p className="text-[15px] leading-relaxed text-mist/85">
          For the city: where roads are far from a mapped place to stop.
        </p>
        <span className="mono-label text-[12px] text-mist/75">Blind-spot map · {city.name}</span>
        <h2 className="display mt-2 text-[1.5rem] text-frost">Where the fog has no place to stop.</h2>
        <p className="mt-2 text-[15px] leading-relaxed text-mist/80">
          Roads are coloured by their distance to the nearest mapped place to stop: a hospital, fuel station or
          pharmacy mapped in OpenStreetMap. Coral stretches are far from any mapped place to stop.
        </p>
        {parkingOn && <p className="mt-2 text-[13px] leading-snug text-mist/75">This map does not include parking areas.</p>}
      </section>

      <section aria-label="Headline numbers" className="holo relative rounded-xl p-4">
        <div className="mono-label text-[12px] text-mist/75">{city.name} road length</div>
        <div className="mono-num mt-1.5 text-[2.4rem] font-medium leading-none text-sky">{formatSharePercent(within800)}</div>
        <p className="mt-1.5 text-[15px] leading-snug text-frost">
          of road length is within 800 m of a mapped place to stop
        </p>
        <div className="mt-4 border-t border-white/10 pt-3.5">
          <div className="mono-num text-[2rem] font-medium leading-none text-ice">{formatSharePercent(within1500)}</div>
          <p className="mt-1.5 text-[15px] leading-snug text-frost">
            of road length is within 1500 m of a mapped place to stop
          </p>
        </div>
      </section>

      <section aria-label="Legend" className="rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
        <div className="mono-label text-[12px] text-mist/75">Distance to nearest mapped place to stop</div>
        <ul className="mt-2.5 flex flex-col gap-2">
          {BLIND_BANDS.map((b) => (
            <li key={b.label} className="flex items-center gap-2.5 text-[14px] text-mist/85">
              <span className="h-2.5 w-6 flex-none rounded-full" style={{ background: b.color }} aria-hidden="true" />
              <span className="mono-num">{b.label}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-center gap-2 border-t border-white/8 pt-3">
          <span className="h-2.5 w-2.5 flex-none rounded-full bg-ember shadow-[0_0_10px_rgba(255,181,71,0.8)]" aria-hidden="true" />
          <span className="text-[14px] text-mist/80">Mapped place to stop</span>
        </div>
      </section>

      <p className="text-[13px] leading-relaxed text-mist/70">
        Mapped places only; OpenStreetMap may be missing some. Stops: {s.label || city.definition_label}.
      </p>
    </div>
  );
}
