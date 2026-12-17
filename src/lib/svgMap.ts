import type { LngLat } from '../data/dhundh';
import { lerp } from './geo';
import { COLORS } from './mapLayers';

/** Projects [lng, lat] into an SVG viewBox, preserving aspect ratio. */
export interface Projector {
  x: (lng: number) => number;
  y: (lat: number) => number;
}

export function makeProjector(coords: LngLat[], pad = 18, w = 400, h = 310): Projector {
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
  const kx = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180));
  const spanX = Math.max(1e-6, (maxLng - minLng) * kx);
  const spanY = Math.max(1e-6, maxLat - minLat);
  const s = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanY);
  const offX = (w - spanX * s) / 2;
  const offY = (h - spanY * s) / 2;
  return {
    x: (lng) => offX + (lng - minLng) * kx * s,
    y: (lat) => h - offY - (lat - minLat) * s,
  };
}

export function pathOf(coords: LngLat[], p: Projector): string {
  if (!coords.length) return '';
  let d = '';
  for (let i = 0; i < coords.length; i++) {
    d += `${i === 0 ? 'M' : 'L'}${p.x(coords[i][0]).toFixed(1)} ${p.y(coords[i][1]).toFixed(1)}`;
    if (i < coords.length - 1) d += ' ';
  }
  return d;
}

export function lerpColor(a: string, b: string, t: number): string {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  const c = pa.map((v, i) => Math.round(lerp(v, pb[i], Math.max(0, Math.min(1, t)))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

/** Road colour by distance to the nearest mapped stop: sky near -> gap far. */
export function distColor(dist: number, nearM = 700, farM = 1500): string {
  if (dist <= nearM) return lerpColor(COLORS.sky, '#9fb0cf', dist / nearM);
  if (dist <= farM) return lerpColor('#9fb0cf', COLORS.gap, (dist - nearM) / (farM - nearM));
  return COLORS.gap;
}
