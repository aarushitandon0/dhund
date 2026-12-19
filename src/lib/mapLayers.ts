import type * as maplibregl from 'maplibre-gl';
import type { FeatureCollection, LineString, Point } from 'geojson';
import type { LngLat, Stop, BlindRoad } from '../data/dhundh';

export const COLORS = {
  night: '#0B1220',
  deep: '#14213A',
  frost: '#F3F7FB',
  mist: '#C9D6E3',
  sky: '#7CC4F0',
  ice: '#D8EEFB',
  slate: '#5B6B80',
  ember: '#FFB547',
  gap: '#E86A6A',
};

export function lineFC(coords: LngLat[]): FeatureCollection<LineString> {
  return {
    type: 'FeatureCollection',
    features: coords.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] : [],
  };
}

export function stopsFC(stops: (Stop & { hoursConfirmed?: boolean })[]): FeatureCollection<Point> {
  return {
    type: 'FeatureCollection',
    features: stops.map((s) => ({
      type: 'Feature',
      properties: { id: s.id, name: s.name, kind: s.kind, hoursConfirmed: Boolean(s.hoursConfirmed) },
      geometry: { type: 'Point', coordinates: s.coord },
    })),
  };
}

export function blindFC(roads: BlindRoad[]): FeatureCollection<LineString> {
  return {
    type: 'FeatureCollection',
    features: roads.map((r) => ({
      type: 'Feature',
      properties: { dist: r.dist },
      geometry: { type: 'LineString', coordinates: r.coords },
    })),
  };
}

export const IDS = {
  blind: 'blind-roads',
  fastest: 'fastest',
  fastestGap: 'fastest-gap',
  dhundh: 'dhundh',
  dhundhGap: 'dhundh-gap',
  stops: 'stops',
  otherPaths: 'other-paths',
  selectedPlaces: 'selected-places',
} as const;

export const LAYERS = {
  blind: ['blind-roads-line', 'blind-roads-glow'],
  fastest: ['fastest-glow', 'fastest-line'],
  fastestGap: ['fastest-gap-glow', 'fastest-gap-line'],
  dhundh: ['dhundh-glow', 'dhundh-line'],
  dhundhGap: ['dhundh-gap-glow', 'dhundh-gap-line'],
  stops: ['stops-glow', 'stops-dot', 'stops-ring'],
  otherPaths: ['other-paths-line'],
  selectedPlaces: [
    'selected-places-cluster-glow',
    'selected-places-cluster',
    'selected-places-glow',
    'selected-places-ring',
    'selected-places-symbol',
  ],
} as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const widthExpr = (min: number, mid: number, max: number): any => [
  'interpolate',
  ['exponential', 1.5],
  ['zoom'],
  10,
  min,
  13,
  mid,
  16,
  max,
];

export function addLineLayers(
  map: maplibregl.Map,
  sourceId: string,
  lineId: string,
  glowId: string,
  color: string,
  widths: [number, number, number],
  opts: { glowOpacity?: number; lineOpacity?: number; dash?: number[]; visible?: boolean } = {},
) {
  const vis = opts.visible === false ? 'none' : 'visible';
  if (!map.getLayer(glowId)) {
    map.addLayer({
      id: glowId,
      type: 'line',
      source: sourceId,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: vis },
      paint: {
        'line-color': color,
        'line-width': widthExpr(widths[0] * 2.2, widths[1] * 2.4, widths[2] * 2.6),
        'line-blur': 10,
        'line-opacity': opts.glowOpacity ?? 0.32,
      },
    } as maplibregl.LayerSpecification);
  }
  if (!map.getLayer(lineId)) {
    map.addLayer({
      id: lineId,
      type: 'line',
      source: sourceId,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: vis },
      paint: {
        'line-color': color,
        'line-width': widthExpr(widths[0], widths[1], widths[2]),
        'line-opacity': opts.lineOpacity ?? 1,
        ...(opts.dash ? { 'line-dasharray': opts.dash } : {}),
      },
    } as maplibregl.LayerSpecification);
  }
}

