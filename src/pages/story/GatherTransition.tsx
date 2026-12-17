import { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { easeOutCubic } from '../../lib/geo';
import { useIsMobile, useReducedMotion } from '../../lib/motion';

gsap.registerPlugin(ScrollTrigger);

interface TargetDot {
  /** Normalised layout position (0..1 in the layout box). */
  nx: number;
  ny: number;
  kind: 'text' | 'ring' | 'stop';
}

interface Dot extends TargetDot {
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  tx: number;
  ty: number;
  r: number;
  alpha: number;
  color: string;
  phase: number;
  stagger: number;
}

const LAYOUT_W = 920;
const LAYOUT_H = 240;

function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

/** Sample the wordmark and ring mark into dot targets. */
function buildTargets(): TargetDot[] {
  const oc = document.createElement('canvas');
  oc.width = LAYOUT_W;
  oc.height = LAYOUT_H;
  const g = oc.getContext('2d');
  const out: TargetDot[] = [];
  if (!g) return out;

  g.fillStyle = '#ffffff';
  g.textBaseline = 'middle';
  g.font = '500 146px Geist, "Segoe UI", system-ui, sans-serif';

  const ringCx = 98;
  const ringCy = LAYOUT_H / 2;
  const ringR = 62;
  const textX = ringCx + ringR + 62;
  g.fillText('Dhundh', textX, LAYOUT_H / 2 + 6);

  const img = g.getImageData(0, 0, LAYOUT_W, LAYOUT_H).data;
  const step = 5.5;
  for (let y = 0; y < LAYOUT_H; y += step) {
    for (let x = 0; x < LAYOUT_W; x += step) {
      const a = img[(Math.floor(y) * LAYOUT_W + Math.floor(x)) * 4 + 3];
      if (a > 150) {
        out.push({ nx: x / LAYOUT_W, ny: y / LAYOUT_H, kind: 'text' });
      }
    }
  }

  const n = 18;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 - Math.PI / 2;
    const px = ringCx + Math.cos(ang) * ringR;
    const py = ringCy + Math.sin(ang) * ringR;
    if (i === 2) {
      // the warm stop dot sits in the gap of the ring
      out.push({ nx: px / LAYOUT_W, ny: py / LAYOUT_H, kind: 'stop' });
      continue;
    }
    if (i === 3 || i === 4) continue; // the gap
    out.push({ nx: px / LAYOUT_W, ny: py / LAYOUT_H, kind: 'ring' });
  }
  return out;
}

