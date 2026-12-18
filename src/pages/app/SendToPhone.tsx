import { useMemo, useState } from 'react';
import { renderSVG } from 'uqr';
import { selectRoute, type AppPlan, type GapSelection } from '../../data/api';
import { googleMapsUrl, chooseWaypoints, toLatLon } from '../../lib/googleMaps';
import type { FieldValue } from './PlaceField';

interface SendToPhoneProps {
  plan: AppPlan;
  gapSel: GapSelection;
  pickup: FieldValue | null;
  drop: FieldValue | null;
}

/**
 * Send the selected route to a phone: a QR code and an Open in Google Maps
 * button for the same official directions link. The link holds only
 * coordinates; nothing is sent until the rider opens it.
 */
export default function SendToPhone({ plan, gapSel, pickup, drop }: SendToPhoneProps) {
  const [open, setOpen] = useState(false);
  const sel = selectRoute(plan, gapSel);

  const link = useMemo(() => {
    if (!pickup || !drop || sel.route.geometry.length < 2) return null;
    const origin = toLatLon(pickup.coord);
    const destination = toLatLon(drop.coord);
    const waypoints = sel.isFastest
      ? []
      : chooseWaypoints(sel.route.geometry, plan.fastest.geometry).map((w) => toLatLon(w.coord));
    return googleMapsUrl(origin, destination, waypoints);
  }, [pickup, drop, sel, plan.fastest.geometry]);

  const qrSvg = useMemo(() => {
    if (!link || !open) return '';
    return renderSVG(link, { ecc: 'M', border: 2, pixelSize: 8, whiteColor: '#FFFFFF', blackColor: '#0B1220' });
  }, [link, open]);

  if (!link) return null;

  return (
    <section
      aria-label="Send to phone"
      className="w-full max-w-[420px] rounded-xl border border-white/8 bg-white/[0.03] p-3.5"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky"
        style={{ minHeight: 44 }}
      >
        <span>
          <span className="block text-[15px] font-medium text-frost">Send to phone</span>
          <span className="block text-[13px] text-mist/75">QR code and a Google Maps link for this route</span>
        </span>
        <span aria-hidden="true" className="mono-label text-[12px] text-mist/75">
          {open ? 'Hide' : 'Show'}
        </span>
      </button>
      {open && (
        <div className="mt-3 flex flex-col items-center gap-3">
          <div
            className="w-[200px] max-w-full overflow-hidden rounded-xl bg-white p-2"
            role="img"
            aria-label="QR code for the Google Maps directions link"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
          <a
            href={link}
            target="_blank"
            rel="noopener"
            className="inline-flex w-full items-center justify-center rounded-xl bg-sky px-4 text-[15px] font-medium text-night transition-colors duration-200 hover:bg-ice focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
            style={{ minHeight: 48 }}
          >
            Open in Google Maps
          </a>
          <p className="text-center text-[13px] leading-snug text-mist/85">Set it up before you ride.</p>
          <p className="text-center text-[12px] leading-relaxed text-mist/70">
            Google Maps may choose slightly different roads between points. Check the route before leaving.
          </p>
          <p className="text-center text-[12px] leading-relaxed text-mist/60">
            The link contains only coordinates. Nothing is sent until you open it.
          </p>
        </div>
      )}
    </section>
  );
}
