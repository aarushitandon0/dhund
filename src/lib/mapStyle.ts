import type { StyleSpecification } from 'maplibre-gl';

/**
 * Map style.
 *
 * Preferred: Amazon Location Service — Maps, `Monochrome` style, `Dark` colour
 * scheme, using the v2 style descriptor URL with an API key from `.env`
 * (`VITE_AWS_LOCATION_KEY`, `VITE_AWS_REGION`):
 *
 *   https://maps.geo.{region}.amazonaws.com/v2/styles/Monochrome/descriptor?key={key}&color-scheme=Dark
 *
 * Docs: https://docs.aws.amazon.com/location/latest/developerguide/using-apikeys.html
 *
 * When no key is configured the app falls back to a code-drawn dark style in
 * Dhundh's palette over OpenFreeMap vector tiles (OpenStreetMap data), so the
 * static build still runs. `usingAwsStyle()` tells the UI which credit to show.
 */

const AWS_KEY = (import.meta.env.VITE_AWS_LOCATION_KEY ?? '').trim();
const AWS_REGION = (import.meta.env.VITE_AWS_REGION ?? '').trim() || 'ap-south-1';

export function usingAwsStyle(): boolean {
  return AWS_KEY.length > 0;
}

export function awsStyleUrl(): string | null {
  if (!AWS_KEY) return null;
  return `https://maps.geo.${AWS_REGION}.amazonaws.com/v2/styles/Monochrome/descriptor?key=${encodeURIComponent(AWS_KEY)}&color-scheme=Dark`;
}

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const AWS_ATTRIBUTION = '© Amazon Location Service';

export function mapCredit(): string {
  return usingAwsStyle() ? `${AWS_ATTRIBUTION} · ${OSM_ATTRIBUTION}` : OSM_ATTRIBUTION;
}

const NIGHT = '#0B1220';
const DEEP = '#14213A';
const MIST = '#C9D6E3';

/** Code-drawn dark style in the Dhundh palette (OpenFreeMap vector tiles). */
export function fallbackStyle(minimal = false): StyleSpecification {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const roadWidth = (minor: number, major: number): any => [
    'interpolate',
    ['exponential', 1.4],
    ['zoom'],
    10,
    minor,
    14,
    major * 0.45,
    18,
    major,
  ];

  const layers: StyleSpecification['layers'] = [
    { id: 'background', type: 'background', paint: { 'background-color': NIGHT } },
    {
      id: 'landcover-wood',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landcover',
      filter: ['match', ['get', 'class'], ['wood', 'grass', 'farmland'], true, false],
      paint: { 'fill-color': '#0e1a2d', 'fill-opacity': 0.75 },
    },
    {
      id: 'landuse',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'landuse',
      filter: ['match', ['get', 'class'], ['residential', 'commercial', 'industrial', 'railway'], true, false],
      paint: { 'fill-color': '#0e1729', 'fill-opacity': 0.6 },
    },
    {
      id: 'park',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'park',
      paint: { 'fill-color': '#0f1c31', 'fill-opacity': 0.85 },
    },
    {
      id: 'water',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'water',
      paint: { 'fill-color': DEEP, 'fill-opacity': 0.9 },
    },
    {
      id: 'waterway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'waterway',
      paint: { 'line-color': '#1c2e4d', 'line-width': 1 },
    },
    {
      id: 'building',
      type: 'fill',
      source: 'openmaptiles',
      'source-layer': 'building',
      minzoom: 13,
      paint: { 'fill-color': '#101c31', 'fill-outline-color': '#16243d', 'fill-opacity': 0.9 },
    },
    {
      id: 'road-path',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['match', ['get', 'class'], ['path', 'track', 'service'], true, false],
      paint: {
        'line-color': '#1a2740',
        'line-width': roadWidth(0.4, 3),
        'line-opacity': 0.8,
      },
    },
    {
      id: 'road-minor',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['match', ['get', 'class'], ['minor'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#1d2c47', 'line-width': roadWidth(0.6, 5) },
    },
    {
      id: 'road-secondary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['match', ['get', 'class'], ['tertiary', 'secondary'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#243656', 'line-width': roadWidth(0.8, 7) },
    },
    {
      id: 'road-primary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['match', ['get', 'class'], ['primary', 'trunk'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#2c4268', 'line-width': roadWidth(1, 9) },
    },
    {
      id: 'road-motorway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['match', ['get', 'class'], ['motorway'], true, false],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#3a5279', 'line-width': roadWidth(1.2, 11) },
    },
    {
      id: 'railway',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'transportation',
      filter: ['==', ['get', 'class'], 'rail'],
      paint: { 'line-color': '#1b2a45', 'line-width': 1, 'line-dasharray': [3, 3] },
    },
    {
      id: 'boundary',
      type: 'line',
      source: 'openmaptiles',
      'source-layer': 'boundary',
      filter: ['<=', ['get', 'admin_level'], 6],
      paint: { 'line-color': '#22324f', 'line-width': 1, 'line-dasharray': [2, 2], 'line-opacity': 0.7 },
    },
  ];

  if (!minimal) {
    layers.push(
      {
        id: 'label-suburb',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        filter: ['match', ['get', 'class'], ['suburb', 'neighbourhood', 'quarter'], true, false],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 15, 13],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.12,
          'text-pitch-alignment': 'viewport',
        },
        paint: { 'text-color': '#6f829c', 'text-halo-color': NIGHT, 'text-halo-width': 1.2 },
      },
      {
        id: 'label-town',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        filter: ['match', ['get', 'class'], ['town', 'village', 'city'], true, false],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 9, 11, 14, 15],
          'text-pitch-alignment': 'viewport',
        },
        paint: { 'text-color': MIST, 'text-halo-color': NIGHT, 'text-halo-width': 1.4, 'text-opacity': 0.72 },
      },
    );
  }

  return {
    version: 8,
    name: 'Dhundh Night (fallback)',
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      openmaptiles: {
        type: 'vector',
        url: 'https://tiles.openfreemap.org/planet',
        attribution: OSM_ATTRIBUTION,
      },
    },
    layers,
  };
}

export function getMapStyle(minimal = false): string | StyleSpecification {
  const url = awsStyleUrl();
  return url ?? fallbackStyle(minimal);
}