export default function GatherTransition() {
  const reduced = useReducedMotion();
  const isMobile = useIsMobile();
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wipeRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    if (!section || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let dots: Dot[] = [];
    let targets: TargetDot[] = [];
    let raf = 0;
    let visible = true;
    let progress = 0;
    let time = 0;
    let last = 0;
    let disposed = false;

    const setupDots = () => {
      const rnd = seeded(1234567);
      const boxScale = Math.min((w * (isMobile ? 0.9 : 0.74)) / LAYOUT_W, isMobile ? 0.46 : 1);
      const boxW = LAYOUT_W * boxScale;
      const boxH = LAYOUT_H * boxScale;
      const offX = (w - boxW) / 2;
      const offY = h * 0.44 - boxH / 2;
      const sizeScale = Math.max(0.55, boxScale);
      dots = targets.map((t) => {
        const tx = offX + t.nx * boxW;
        const ty = offY + t.ny * boxH;
        const sx = rnd() * (w + 200) - 100;
        const sy = h * (0.52 + rnd() * 0.72);
        const cx = (sx + tx) / 2 + (rnd() - 0.5) * 140;
        const cy = (sy + ty) / 2 - 40 - rnd() * 90;
        const isRing = t.kind === 'ring';
        const isStop = t.kind === 'stop';
        return {
          ...t,
          sx,
          sy,
          cx,
          cy,
          tx,
          ty,
          r: isStop ? 8.5 * sizeScale : isRing ? 4.6 * sizeScale : 2.05 * sizeScale,
          alpha: isStop ? 1 : isRing ? 0.95 : 0.6 + rnd() * 0.35,
          color: isStop ? '#FFB547' : isRing ? '#7CC4F0' : rnd() > 0.72 ? '#7CC4F0' : '#D8EEFB',
          phase: rnd() * Math.PI * 2,
          stagger: 0.42 * t.nx + rnd() * 0.06,
        };
      });
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      w = Math.max(1, Math.round(rect.width));
      h = Math.max(1, Math.round(rect.height));
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      setupDots();
      draw();
    };

    const draw = () => {
      const p = progress;
      const gather = Math.max(0, Math.min(1, (p - 0.06) / 0.6));

      ctx.clearRect(0, 0, w, h);
      for (const d of dots) {
        const local = reduced ? 1 : Math.max(0, Math.min(1, gather * (1 + d.stagger) - d.stagger));
        const e = easeOutCubic(local);
        const u = 1 - e;
        let x = u * u * d.sx + 2 * u * e * d.cx + e * e * d.tx;
        let y = u * u * d.sy + 2 * u * e * d.cy + e * e * d.ty;
        if (reduced) {
          x = d.tx;
          y = d.ty;
        } else {
          // drifting snow before it gathers, a slight shimmer once it has
          x += Math.sin(time * 0.6 + d.phase) * 9 * (1 - e);
          y += Math.sin(time * 0.9 + d.phase * 1.7) * 4 * (1 - e);
        }
        const shimmer = reduced ? 1 : 1 + 0.14 * Math.sin(time * 1.6 + d.phase) * e;
        ctx.globalAlpha = d.alpha * (reduced ? 1 : 0.35 + 0.65 * e);
        ctx.fillStyle = d.color;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0.6, d.r * shimmer), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // frost section wipes up over the night
      const wipe = reduced ? (p > 0.7 ? 1 : 0) : Math.max(0, Math.min(1, (p - 0.82) / 0.16));
      if (wipeRef.current) wipeRef.current.style.transform = `translateY(${(1 - wipe) * 100}%)`;
      if (captionRef.current) {
        const cap = reduced ? 1 : Math.max(0, Math.min(1, (p - 0.52) / 0.14));
        captionRef.current.style.opacity = String(cap * (1 - wipe));
      }
    };

    const tick = (now: number) => {
      raf = 0;
      if (!visible || document.hidden || disposed) return;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
      last = now;
      time += dt;
      draw();
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      if (raf || reduced) return;
      last = 0;
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };

    let st: ScrollTrigger | null = null;

    const boot = async () => {
      try {
        await document.fonts.load('500 146px Geist');
      } catch {
        // fall back to the system font for the dot targets
      }
      if (disposed) return;
      targets = buildTargets();
      resize();

      st = ScrollTrigger.create({
        trigger: section,
        start: 'top top',
        end: 'bottom bottom',
        onUpdate: (self) => {
          progress = self.progress;
          if (reduced) draw();
        },
        onRefresh: (self) => {
          progress = self.progress;
          if (reduced) draw();
        },
      });
      progress = st.progress;
      draw();

      const ro = new ResizeObserver(() => resize());
      ro.observe(canvas);
      const io = new IntersectionObserver(
        (entries) => {
          visible = entries[0]?.isIntersecting ?? true;
          if (visible) start();
          else stop();
        },
        { rootMargin: '60px' },
      );
      io.observe(section);
      const onVis = () => {
        if (document.hidden) stop();
        else if (visible) start();
      };
      document.addEventListener('visibilitychange', onVis);

      cleanupExtras = () => {
        ro.disconnect();
        io.disconnect();
        document.removeEventListener('visibilitychange', onVis);
      };
      start();
    };

    let cleanupExtras: (() => void) | null = null;
    boot();

    return () => {
      disposed = true;
      stop();
      st?.kill();
      cleanupExtras?.();
    };
  }, [reduced, isMobile]);

  return (
    <section
      ref={sectionRef}
      aria-label="The Dhundh mark forms out of snow and fog"
      className="relative bg-night"
      style={{ height: isMobile ? '170vh' : '230vh' }}
    >
      <div className="sticky top-0 h-[100svh] overflow-hidden bg-night">
        <div className="grid-night absolute inset-0" aria-hidden="true" />
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" aria-hidden="true" />

        <div
          ref={captionRef}
          className="pointer-events-none absolute inset-x-0 bottom-12 z-10 flex flex-col items-center gap-3 px-6 text-center"
          style={{ opacity: 0 }}
        >
          <span className="mono-label text-[10px] text-mist/70">Dhundh · routing for foggy mornings</span>
          <span className="text-[0.95rem] text-mist/70">Cold world, warm help.</span>
        </div>

        {/* the frost section wipes up over this one */}
        <div
          ref={wipeRef}
          className="grid-frost absolute inset-0 z-20 bg-frost"
          style={{ transform: 'translateY(100%)' }}
          aria-hidden="true"
        />
      </div>
    </section>
  );
}
