import { useState } from 'react';
import type { PlanPlace, WireReport } from '../../data/api';
import { formatGap } from '../../data/dhundh';
import { isUnnamedPlace, placeLabel } from '../../lib/placeName';
import type { ReportTarget } from './PlannerPanel';

interface PlaceCardProps {
  place: PlanPlace;
  number: number;
  reportsEnabled: boolean;
  report: WireReport | undefined;
  onReport: (place: ReportTarget, status: 'open' | 'closed' | 'no_entry') => void;
  onClose: () => void;
}

function kindName(kind: string): string {
  if (kind === 'hospital') return 'hospital';
  if (kind === 'fuel') return 'fuel station';
  if (kind === 'pharmacy') return 'pharmacy';
  if (kind === 'parking') return 'parking area';
  return kind;
}

function osmLinks(id: string, coord: [number, number]): { view: string; edit: string | null } {
  const m = /^([a-z]+)\/(\d+)$/i.exec(id);
  if (m) {
    const type = m[1].toLowerCase();
    const ref = m[2];
    return {
      view: `https://www.openstreetmap.org/${type}/${ref}`,
      edit: `https://www.openstreetmap.org/edit?${type}=${ref}`,
    };
  }
  const [lon, lat] = coord;
  return {
    view: `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=19/${lat}/${lon}`,
    edit: null,
  };
}

/** Small card opened by clicking a place marker (or selecting its row in the list). */
export default function PlaceCard({
  place,
  number,
  reportsEnabled,
  report,
  onReport,
  onClose,
}: PlaceCardProps) {
  const [reporting, setReporting] = useState(false);
  const links = osmLinks(place.id, place.coord);
  const reachable = place.roadAccessM !== null && place.roadAccessM <= 300;
  return (
    <div
      role="dialog"
      aria-label={`Place ${number}: ${placeLabel(place.name, place.kind)}`}
      className="pointer-events-auto w-[min(300px,calc(100vw-24px))] rounded-xl border border-ember/40 bg-night/95 p-3.5 text-frost shadow-xl backdrop-blur-sm"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mono-label text-[11px] text-ember">
            {number}.{isUnnamedPlace(place.name) ? '' : ` ${kindName(place.kind)}`}
          </div>
          <div className="mt-0.5 text-[15px] font-medium leading-snug text-frost">
            {placeLabel(place.name, place.kind)}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close place card"
          className="-mr-1 -mt-1 flex h-9 w-9 flex-none items-center justify-center rounded-lg text-[18px] leading-none text-mist hover:bg-white/8 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
        >
          ×
        </button>
      </div>
      <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px] leading-snug">
        <dt className="text-mist/65">Hours</dt>
        <dd className="text-frost">
          {place.hoursTagged247 ? '24/7 as tagged on OpenStreetMap' : 'hours not confirmed'}
        </dd>
        <dt className="text-mist/65">Along route</dt>
        <dd className="mono-num text-frost">{formatGap(place.atM)}</dd>
        <dt className="text-mist/65">By road</dt>
        <dd className="text-frost">
          {place.roadAccessM === null ? (
            <span className="text-ember/90">over 400 m from the route · may need a longer detour</span>
          ) : (
            <>
              <span className="mono-num">{place.roadAccessM} m</span> from the route
              {!reachable && <span className="block text-ember/90">may need a longer detour</span>}
            </>
          )}
        </dd>
      </dl>
      <div className="mt-3 flex flex-col gap-1.5">
        <a
          href={links.view}
          target="_blank"
          rel="noopener"
          className="text-[13px] text-sky underline decoration-sky/40 underline-offset-2 hover:text-ice focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
        >
          See it on OpenStreetMap
        </a>
        {links.edit && (
          <a
            href={links.edit}
            target="_blank"
            rel="noopener"
            className="text-[13px] text-sky underline decoration-sky/40 underline-offset-2 hover:text-ice focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
          >
            Something wrong? Fix it on OpenStreetMap
          </a>
        )}
      </div>
      {reportsEnabled && (
        <div className="mt-3 border-t border-white/10 pt-2.5">
          <button
            type="button"
            aria-expanded={reporting}
            onClick={() => setReporting((v) => !v)}
            className="rounded-lg border border-white/15 px-2.5 py-1 text-[12px] text-mist transition-colors duration-200 hover:border-sky/50 hover:text-frost focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
            style={{ minHeight: 44 }}
          >
            Report
          </button>
          {reporting && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['open', 'Open'],
                  ['closed', 'Closed'],
                  ['no_entry', 'Could not enter'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setReporting(false);
                    onReport({ id: place.id, name: place.name, coord: place.coord }, value);
                  }}
                  className="rounded-lg border border-white/15 px-2.5 py-1 text-[12px] text-frost transition-colors duration-200 hover:border-sky/60 hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
                  style={{ minHeight: 44 }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {report && report.status === 'open' && (
            <p className="mono-num mt-1.5 text-[12px] text-sky">Reported open recently</p>
          )}
        </div>
      )}
    </div>
  );
}
