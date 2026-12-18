import type * as maplibregl from 'maplibre-gl';

/**
 * Amber place markers for the selected route: a plain inline SVG per place,
 * with a simple symbol for its kind (hospital, fuel station, pharmacy,
 * parking) and its number in riding order. Rendered in the browser to a map
 * image; no icon font, brand logo or new library.
 */

export type PlaceKind = 'hospital' | 'fuel' | 'pharmacy' | 'parking' | string;

const AMBER = '#FFB547';
const NIGHT = '#0B1220';
const SLATE = '#5B6B80';
const MIST = '#C9D6E3';

function kindSymbol(kind: PlaceKind, fill: string, hole: string): string {
  if (kind === 'hospital') {
    return (
      `<rect x="18.4" y="13.5" width="3.2" height="17" rx="0.6" fill="${fill}"/>` +
      `<rect x="11.5" y="20.4" width="17" height="3.2" rx="0.6" fill="${fill}"/>`
    );
  }
  if (kind === 'fuel') {
    return (
      `<rect x="13.2" y="14.5" width="8.2" height="15" rx="1.6" fill="${fill}"/>` +
      `<rect x="15.4" y="12" width="4.2" height="2.8" rx="0.8" fill="${fill}"/>` +
      `<rect x="15.2" y="17" width="4.2" height="4" rx="0.6" fill="${hole}"/>` +
      `<path d="M21.6 17.2h2.1v6.1a1.9 1.9 0 0 0 3.8 0v-6.6l-1.9-1.9" fill="none" stroke="${fill}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`
    );
  }
  if (kind === 'pharmacy') {
    return (
      `<g transform="rotate(-45 20 22)">` +
      `<rect x="12.4" y="17.8" width="15.2" height="8.4" rx="4.2" fill="${fill}"/>` +
      `<rect x="19.1" y="17.8" width="1.8" height="8.4" fill="${hole}"/>` +
      `</g>`
    );
  }
  if (kind === 'parking') {
    return `<text x="20" y="27.8" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="16.5" fill="${fill}">P</text>`;
  }
  return `<circle cx="20" cy="22" r="3.4" fill="${fill}"/>`;
}

/** SVG markup for one marker (44 x 44 viewBox, drawn at 2x in the browser). */
export function placeMarkerSvg(kind: PlaceKind, number: number, closed = false): string {
  const body = closed ? SLATE : AMBER;
  const symbol = closed ? MIST : NIGHT;
  const hole = closed ? SLATE : AMBER;
  const badgeText = closed ? MIST : AMBER;
  const badgeStroke = closed ? SLATE : AMBER;
  const n = Math.max(1, Math.round(number));
  const text = n > 99 ? '99' : String(n);
  const fontSize = text.length >= 2 ? 9.5 : 11.5;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44">` +
    `<circle cx="20" cy="22" r="15" fill="${body}" stroke="${NIGHT}" stroke-width="2.4"/>` +
    kindSymbol(kind, symbol, hole) +
    `<circle cx="34" cy="10" r="9" fill="${NIGHT}" stroke="${badgeStroke}" stroke-width="2"/>` +
    `<text x="34" y="${10 + fontSize * 0.36}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${fontSize}" fill="${badgeText}">${text}</text>` +
    `</svg>`
  );
}

export function placeMarkerImageId(kind: PlaceKind, number: number, closed = false): string {
  const safeKind = String(kind).replace(/[^a-z0-9_-]/gi, '') || 'place';
  return `place-marker-${safeKind}-${Math.max(1, Math.round(number))}${closed ? '-closed' : ''}`;
}

const pending = new Set<string>();

/** Add the SVG image to the map once (cached by image id); returns the image id. */
export function ensurePlaceMarkerImage(
  map: maplibregl.Map,
  kind: PlaceKind,
  number: number,
  closed = false,
): string {
  const id = placeMarkerImageId(kind, number, closed);
  if (map.hasImage(id) || pending.has(id)) return id;
  pending.add(id);
  const svg = placeMarkerSvg(kind, number, closed);
  const img = new Image();
  img.onload = () => {
    try {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = 44 * scale;
      canvas.height = 44 * scale;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      if (!map.hasImage(id)) map.addImage(id, data, { pixelRatio: scale });
    } catch {
      // if the image cannot be added the marker simply keeps its amber dot
    } finally {
      pending.delete(id);
    }
  };
  img.onerror = () => pending.delete(id);
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return id;
}

/** Pre-generate the usual markers (kinds 1..20, open) so slider moves are smooth. */
export function warmPlaceMarkerImages(map: maplibregl.Map): void {
  const kinds: PlaceKind[] = ['hospital', 'fuel', 'pharmacy', 'parking'];
  for (const kind of kinds) {
    for (let n = 1; n <= 20; n++) ensurePlaceMarkerImage(map, kind, n, false);
  }
}