/** Add the Dhundh sources and layers (routes, gaps, stops, blind-spot roads) to a map. */
export function addDhundhLayers(
  map: maplibregl.Map,
  data: {
    fastest: LngLat[];
    fastestGap: LngLat[];
    dhundh: LngLat[];
    dhundhGap: LngLat[];
    stops: Stop[];
    blind?: BlindRoad[];
  },
  opts: { withBlind?: boolean } = {},
) {
  const addSource = (id: string, data: GeoJSON.GeoJSON | FeatureCollection) => {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: data as never });
  };
  addSource(IDS.blind, blindFC(data.blind ?? []));
  addSource(IDS.otherPaths, emptyFC());
  addSource(IDS.fastest, lineFC(data.fastest));
  addSource(IDS.fastestGap, lineFC(data.fastestGap));
  addSource(IDS.dhundh, lineFC(data.dhundh));
  addSource(IDS.dhundhGap, lineFC(data.dhundhGap));
  addSource(IDS.stops, stopsFC(data.stops));
  if (!map.getSource(IDS.selectedPlaces)) {
    // Clustered so place markers that sit close together group when zoomed out.
    map.addSource(IDS.selectedPlaces, {
      type: 'geojson',
      data: emptyFC() as never,
      cluster: true,
      clusterRadius: 42,
      clusterMaxZoom: 15,
    } as maplibregl.GeoJSONSourceSpecification);
  }

  // blind-spot roads: sky near a stop -> gap far from one
  if (!map.getLayer('blind-roads-glow')) {
    map.addLayer({
      id: 'blind-roads-glow',
      type: 'line',
      source: IDS.blind,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: opts.withBlind ? 'visible' : 'none' },
      paint: {
        'line-color': ['interpolate', ['linear'], ['get', 'dist'], 0, COLORS.sky, 700, '#9fb0cf', 1500, COLORS.gap, 2600, COLORS.gap],
        'line-width': widthExpr(6, 12, 18),
        'line-blur': 12,
        'line-opacity': 0.22,
      },
    } as maplibregl.LayerSpecification);
  }
  if (!map.getLayer('blind-roads-line')) {
    map.addLayer({
      id: 'blind-roads-line',
      type: 'line',
      source: IDS.blind,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: opts.withBlind ? 'visible' : 'none' },
      paint: {
        'line-color': ['interpolate', ['linear'], ['get', 'dist'], 0, COLORS.sky, 700, '#9fb0cf', 1500, COLORS.gap, 2600, COLORS.gap],
        'line-width': widthExpr(1.6, 3.4, 5.4),
        'line-opacity': 0.78,
      },
    } as maplibregl.LayerSpecification);
  }

  // other compared paths (Path B, C, ...): faint --mist lines under the two main routes
  if (!map.getLayer('other-paths-line')) {
    map.addLayer({
      id: 'other-paths-line',
      type: 'line',
      source: IDS.otherPaths,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': COLORS.mist,
        'line-width': widthExpr(1.1, 1.7, 2.4),
        'line-opacity': 0.32,
      },
    } as maplibregl.LayerSpecification);
  }

  // fastest route (Path A): thin dashed --mist line, its longest gap solid in --gap
  addLineLayers(map, IDS.fastest, 'fastest-line', 'fastest-glow', COLORS.mist, [2, 3.2, 4.4], {
    glowOpacity: 0.1,
    lineOpacity: 0.8,
    dash: [2.4, 2],
  });
  addLineLayers(map, IDS.fastestGap, 'fastest-gap-line', 'fastest-gap-glow', COLORS.gap, [3.6, 6, 8], { glowOpacity: 0.45, lineOpacity: 1 });

  // selected Dhundh route: thick glowing --sky line; its longest gap is drawn
  // in Dhundh's own blue (--ice) so red always means the fastest route's gap
  addLineLayers(map, IDS.dhundh, 'dhundh-line', 'dhundh-glow', COLORS.sky, [3.4, 5.6, 7.4], { glowOpacity: 0.4, lineOpacity: 1 });
  addLineLayers(map, IDS.dhundhGap, 'dhundh-gap-line', 'dhundh-gap-glow', COLORS.ice, [4, 6.4, 8.4], { glowOpacity: 0.5, lineOpacity: 1 });

  // mapped stops: bigger ember dots when hours are confirmed, hollow ring when not
  if (!map.getLayer('stops-glow')) {
    map.addLayer({
      id: 'stops-glow',
      type: 'circle',
      source: IDS.stops,
      paint: {
        'circle-color': COLORS.ember,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 7, 14, 13, 17, 18],
        'circle-blur': 1.1,
        'circle-opacity': 0.34,
      },
    } as maplibregl.LayerSpecification);
  }
  if (!map.getLayer('stops-dot')) {
    map.addLayer({
      id: 'stops-dot',
      type: 'circle',
      source: IDS.stops,
      filter: ['==', ['get', 'hoursConfirmed'], true],
      paint: {
        'circle-color': COLORS.ember,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3.4, 14, 5.4, 17, 7.4],
        'circle-stroke-color': COLORS.night,
        'circle-stroke-width': 1.2,
        'circle-opacity': 1,
      },
    } as maplibregl.LayerSpecification);
  }
  if (!map.getLayer('stops-ring')) {
    map.addLayer({
      id: 'stops-ring',
      type: 'circle',
      source: IDS.stops,
      filter: ['!=', ['get', 'hoursConfirmed'], true],
      paint: {
        'circle-color': 'rgba(0,0,0,0)',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 2.6, 14, 4, 17, 5.4],
        'circle-stroke-color': COLORS.ember,
        'circle-stroke-width': 1.6,
        'circle-stroke-opacity': 0.95,
        'circle-opacity': 0,
      },
    } as maplibregl.LayerSpecification);
  }

  // clusters of nearby places when zoomed out (a count badge)
  if (!map.getLayer('selected-places-cluster-glow')) {
    map.addLayer({
      id: 'selected-places-cluster-glow',
      type: 'circle',
      source: IDS.selectedPlaces,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': COLORS.ember,
        'circle-radius': ['step', ['get', 'point_count'], 20, 5, 25, 12, 31],
        'circle-blur': 1.1,
        'circle-opacity': 0.35,
      },
    } as maplibregl.LayerSpecification);
  }
  if (!map.getLayer('selected-places-cluster')) {
    map.addLayer({
      id: 'selected-places-cluster',
      type: 'circle',
      source: IDS.selectedPlaces,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': COLORS.ember,
        'circle-radius': ['step', ['get', 'point_count'], 13, 5, 16, 12, 20],
        'circle-stroke-color': COLORS.night,
        'circle-stroke-width': 2.4,
      },
    } as maplibregl.LayerSpecification);
  }
  // the selected path's mapped places, highlighted on top of the stops layer
  // (a place "pretend closed" preview is drawn grey)
  if (!map.getLayer('selected-places-glow')) {
    map.addLayer({
      id: 'selected-places-glow',
      type: 'circle',
      source: IDS.selectedPlaces,
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': ['case', ['==', ['get', 'closed'], true], COLORS.slate, COLORS.ember],
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 9, 14, 16, 17, 22],
        'circle-blur': 1.1,
        'circle-opacity': ['case', ['==', ['get', 'closed'], true], 0.3, 0.5],
      },
    } as maplibregl.LayerSpecification);
  }
  // highlight ring around the hovered or selected place (amber only for places to stop)
  if (!map.getLayer('selected-places-ring')) {
    map.addLayer({
      id: 'selected-places-ring',
      type: 'circle',
      source: IDS.selectedPlaces,
      filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'highlighted'], true]],
      paint: {
        'circle-color': 'rgba(0,0,0,0)',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 13, 14, 19, 17, 25],
        'circle-stroke-color': COLORS.frost,
        'circle-stroke-width': 2,
        'circle-stroke-opacity': 0.95,
        'circle-opacity': 0,
      },
    } as maplibregl.LayerSpecification);
  }
  // one amber marker per place with a plain SVG symbol for its kind and its number
  if (!map.getLayer('selected-places-symbol')) {
    map.addLayer({
      id: 'selected-places-symbol',
      type: 'symbol',
      source: IDS.selectedPlaces,
      filter: ['!', ['has', 'point_count']],
      layout: {
        'icon-image': ['get', 'icon'],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.62, 14, 0.86, 17, 1.02],
        'icon-anchor': 'center',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    } as maplibregl.LayerSpecification);
  }
}

