/**
 * Pre-rendered fog textures.
 *
 * The noise is generated once per tone into small offscreen canvases and
 * cached for the life of the page. Animation only moves and fades these
 * textures — it never generates noise per frame.
 */

export const FOG_TILE = 256;

export type FogTone = 'light' | 'dark';

interface TileSet {
  tiles: HTMLCanvasElement[];
  color: string;
}

let tileCache: Record<string, TileSet> | null = null;

function makeTile(color: string, seed: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = FOG_TILE;
  c.height = FOG_TILE;
  const g = c.getContext('2d')!;
  let s = seed;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const blobs = 42;
  for (let i = 0; i < blobs; i++) {
    const x = rnd() * FOG_TILE;
    const y = rnd() * FOG_TILE;
    const r = 26 + rnd() * 78;
    const a = 0.035 + rnd() * 0.075;
    for (const ox of [0, FOG_TILE, -FOG_TILE]) {
      for (const oy of [0, FOG_TILE, -FOG_TILE]) {
        if (ox !== 0 && oy !== 0) continue;
        const cx = x + ox;
        const cy = y + oy;
        if (cx + r < 0 || cx - r > FOG_TILE || cy + r < 0 || cy - r > FOG_TILE) continue;
        const grd = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        grd.addColorStop(0, `rgba(${color},${a})`);
        grd.addColorStop(0.55, `rgba(${color},${a * 0.45})`);
        grd.addColorStop(1, `rgba(${color},0)`);
        g.fillStyle = grd;
        g.beginPath();
        g.arc(cx, cy, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  return c;
}

/** Three pre-rendered, tileable fog textures for the given tone. Built once, then reused. */
export function getFogTiles(tone: FogTone): HTMLCanvasElement[] {
  if (!tileCache) tileCache = {};
  if (!tileCache[tone]) {
    const color = tone === 'light' ? '216,238,251' : '201,214,227';
    const offset = tone === 'light' ? 0 : 7;
    tileCache[tone] = {
      color,
      tiles: [makeTile(color, 11 + offset), makeTile(color, 97 + offset * 2), makeTile(color, 503 + offset * 4)],
    };
  }
  return tileCache[tone].tiles;
}
