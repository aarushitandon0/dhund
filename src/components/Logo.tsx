interface LogoProps {
  size?: number;
  className?: string;
}

/**
 * Dhundh mark: a ring of dots (a route) with a gap, and one warm dot sitting
 * in the gap — a mapped place to stop. Drawn in code, no image assets.
 */
export function LogoMark({ size = 22, className = '' }: LogoProps) {
  const dots: { x: number; y: number; r: number; o: number }[] = [];
  const n = 12;
  for (let i = 0; i < n; i++) {
    if (i === 2 || i === 3) continue; // the gap
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    dots.push({ x: 12 + Math.cos(a) * 8, y: 12 + Math.sin(a) * 8, r: 1.55, o: 1 });
  }
  // warm stop dot sits inside the gap
  const gapA = (2.5 / n) * Math.PI * 2 - Math.PI / 2;
  const stop = { x: 12 + Math.cos(gapA) * 8, y: 12 + Math.sin(gapA) * 8 };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      style={{ display: 'block', flex: 'none' }}
    >
      {dots.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={d.r} fill="currentColor" opacity={d.o} />
      ))}
      <circle cx={stop.x} cy={stop.y} r={2.6} fill="var(--ember)" />
    </svg>
  );
}

export function Logo({ className = '', tone = 'light' }: { className?: string; tone?: 'light' | 'dark' }) {
  return (
    <span
      className={`inline-flex items-center gap-2 ${className}`}
      style={{ color: tone === 'light' ? 'var(--frost)' : 'var(--night)' }}
    >
      <LogoMark size={22} />
      <span className="display text-[1.05rem] font-medium tracking-[-0.03em]">Dhundh</span>
    </span>
  );
}

export default Logo;