// ---------------------------------------------------------------------------
// Story ride map: clear line hierarchy, filtered stops
// ---------------------------------------------------------------------------

export const RIDE_IDS = {
  fastest: 'ride-fastest',
  fastestGap: 'ride-fastest-gap',
  dhundh: 'ride-dhundh',
  dhundhGap: 'ride-dhundh-gap',
  stopsOn: 'ride-stops-on',
  stopsNear: 'ride-stops-near',
} as const;

export const RIDE_LAYERS = {
  fastest: 'ride-fastest-line',
  fastestGap: 'ride-fastest-gap-line',
  dhundhGlow: 'ride-dhundh-glow',
  dhundh: 'ride-dhundh-line',
  dhundhGap: 'ride-dhundh-gap-line',
  stopsNear: 'ride-stops-near-dot',
  stopsOnGlow: 'ride-stops-on-glow',
  stopsOn: 'ride-stops-on-dot',
} as const;

/**
 * Layers for the pinned ride (story only): fastest route thin, dashed, mist;
 * Dhundh's route thick, solid, sky with a soft glow; gaps solid coral; only the
 * stops near either route, with stops on Dhundh's route larger and glowing.
 * All route sources start empty — the ride draws them in step by step.
 */
export function addRideLayers(
  map: maplibregl.Map,
  data: { stopsOn: Stop[]; stopsNear: Stop[] },
) {
  const addSource = (id: string, data: GeoJSON.GeoJSON | FeatureCollection) => {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: data as never });
  };
  addSource(RIDE_IDS.fastest, lineFC([]));
  addSource(RIDE_IDS.fastestGap, lineFC([]));
  addSource(RIDE_IDS.dhundh, lineFC([]));
  addSource(RIDE_IDS.dhundhGap, lineFC([]));
  addSource(RIDE_IDS.stopsOn, stopsFC(data.stopsOn));
  addSource(RIDE_IDS.stopsNear, stopsFC(data.stopsNear));

  // 1) fastest route: 3 px, dashed, --mist at 70%
  if (!map.getLayer(RIDE_LAYERS.fastest)) {
    map.addLayer({
      id: RIDE_LAYERS.fastest,
      type: 'line',
      source: RIDE_IDS.fastest,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: {
        'line-color': COLORS.mist,
        'line-opacity': 0.7,
        'line-width': 3,
        'line-dasharray': [2.4, 2],
      },
    } as maplibregl.LayerSpecification);
  }
  // its longest gap drawn over it: solid --gap, 5 px
  if (!map.getLayer(RIDE_LAYERS.fastestGap)) {
    map.addLayer({
      id: RIDE_LAYERS.fastestGap,
      type: 'line',
      source: RIDE_IDS.fastestGap,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': COLORS.gap,
        'line-opacity': 1,
        'line-width': 5,
      },
    } as maplibregl.LayerSpecification);
  }
  // 2) Dhundh's route above the fastest: soft wider glow under a 6 px solid sky line
  if (!map.getLayer(RIDE_LAYERS.dhundhGlow)) {
    map.addLayer({
      id: RIDE_LAYERS.dhundhGlow,
      type: 'line',
      source: RIDE_IDS.dhundh,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': COLORS.sky,
        'line-width': 18,
        'line-blur': 12,
        'line-opacity': 0,
      },
    } as maplibregl.LayerSpecification);
  }
  if (!map.getLayer(RIDE_LAYERS.dhundh)) {
    map.addLayer({
      id: RIDE_LAYERS.dhundh,
      type: 'line',
      source: RIDE_IDS.dhundh,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': COLORS.sky,
        'line-opacity': 1,
        'line-width': 6,
      },
    } as maplibregl.LayerSpecification);
  }
  // its longest gap in Dhundh's own blue, solid 5 px
  if (!map.getLayer(RIDE_LAYERS.dhundhGap)) {
    map.addLayer({
      id: RIDE_LAYERS.dhundhGap,
      type: 'line',
      source: RIDE_IDS.dhundhGap,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': COLORS.ice,
        'line-opacity': 1,
        'line-width': 5,
      },
    } as maplibregl.LayerSpecification);
  }
  // 3) stops near only the fastest route: small and dim
  if (!map.getLayer(RIDE_LAYERS.stopsNear)) {
    map.addLayer({
      id: RIDE_LAYERS.stopsNear,
      type: 'circle',
      source: RIDE_IDS.stopsNear,
      paint: {
        'circle-color': COLORS.ember,
        'circle-radius': 2.6,
        'circle-opacity': 0.55,
        'circle-stroke-color': COLORS.night,
        'circle-stroke-width': 0.8,
        'circle-stroke-opacity': 0.55,
      },
    } as maplibregl.LayerSpecification);
  }
  // stops on Dhundh's route: full ember dots with a glow
  if (!map.getLayer(RIDE_LAYERS.stopsOnGlow)) {
    map.addLayer({
      id: RIDE_LAYERS.stopsOnGlow,
      type: 'circle',
      source: RIDE_IDS.stopsOn,
      paint: {
        'circle-color': COLORS.ember,
        'circle-radius': 15,
        'circle-blur': 1.15,
        'circle-opacity': 0,
      },
    } as maplibregl.LayerSpecification);
  }
  if (!map.getLayer(RIDE_LAYERS.stopsOn)) {
    map.addLayer({
      id: RIDE_LAYERS.stopsOn,
      type: 'circle',
      source: RIDE_IDS.stopsOn,
      paint: {
        'circle-color': COLORS.ember,
        'circle-radius': 5,
        'circle-opacity': 0,
        'circle-stroke-color': COLORS.night,
        'circle-stroke-width': 1.4,
        'circle-stroke-opacity': 0,
      },
    } as maplibregl.LayerSpecification);
  }
}

