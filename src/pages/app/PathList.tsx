import type { ComparisonPath, PlanPlace } from '../../data/api';
import { formatGap, formatMinutes } from '../../data/dhundh';

interface PathListProps {
  paths: ComparisonPath[];
  selectedKey: string | null;
  defaultKey: string | null;
  onSelect: (p: ComparisonPath) => void;
  partial: boolean;
  helpPartial: boolean;
  definitionLabel: string;
}

function kindLabel(kind: string, n: number): string {
  if (kind === 'hospital') return n === 1 ? 'hospital' : 'hospitals';
  if (kind === 'fuel') return n === 1 ? 'fuel station' : 'fuel stations';
  if (kind === 'pharmacy') return n === 1 ? 'pharmacy' : 'pharmacies';
  return n === 1 ? kind : `${kind}s`;
}

function breakdown(places: PlanPlace[]): string {
  const counts = new Map<string, number>();
  for (const p of places) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
  const order = ['hospital', 'fuel', 'pharmacy'];
  const keys = [...order.filter((k) => counts.has(k)), ...[...counts.keys()].filter((k) => !order.includes(k)).sort()];
  return keys.map((k) => `${counts.get(k)} ${kindLabel(k, counts.get(k) as number)}`).join(' · ');
}

function placeCountText(p: ComparisonPath): string {
  if (p.places === null) return `~${p.placeCount} mapped places to stop`;
  return `${p.placeCount} mapped places to stop`;
}

export default function PathList({
  paths,
  selectedKey,
  defaultKey,
  onSelect,
  partial,
  helpPartial,
  definitionLabel,
}: PathListProps) {
  if (paths.length === 0) return null;
  const oldFormat = paths.some((p) => p.places === null);
  const a = paths[0];

  let mostKey: string | null = null;
  let smallKey: string | null = null;
  {
    let most = paths[0];
    let small = paths[0];
    for (const p of paths) {
      if (p.placeCount > most.placeCount || (p.placeCount === most.placeCount && p.minutes < most.minutes)) {
        most = p;
      }
      if (p.longestGapM < small.longestGapM || (p.longestGapM === small.longestGapM && p.minutes < small.minutes)) {
        small = p;
      }
    }
    // Old-format data hides the "most places" tag (the count is only a lower bound).
    mostKey = oldFormat ? null : most.key;
    smallKey = small.key;
  }

  let topLine: string | null = null;
  if (!oldFormat) {
    if (paths.length === 1) {
      topLine = 'At the limits Dhundh tried, it found no better trade than the fastest route.';
    } else if (mostKey === a.key && smallKey === a.key) {
      topLine = 'Here the fastest route also has the most mapped places to stop and the smallest longest gap.';
    } else {
      const better = paths
        .slice(1)
        .filter((p) => p.placeCount > a.placeCount && p.longestGapM < a.longestGapM)
        .sort((x, y) => x.extraMinutes - y.extraMinutes || x.longestGapM - y.longestGapM)[0];
      if (better) {
        topLine =
          `Path ${better.letter}: +${formatMinutes(better.extraMinutes)}, ` +
          `${better.placeCount - a.placeCount} more places to stop, ` +
          `longest gap ${formatGap(a.longestGapM)} → ${formatGap(better.longestGapM)}.`;
      }
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {topLine && <p className="text-[14px] leading-snug text-frost">{topLine}</p>}
      <div role="group" aria-label="Compared paths" className="flex flex-col gap-2">
        {paths.map((p) => {
          const selected = p.key === selectedKey;
          const old = p.places === null;
          const tags: string[] = [];
          if (!old && p.key === mostKey) tags.push('most places to stop');
          if (p.key === smallKey) tags.push('smallest gap');
          if (p.key === defaultKey) tags.push('default');
          const tagged = old ? 0 : p.places!.filter((x) => x.hoursTagged247).length;
          const kinds = old ? '' : breakdown(p.places!);
          return (
            <button
              key={p.key}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(p)}
              className={`w-full rounded-xl border px-3.5 py-3 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                selected
                  ? 'border-sky/60 bg-sky/15'
                  : 'border-white/10 bg-white/[0.02] hover:border-sky/35'
              }`}
              style={{ minHeight: 44 }}
            >
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className={`mono-label text-[12px] ${selected ? 'text-sky' : 'text-mist/75'}`}>
                  Path {p.letter}
                </span>
                <span className="mono-num text-[18px] font-medium leading-none text-frost">
                  {formatMinutes(p.minutes)}
                </span>
                <span className="mono-num text-[12px] text-mist/75">
                  {p.isFastest ? 'fastest' : `+${formatMinutes(p.extraMinutes)}`}
                </span>
                {tags.length > 0 && (
                  <span className="ml-auto flex flex-wrap justify-end gap-1">
                    {tags.map((t) => (
                      <span
                        key={t}
                        className={`mono-label rounded-full border px-2 py-0.5 text-[10px] ${
                          t === 'most places to stop'
                            ? 'border-sky/40 text-sky'
                            : 'border-white/15 text-mist/80'
                        }`}
                      >
                        {t}
                      </span>
                    ))}
                  </span>
                )}
              </div>
              <div className="mono-num mt-1 text-[13px] text-gap">Longest gap {formatGap(p.longestGapM)}</div>
              <div className="mono-num mt-0.5 text-[13px] text-frost/90">{placeCountText(p)}</div>
              {!old && (
                <>
                  {kinds && <div className="mt-0.5 text-[12px] leading-snug text-mist/75">{kinds}</div>}
                  <div className="mono-num mt-0.5 text-[12px] text-mist/70">
                    hours confirmed 24/7: {tagged} of {p.placeCount}
                  </div>
                </>
              )}
            </button>
          );
        })}
      </div>
      <p className="text-[12px] leading-relaxed text-mist/70">
        The best routes Dhundh found at the limits it tried, within its search area.
        {partial || helpPartial ? ' The search was cut short, so there may be others.' : ''}
      </p>
      <p className="text-[13px] leading-relaxed text-mist/70">
        Longest gap is measured along the route between mapped places to stop. Stops: {definitionLabel}. A place
        counts if it is within 100 m of the road in a straight line. Its entrance and opening hours are not checked.
      </p>
    </div>
  );
}
