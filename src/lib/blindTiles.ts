/**
 * Blind-spot tiles for `/app`: reads `public/data/blindspot/<city>/index.json`
 * and only loads the tiles whose bounds intersect the current map viewport.
 * Each tile is a GeoJSON source drawn by a line layer with the same five-band
 * paint (distance to the nearest mapped place to stop).
 */
import type * as maplibregl from 'maplibre-gl';

export interface BlindTileMeta {
  file: string;
  bounds: [number, number, number, number];
  features: number;
}

export interface BlindIndex {
  city: string;
  grid: [number, number];
  bbox: [number, number, number, number];
  definition: string;
  tiles: BlindTileMeta[];
}

export const BLIND_BANDS: { maxM: number; label: string; color: string }[] = [
  { maxM: 300, label: '0–300 m', color: '#7CC4F0' },
  { maxM: 800, label: '300–800 m', color: '#A6D8F5' },
  { maxM: 1500, label: '800–1500 m', color: '#C9D6E3' },
  { maxM: 3000, label: '1500–3000 m', color: '#D9A18F' },
  { maxM: Infinity, label: 'over 3000 m', color: '#E86A6A' },
];

/** Shared paint expression: dist_m -> one of the five bands (sky to gap red). */
const BAND_COLOR: maplibregl.ExpressionSpecification = [
  'step',
  ['coalesce', ['get', 'dist_m'], 0],
  BLIND_BANDS[0].color,
  BLIND_BANDS[0].maxM,
  BLIND_BANDS[1].color,
  BLIND_BANDS[1].maxM,
  BLIND_BANDS[2].color,
  BLIND_BANDS[2].maxM,
  BLIND_BANDS[3].color,
  BLIND_BANDS[3].maxM,
  BLIND_BANDS[4].color,
];

const LINE_WIDTH: maplibregl.ExpressionSpecification = [
  'interpolate',
  ['exponential', 1.5],
  ['zoom'],
  10,
  1.6,
  13,
  3.2,
  16,
  5,
];

const indexCache = new Map<string, Promise<BlindIndex>>();

export function loadBlindIndex(city: string): Promise<BlindIndex> {
  let p = indexCache.get(city);
  if (!p) {
    p = fetch(`/data/blindspot/${city}/index.json`).then((r) => {
      if (!r.ok) throw new Error(`blind-spot index ${city}: ${r.status}`);
      return r.json() as Promise<BlindIndex>;
    });
    p.catch(() => indexCache.delete(city));
    indexCache.set(city, p);
  }
  return p;
}

const tileCache = new Map<string, Promise<GeoJSON.FeatureCollection>>();

async function readTile(res: Response): Promise<GeoJSON.FeatureCollection> {
  const buf = await res.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let text: string;
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    // gzip bytes: decompress in the browser
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    text = await new Response(stream).text();
  } else {
    text = new TextDecoder().decode(buf);
  }
  return JSON.parse(text) as GeoJSON.FeatureCollection;
}

export function loadBlindTile(city: string, file: string): Promise<GeoJSON.FeatureCollection> {
  const key = `${city}/${file}`;
  let p = tileCache.get(key);
  if (!p) {
    p = fetch(`/data/blindspot/${city}/${file}`).then((r) => {
      if (!r.ok) throw new Error(`blind-spot tile ${key}: ${r.status}`);
      return readTile(r);
    });
    p.catch(() => tileCache.delete(key));
    tileCache.set(key, p);
  }
  return p;
}

export interface BlindTileState {
  city: string | null;
  index: BlindIndex | null;
  loaded: Set<string>;
  loading: Set<string>;
  layerIds: string[];
  sourceIds: string[];
}

export function createBlindTileState(): BlindTileState {
  return { city: null, index: null, loaded: new Set(), loading: new Set(), layerIds: [], sourceIds: [] };
}

function removeCityLayers(map: maplibregl.Map, state: BlindTileState) {
  for (const id of state.layerIds) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  for (const id of state.sourceIds) {
    if (map.getSource(id)) map.removeSource(id);
  }
  state.layerIds = [];
  state.sourceIds = [];
  state.loaded.clear();
  state.loading.clear();
}

export function setBlindTilesVisible(map: maplibregl.Map, state: BlindTileState, visible: boolean) {
  const v = visible ? 'visible' : 'none';
  for (const id of state.layerIds) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v);
  }
}

function tileIntersects(
  tile: [number, number, number, number],
  view: [number, number, number, number],
  margin: number,
): boolean {
  return !(tile[2] < view[0] - margin || tile[0] > view[2] + margin || tile[3] < view[1] - margin || tile[1] > view[3] + margin);
}

/**
 * Load every tile of `city` that intersects the current viewport and add it
 * as a GeoJSON source + one shared line layer. Safe to call on every moveend.
 */
export async function syncBlindTiles(map: maplibregl.Map, state: BlindTileState, city: string): Promise<void> {
  if (state.city !== city) {
    removeCityLayers(map, state);
    state.city = city;
    state.index = null;
  }
  if (!state.index) {
    const idx = await loadBlindIndex(city);
    if (state.city !== city) return;
    state.index = idx;
  }
  const b = map.getBounds();
  const view: [number, number, number, number] = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  const beforeId = map.getLayer('fastest-glow') ? 'fastest-glow' : undefined;
  const jobs: Promise<void>[] = [];
  for (const tile of state.index.tiles) {
    if (!tileIntersects(tile.bounds, view, 0.012)) continue;
    if (state.loaded.has(tile.file) || state.loading.has(tile.file)) continue;
    state.loading.add(tile.file);
    jobs.push(
      loadBlindTile(city, tile.file)
        .then((fc) => {
          state.loading.delete(tile.file);
          if (state.city !== city) return;
          const srcId = `blind-${city}-${tile.file}-src`;
          const layerId = `blind-${city}-${tile.file}-line`;
          if (!map.getSource(srcId)) {
            map.addSource(srcId, { type: 'geojson', data: fc as never });
            state.sourceIds.push(srcId);
          }
          if (!map.getLayer(layerId)) {
            map.addLayer(
              {
                id: layerId,
                type: 'line',
                source: srcId,
                layout: { 'line-cap': 'round', 'line-join': 'round' },
                paint: {
                  'line-color': BAND_COLOR,
                  'line-width': LINE_WIDTH,
                  'line-opacity': 0.85,
                },
              } as maplibregl.LayerSpecification,
              beforeId,
            );
            state.layerIds.push(layerId);
          }
          state.loaded.add(tile.file);
        })
        .catch((e) => {
          state.loading.delete(tile.file);
          // A failed tile stays unloaded; the next moveend can retry it.
          console.warn('blind-spot tile failed', city, tile.file, e);
        }),
    );
  }
  await Promise.all(jobs);
}