// ---------------------------------------------------------------------------
// Simulated ride overlay: travelled / remaining line, headlight cone, rider,
// pulse ring and the ember pulse when a mapped stop is passed
// ---------------------------------------------------------------------------

export const RIDE_OVERLAY_IDS = {
  travelled: 'ride-travelled',
  remaining: 'ride-remaining',
  rider: 'ride-rider',
  stopPulse: 'ride-stop-pulse',
} as const;

/** Base-style layers that cost the most to draw at a steep pitch. */
const HEAVY_BASE_LAYERS = ['building', 'landcover-wood', 'landuse', 'park', 'waterway', 'railway', 'boundary', 'road-path'];

export const RIDE_OVERLAY_LAYERS = {
  accuracy: 'ride-accuracy-fill',
  cone: 'ride-cone-fill',
  travelled: 'ride-travelled-line',
  remaining: 'ride-remaining-line',
  stopPulse: 'ride-stop-pulse-dot',
  riderPulse: 'ride-rider-pulse',
  riderDot: 'ride-rider-dot',
} as const;

const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

export function emptyFC(): FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

/** Create the ride overlay sources and layers once (they start empty). */
export function addRideOverlayLayers(map: maplibregl.Map) {
  if (!map.getSource(RIDE_OVERLAY_IDS.travelled)) {
    map.addSource(RIDE_OVERLAY_IDS.travelled, { type: 'geojson', data: EMPTY_FC as never });
  }
  if (!map.getSource(RIDE_OVERLAY_IDS.remaining)) {
    map.addSource(RIDE_OVERLAY_IDS.remaining, { type: 'geojson', data: EMPTY_FC as never });
  }
  if (!map.getSource(RIDE_OVERLAY_IDS.rider)) {
    map.addSource(RIDE_OVERLAY_IDS.rider, { type: 'geojson', data: EMPTY_FC as never });
  }
  if (!map.getSource(RIDE_OVERLAY_IDS.stopPulse)) {
    map.addSource(RIDE_OVERLAY_IDS.stopPulse, { type: 'geojson', data: EMPTY_FC as never });
  }

  // live accuracy circle: a soft sky disc around the reported position
  if (!map.getLayer(RIDE_OVERLAY_LAYERS.accuracy)) {
    map.addLayer({
      id: RIDE_OVERLAY_LAYERS.accuracy,
      type: 'fill',
      source: RIDE_OVERLAY_IDS.rider,
      filter: ['==', ['get', 'kind'], 'accuracy'],
      layout: { visibility: 'none' },
      paint: { 'fill-color': COLORS.sky, 'fill-opacity': 0.14 },
    } as maplibregl.LayerSpecification);
  }
  // headlight cone: low-opacity ice fan ahead of the rider (same source as the rider)
  if (!map.getLayer(RIDE_OVERLAY_LAYERS.cone)) {
    map.addLayer({
      id: RIDE_OVERLAY_LAYERS.cone,
      type: 'fill',
      source: RIDE_OVERLAY_IDS.rider,
      filter: ['==', ['get', 'kind'], 'cone'],
      layout: { visibility: 'none' },
      paint: { 'fill-color': COLORS.ice, 'fill-opacity': 0.16 },
    } as maplibregl.LayerSpecification);
  }
  // travelled part of the route: muted slate
  if (!map.getLayer(RIDE_OVERLAY_LAYERS.travelled)) {
    map.addLayer({
      id: RIDE_OVERLAY_LAYERS.travelled,
      type: 'line',
      source: RIDE_OVERLAY_IDS.travelled,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: {
        'line-color': COLORS.slate,
        'line-width': widthExpr(2.4, 4, 5.6),
        'line-opacity': 0.7,
      },
    } as maplibregl.LayerSpecification);
  }
  // remaining part: the normal sky blue
  if (!map.getLayer(RIDE_OVERLAY_LAYERS.remaining)) {
    map.addLayer({
      id: RIDE_OVERLAY_LAYERS.remaining,
      type: 'line',
      source: RIDE_OVERLAY_IDS.remaining,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: {
        'line-color': COLORS.sky,
        'line-width': widthExpr(3.4, 5.6, 7.4),
        'line-opacity': 1,
      },
    } as maplibregl.LayerSpecification);
  }
  // ember pulse on a passed stop (t goes 0 -> 1 over the pulse)
  if (!map.getLayer(RIDE_OVERLAY_LAYERS.stopPulse)) {
    map.addLayer({
      id: RIDE_OVERLAY_LAYERS.stopPulse,
      type: 'circle',
      source: RIDE_OVERLAY_IDS.stopPulse,
      layout: { visibility: 'none' },
      paint: {
        'circle-color': COLORS.ember,
        'circle-blur': 0.5,
        'circle-radius': ['interpolate', ['linear'], ['get', 't'], 0, 8, 1, 30],
        'circle-opacity': ['interpolate', ['linear'], ['get', 't'], 0, 0.7, 1, 0],
      },
    } as maplibregl.LayerSpecification);
  }
  // rider pulse ring (pulse goes 0 -> 1; negative = reduced motion, hidden)
  if (!map.getLayer(RIDE_OVERLAY_LAYERS.riderPulse)) {
    map.addLayer({
      id: RIDE_OVERLAY_LAYERS.riderPulse,
      type: 'circle',
      source: RIDE_OVERLAY_IDS.rider,
      layout: { visibility: 'none' },
      filter: ['all', ['==', ['get', 'kind'], 'rider'], ['>=', ['get', 'pulse'], 0]],
      paint: {
        'circle-color': COLORS.sky,
        'circle-radius': ['interpolate', ['linear'], ['get', 'pulse'], 0, 7, 1, 26],
        'circle-opacity': ['interpolate', ['linear'], ['get', 'pulse'], 0, 0.55, 1, 0],
      },
    } as maplibregl.LayerSpecification);
  }
  // rider dot: sky blue with a night outline
  if (!map.getLayer(RIDE_OVERLAY_LAYERS.riderDot)) {
    map.addLayer({
      id: RIDE_OVERLAY_LAYERS.riderDot,
      type: 'circle',
      source: RIDE_OVERLAY_IDS.rider,
      filter: ['==', ['get', 'kind'], 'rider'],
      layout: { visibility: 'none' },
      paint: {
        'circle-color': COLORS.sky,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 5, 17, 7],
        'circle-stroke-color': COLORS.night,
        'circle-stroke-width': 2,
      },
    } as maplibregl.LayerSpecification);
  }
}

