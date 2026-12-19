import { useEffect, useRef } from 'react';
import { useReducedMotion } from '../lib/motion';
import { getFogTiles } from '../lib/fogTextures';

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

/** Backing-store scale: the canvas is drawn at half CSS resolution and scaled up by CSS. */
const SCALE = 0.5;
/** Extra texture margin (CSS px) so drifting never exposes an edge. */
const MARGIN = 96;

const MAX_SNOW_DESKTOP = 120;
const MAX_SNOW_MOBILE = 50;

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

/** Pre-rendered, screen-sized fog texture for one drifting layer. */
function makeLayerTexture(tone: 'light' | 'dark', index: number, cw: number, ch: number, scale: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const g = c.getContext('2d')!;
  const tile = getFogTiles(tone)[index] ?? getFogTiles(tone)[0];
  const pat = g.createPattern(tile, 'repeat')!;
  g.save();
  g.scale(scale, scale);
  g.fillStyle = pat;
  g.fillRect(0, 0, cw / scale, ch / scale);
  g.restore();
  return c;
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
    let raf = 0;
    let visible = true;
    let last = 0;
    let time = 0;
    let flakes: Flake[] = [];
    let textures: Record<'light' | 'dark', HTMLCanvasElement[]> = { light: [], dark: [] };
    let textureKey = '';
    // Adaptive quality: when frames are slow, draw at a lower backing resolution
    // and at half frame rate so the fog never competes with the map.
    const QUALITY_STEPS = [1, 0.7, 0.5] as const;
    let qualityStep = 0;
    let quality = 1;
    let slow = false;
    let slowFrames = 0;
    let frameSkip = false;
    const layers: Layer[] = [
      { scale: 3.6, vx: 5.5, vy: 1.6, alpha: 0.85, offX: 0, offY: 0 },
      { scale: 2.7, vx: -3.6, vy: 1.1, alpha: 0.7, offX: 120, offY: 40 },
      { scale: 2.0, vx: 2.2, vy: 2.2, alpha: 0.55, offX: 220, offY: 90 },
    ];

    const seedFlakes = () => {
      const isSmall = w < 768;
      const max = isSmall ? MAX_SNOW_MOBILE : MAX_SNOW_DESKTOP;
      const count = Math.min(max, Math.max(12, Math.round((w * h) / 30000)));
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

    const buildTextures = () => {
      const cw = canvas.width;
      const ch = canvas.height;
      const key = `${cw}x${ch}`;
      if (key === textureKey) return;
      textureKey = key;
      const effScale = SCALE * quality;
      const mx = Math.round(MARGIN * effScale);
      textures = {
        light: layers.map((L, i) => makeLayerTexture('light', i, cw + mx * 2, ch + mx * 2, L.scale)),
        dark: layers.map((L, i) => makeLayerTexture('dark', i, cw + mx * 2, ch + mx * 2, L.scale)),
      };
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));
      const effScale = SCALE * quality;
      const cw = Math.max(1, Math.round(w * effScale));
      const ch = Math.max(1, Math.round(h * effScale));
      canvas.width = cw;
      canvas.height = ch;
      // draw in CSS pixels; the backing store is a fraction of CSS resolution
      ctx.setTransform(effScale, 0, 0, effScale, 0, 0);
      buildTextures();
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
      const tex = textures[p.tone];
      ctx.clearRect(0, 0, w, h);
      if (!tex.length) return;

      // 1) drifting fog layers — pre-rendered textures, only moved and faded
      if (density > 0.005) {
        for (let i = 0; i < layers.length; i++) {
          const L = layers[i];
          const ox = (((L.offX + time * L.vx) % MARGIN) + MARGIN) % MARGIN;
          const oy = (((L.offY + time * L.vy) % MARGIN) + MARGIN) % MARGIN;
          ctx.globalAlpha = Math.min(1, L.alpha * density);
          const effScale = SCALE * quality;
          ctx.drawImage(tex[i], ox - MARGIN, oy - MARGIN, tex[i].width / effScale, tex[i].height / effScale);
        }
        ctx.globalAlpha = 1;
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

    let lastSlowCheck = 0;
    const tick = (now: number) => {
      raf = 0;
      if (!visible || document.hidden) return;
      const rawMs = last ? now - last : 16;
      const dt = last ? Math.min(0.05, rawMs / 1000) : 0.016;
      last = now;
      time += dt;
      // Slow-frame detection: average over 20 frames, then lower quality once.
      if (rawMs > 0 && rawMs < 500) {
        slowFrames += 1;
        if (slowFrames >= 20) {
          const avg = (now - lastSlowCheck) / slowFrames;
          lastSlowCheck = now;
          slowFrames = 0;
          if (avg > 30 && qualityStep < QUALITY_STEPS.length - 1) {
            qualityStep += 1;
            quality = QUALITY_STEPS[qualityStep];
            slow = true;
            frameSkip = false;
            textureKey = '';
            resize();
            if (!reducedRef.current) rafReschedule();
            return;
          }
          if (avg < 20) slow = false;
        }
      }
      if (!reducedRef.current) {
        for (const f of flakes) {
          f.y += f.vy * dt;
          if (f.y > h + 4) {
            f.y = -4;
            f.x = Math.random() * w;
          }
        }
      }
      // In slow mode, draw every other frame (about 30 fps).
      if (slow) {
        frameSkip = !frameSkip;
        if (frameSkip) {
          raf = requestAnimationFrame(tick);
          return;
        }
      }
      draw();
      if (!reducedRef.current) raf = requestAnimationFrame(tick);
    };
    const rafReschedule = () => {
      if (!raf && !reducedRef.current) raf = requestAnimationFrame(tick);
    };

    const start = () => {
      if (raf || reducedRef.current) return;
      last = 0;
      lastSlowCheck = performance.now();
      slowFrames = 0;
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
