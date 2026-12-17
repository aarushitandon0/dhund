import type { AppPlan, GapSelection } from '../../data/api';
import { formatLimit } from '../../data/dhundh';

interface Point {
  extra: number;
  gap: number;
  labels: string[];
  limits: number[];
  hasFastest: boolean;
  selected: boolean;
}

function limitRange(limits: number[]): string {
  if (limits.length === 0) return '';
  const sorted = [...limits].sort((a, b) => a - b);
  const lo = sorted[0];
  const hi = sorted[sorted.length - 1];
  return lo === hi ? formatLimit(lo) : `${formatLimit(hi)}–${formatLimit(lo)}`;
}

/**
 * Trade-off curve: extra_minutes (x) against longest_gap_m (y) for the
 * feasible options. Dragging the slider only moves the highlight.
 */
interface RawPoint {
  extra: number;
  gap: number;
  label: string;
  limit: number | null;
  selected: boolean;
}

export default function TradeOffChart({ plan, selection }: { plan: AppPlan; selection: GapSelection }) {
  const raw: RawPoint[] = [
    {
      extra: 0,
      gap: plan.fastest.longestGapM,
      label: 'Fastest',
      limit: null,
      selected: selection === 'fastest',
    },
    ...plan.options
      .filter((o) => o.feasible && o.extraMinutes !== null && o.longestGapM !== null)
      .map((o) => ({
        extra: o.extraMinutes as number,
        gap: o.longestGapM as number,
        label: formatLimit(o.limitM),
        limit: o.limitM,
        selected: selection === o.limitM,
      })),
  ];

  // Several limits often return the same route: draw one dot per distinct point.
  const groups = new Map<string, Point>();
  for (const p of raw) {
    const key = `${p.extra.toFixed(2)}:${p.gap}`;
    let g = groups.get(key);
    if (!g) {
      g = { extra: p.extra, gap: p.gap, labels: [], limits: [], hasFastest: false, selected: false };
      groups.set(key, g);
    }
    g.labels.push(p.label);
    if (p.limit !== null) g.limits.push(p.limit);
    if (p.limit === null) g.hasFastest = true;
    if (p.selected) g.selected = true;
  }
  const points = [...groups.values()];
  const infeasible = plan.options.filter((o) => !o.feasible).map((o) => o.limitM);

  const W = 340;
  const H = 200;
  const L = 58;
  const R = 16;
  const T = 20;
  const B = 38;

  const maxExtra = Math.max(1, ...points.map((p) => p.extra));
  const gaps = points.map((p) => p.gap);
  let minGap = Math.min(...gaps);
  let maxGap = Math.max(...gaps);
  if (maxGap - minGap < 100) {
    maxGap += 50;
    minGap = Math.max(0, minGap - 50);
  }
  const padY = (maxGap - minGap) * 0.14;
  minGap = Math.max(0, minGap - padY);
  maxGap = maxGap + padY;

  const sx = (v: number) => L + (v / maxExtra) * (W - L - R);
  const sy = (v: number) => T + (1 - (v - minGap) / (maxGap - minGap)) * (H - T - B);

  const curve = [...points].sort((a, b) => a.extra - b.extra || b.gap - a.gap);
  const path = curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.extra).toFixed(1)},${sy(p.gap).toFixed(1)}`).join(' ');

  const xTicks = [0, maxExtra / 2, maxExtra];
  const yTicks = [minGap, (minGap + maxGap) / 2, maxGap];

  const pointLabel = (p: Point): string => {
    if (p.hasFastest) {
      return p.limits.length ? `Fastest · ${limitRange(p.limits)}` : 'Fastest';
    }
    return limitRange(p.limits);
  };

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`Trade-off curve: extra minutes against longest gap. Selected: ${
          selection === 'fastest' ? 'Fastest' : formatLimit(selection)
        }`}
      >
        {yTicks.map((v, i) => (
          <g key={`y${i}`}>
            <line x1={L} x2={W - R} y1={sy(v)} y2={sy(v)} stroke="rgba(201,214,227,0.12)" strokeWidth="1" />
            <text x={L - 6} y={sy(v) + 4} textAnchor="end" fontSize="12" fill="rgba(201,214,227,0.7)" className="mono-num">
              {Math.round(v)} m
            </text>
          </g>
        ))}
        {xTicks.map((v, i) => {
          const x = sx(v);
          const anchor = i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle';
          const dx = i === 0 ? 4 : i === xTicks.length - 1 ? -4 : 0;
          return (
            <g key={`x${i}`}>
              <line x1={x} x2={x} y1={T} y2={H - B} stroke="rgba(201,214,227,0.1)" strokeWidth="1" />
              <text
                x={x + dx}
                y={H - B + 16}
                textAnchor={anchor}
                fontSize="12"
                fill="rgba(201,214,227,0.7)"
                className="mono-num"
              >
                +{v.toFixed(maxExtra < 2 ? 1 : 0)} min
              </text>
            </g>
          );
        })}
        <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" fontSize="12" fill="rgba(201,214,227,0.6)">
          extra time
        </text>

        <path d={path} fill="none" stroke="rgba(124,196,240,0.55)" strokeWidth="1.8" />

        {(() => {
          const order = [...points].sort((a, b) => a.extra - b.extra || a.gap - b.gap);
          const rank = new Map(order.map((p, i) => [`${p.extra}-${p.gap}`, i]));
          return order.map((p) => {
            const x = sx(p.extra);
            const y = sy(p.gap);
            const flip = x > W - 110;
            const lx = flip ? x - 10 : x + 10;
            const anchor = flip ? 'end' : 'start';
            const i = rank.get(`${p.extra}-${p.gap}`) ?? 0;
            // stagger labels in three rows so close points stay readable
            const stagger = [-12, 16, -28, 32];
            const ly = p.selected ? y - 12 : y + stagger[i % stagger.length];
            return (
              <g key={`${p.extra}-${p.gap}`}>
              {p.selected && (
                <circle cx={x} cy={y} r="11" fill="rgba(124,196,240,0.2)" stroke="rgba(124,196,240,0.7)" strokeWidth="1.5" />
              )}
              <circle
                cx={x}
                cy={y}
                r={p.selected ? 5.5 : 4}
                fill={p.selected ? '#D8EEFB' : p.hasFastest ? '#C9D6E3' : '#7CC4F0'}
                stroke="#0B1220"
                strokeWidth="1.5"
              />
              <text
                x={lx}
                y={Math.max(12, Math.min(H - B - 4, ly))}
                textAnchor={anchor}
                fontSize="12"
                fill={p.selected ? '#F3F7FB' : 'rgba(201,214,227,0.75)'}
                className="mono-num"
              >
                {pointLabel(p)}
              </text>
            </g>
            );
          });
        })()}
      </svg>
      {infeasible.length > 0 && (
        <p className="mt-1 text-[13px] leading-snug text-mist/70">
          Not reachable here:{' '}
          <span className="mono-num text-mist/85">{infeasible.map((m) => formatLimit(m)).join(', ')}</span>
        </p>
      )}
    </div>
  );
}