export function setRideOverlayVisible(map: maplibregl.Map, visible: boolean) {
  setLayersVisible(map, Object.values(RIDE_OVERLAY_LAYERS), visible);
}

/** Hide the heaviest base layers while the camera is pitched, so angled view stays smooth. */
export function setAngledBaseLayers(map: maplibregl.Map, angled: boolean) {
  const v = angled ? 'none' : 'visible';
  for (const id of HEAVY_BASE_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }
}

export function setLayersVisible(map: maplibregl.Map, layerIds: readonly string[], visible: boolean) {
  const v = visible ? 'visible' : 'none';
  for (const id of layerIds) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }
}

/** Move camera to show all points of the given routes. */
export function fitToCoords(
  map: maplibregl.Map,
  coords: LngLat[],
  padding: number | maplibregl.PaddingOptions = 48,
  opts: { pitch?: number; bearing?: number; maxZoom?: number; duration?: number } = {},
) {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const c of coords) {
    if (c[0] < minLng) minLng = c[0];
    if (c[1] < minLat) minLat = c[1];
    if (c[0] > maxLng) maxLng = c[0];
    if (c[1] > maxLat) maxLat = c[1];
  }
  map.fitBounds(
    [
      [minLng, minLat],
      [maxLng, maxLat],
    ],
    {
      padding: typeof padding === 'number' ? { top: padding, bottom: padding, left: padding, right: padding } : padding,
      pitch: opts.pitch ?? 0,
      bearing: opts.bearing ?? 0,
      maxZoom: opts.maxZoom ?? 15,
      duration: opts.duration ?? 0,
    },
  );
}
