import { useEffect, useRef } from 'react';
import { useReducedMotion } from '../lib/motion';

export interface FogStop {
  x: number;
  y: number;
  r: number;
}

interface FogCanvasProps {
  className?: string;
  /** Fog colour: cool ice on light sections, mist on dark ones. */
  tone?: 'light' | 'dark';
  /** Draw slow snow particles. */
  snow?: boolean;
  /** 0..1 overall fog strength. */
  density?: number;
  /**
   * Screen-space mapped stops. Fog thins in a soft amber circle around each
   * one, and the stop gets a faint warm glow.
   */
  getStops?: () => FogStop[];
  /** 0..1 how strongly the stops thin the fog (0 hides the effect). */
  thin?: number;
  /** Amber glow around stops. */
  amber?: boolean;
  ariaHidden?: boolean;
  /** Live values read every frame (scroll-scrubbed, avoids React re-renders). */
  liveRef?: { current: { thin?: number; density?: number; snow?: boolean; amber?: boolean } };
}

const TILE = 256;

interface TileSet {
  tiles: HTMLCanvasElement[];
  color: string;
}

let tileCache: Record<string, TileSet> | null = null;

function makeTile(color: string, seed: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = TILE;
  c.height = TILE;
  const g = c.getContext('2d')!;
  let s = seed;
  const rnd = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  const blobs = 42;
  for (let i = 0; i < blobs; i++) {
    const x = rnd() * TILE;
    const y = rnd() * TILE;
    const r = 26 + rnd() * 78;
    const a = 0.035 + rnd() * 0.075;
    for (const ox of [0, TILE, -TILE]) {
      for (const oy of [0, TILE, -TILE]) {
        if (ox !== 0 && oy !== 0) continue;
        const cx = x + ox;
        const cy = y + oy;
        if (cx + r < 0 || cx - r > TILE || cy + r < 0 || cy - r > TILE) continue;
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

function getTiles(tone: 'light' | 'dark'): TileSet {
  if (!tileCache) tileCache = {};
  if (!tileCache[tone]) {
    const color = tone === 'light' ? '216,238,251' : '201,214,227';
    tileCache[tone] = {
      color,
      tiles: [makeTile(color, 11 + (tone === 'light' ? 0 : 7)), makeTile(color, 97 + (tone === 'light' ? 0 : 13)), makeTile(color, 503 + (tone === 'light' ? 0 : 29))],
    };
  }
  return tileCache[tone];
}

interface Flake {
  x: number;
  y: number;
  r: number;
  vy: number;
  drift: number;
  phase: number;
  alpha: number;
}

interface Layer {
  scale: number;
  vx: number;
  vy: number;
  alpha: number;
  offX: number;
  offY: number;
}

export default function FogCanvas({
  className,
  tone = 'dark',
  snow = false,
  density = 1,
  getStops,
  thin = 0,
  amber = true,
  ariaHidden = true,
  liveRef,
}: FogCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef<(() => void) | null>(null);
  const reduced = useReducedMotion();
  const propsRef = useRef({ tone, snow, density, getStops, thin, amber, liveRef });
  propsRef.current = { tone, snow, density, getStops, thin, amber, liveRef };
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let raf = 0;
    let visible = true;
    let last = 0;
    let time = 0;
    let flakes: Flake[] = [];
    let patterns: Record<string, CanvasPattern[]> = {};
    const layers: Layer[] = [
      { scale: 3.6, vx: 5.5, vy: 1.6, alpha: 0.85, offX: 0, offY: 0 },
      { scale: 2.7, vx: -3.6, vy: 1.1, alpha: 0.7, offX: 120, offY: 40 },
      { scale: 2.0, vx: 2.2, vy: 2.2, alpha: 0.55, offX: 220, offY: 90 },
    ];

    const makePatterns = () => {
      patterns = {};
      for (const t of ['light', 'dark'] as const) {
        patterns[t] = getTiles(t).tiles.map((tile) => ctx.createPattern(tile, 'repeat') as CanvasPattern);
      }
    };

    const seedFlakes = () => {
      const isSmall = w < 768;
      const count = Math.min(isSmall ? 30 : 84, Math.max(12, Math.round((w * h) / 30000)));
      flakes = [];
      for (let i = 0; i < count; i++) {
        flakes.push({
          x: Math.random() * w,
          y: Math.random() * h,
          r: 0.5 + Math.random() * 1.3,
          vy: 10 + Math.random() * 26,
          drift: 4 + Math.random() * 9,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.22 + Math.random() * 0.45,
        });
      }
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!patterns.dark) makePatterns();
      seedFlakes();
      if (reducedRef.current) draw();
    };

    const draw = () => {
      const p = propsRef.current;
      const live = p.liveRef?.current;
      const density = live?.density ?? p.density;
      const thin = live?.thin ?? p.thin;
      const snowOn = live?.snow ?? p.snow;
      const amberOn = live?.amber ?? p.amber;
      const pats = patterns[p.tone];
      ctx.clearRect(0, 0, w, h);
      if (!pats) return;

      // 1) drifting fog layers
      for (let i = 0; i < layers.length; i++) {
        const L = layers[i];
        const ox = ((L.offX + time * L.vx) % (TILE * L.scale) + TILE * L.scale) % (TILE * L.scale);
        const oy = ((L.offY + time * L.vy) % (TILE * L.scale) + TILE * L.scale) % (TILE * L.scale);
        ctx.save();
        ctx.globalAlpha = Math.min(1, L.alpha * density);
        ctx.translate(ox - TILE * L.scale, oy - TILE * L.scale);
        ctx.scale(L.scale, L.scale);
        ctx.fillStyle = pats[i];
        const startX = 0;
        const startY = 0;
        const endX = (w + TILE * L.scale * 2) / L.scale;
        const endY = (h + TILE * L.scale * 2) / L.scale;
        ctx.fillRect(startX, startY, endX, endY);
        ctx.restore();
      }

      // 2) mapped stops thin the fog and give off a warm glow
      if (thin > 0.01 && p.getStops) {
        const stops = p.getStops();
        if (stops.length) {
          ctx.save();
          ctx.globalCompositeOperation = 'destination-out';
          for (const s of stops) {
            const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r);
            g.addColorStop(0, `rgba(0,0,0,${0.92 * thin})`);
            g.addColorStop(0.45, `rgba(0,0,0,${0.55 * thin})`);
            g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.restore();
          if (amberOn) {
            ctx.save();
            ctx.globalCompositeOperation = 'lighter';
            for (const s of stops) {
              const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 1.15);
              g.addColorStop(0, `rgba(255,181,71,${0.15 * thin})`);
              g.addColorStop(0.5, `rgba(255,181,71,${0.045 * thin})`);
              g.addColorStop(1, 'rgba(255,181,71,0)');
              ctx.fillStyle = g;
              ctx.beginPath();
              ctx.arc(s.x, s.y, s.r * 1.15, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }
        }
      }

      // 3) slow, small snow
      if (snowOn && !reducedRef.current) {
        ctx.save();
        for (const f of flakes) {
          const x = f.x + Math.sin(time * 0.45 + f.phase) * f.drift;
          ctx.globalAlpha = f.alpha;
          ctx.fillStyle = p.tone === 'light' ? 'rgb(91,107,128)' : 'rgb(216,238,251)';
          ctx.beginPath();
          ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    };

    drawRef.current = draw;

    const tick = (now: number) => {
      raf = 0;
      if (!visible || document.hidden) return;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
      last = now;
      time += dt;
      if (!reducedRef.current) {
        for (const f of flakes) {
          f.y += f.vy * dt;
          if (f.y > h + 4) {
            f.y = -4;
            f.x = Math.random() * w;
          }
        }
      }
      draw();
      if (!reducedRef.current) raf = requestAnimationFrame(tick);
    };

    const start = () => {
      if (raf || reducedRef.current) return;
      last = 0;
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    resize();
    const ro = new ResizeObserver(() => resize());
    ro.observe(canvas);

    const io = new IntersectionObserver(
      (entries) => {
        visible = entries[0]?.isIntersecting ?? true;
        if (visible) {
          if (reducedRef.current) draw();
          else start();
        } else {
          stop();
        }
      },
      { rootMargin: '80px' },
    );
    io.observe(canvas);

    const onVis = () => {
      if (document.hidden) stop();
      else if (visible && !reducedRef.current) start();
    };
    document.addEventListener('visibilitychange', onVis);

    if (reducedRef.current) draw();
    else start();

    return () => {
      stop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      drawRef.current = null;
    };
  }, []);

  // redraw once when static (reduced-motion) props change
  useEffect(() => {
    if (reduced) drawRef.current?.();
  }, [reduced, density, thin, tone, snow, amber]);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      aria-hidden={ariaHidden}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    />
  );
}
