import type { KeyboardEvent } from 'react';
import type { ComparisonPath } from '../../data/api';
import { formatGap, formatLimit, formatMinutes } from '../../data/dhundh';

interface TradeOffChartProps {
  paths: ComparisonPath[];
  selectedKey: string | null;
  onSelect: (p: ComparisonPath) => void;
  infeasible: number[];
}

function placeCountText(p: ComparisonPath): string {
  if (p.places === null) return `~${p.placeCount} mapped places to stop`;
  return `${p.placeCount} mapped places to stop`;
}

function pointAriaLabel(p: ComparisonPath): string {
  return `Path ${p.letter}: ${formatMinutes(p.minutes)}, longest gap ${formatGap(p.longestGapM)}, ${placeCountText(p)}`;
}

/**
 * Small trade-off chart: minutes (x) against longest gap (y), one lettered
 * point per compared path. Points work by click, Tab, Enter and Space.
 */
export default function TradeOffChart({ paths, selectedKey, onSelect, infeasible }: TradeOffChartProps) {
  if (paths.length === 0) return null;

  const W = 340;
  const H = 200;
  const L = 58;
  const R = 16;
  const T = 20;
  const B = 38;

  const maxMinutes = Math.max(1, ...paths.map((p) => p.minutes));
  const gaps = paths.map((p) => p.longestGapM);
  let minGap = Math.min(...gaps);
  let maxGap = Math.max(...gaps);
  if (maxGap - minGap < 100) {
    maxGap += 50;
    minGap = Math.max(0, minGap - 50);
  }
  const padY = (maxGap - minGap) * 0.14;
  minGap = Math.max(0, minGap - padY);
  maxGap = maxGap + padY;

  const sx = (v: number) => L + (v / maxMinutes) * (W - L - R);
  const sy = (v: number) => T + (1 - (v - minGap) / (maxGap - minGap)) * (H - T - B);

  const curve = [...paths].sort((a, b) => a.minutes - b.minutes || b.longestGapM - a.longestGapM);
  const linePath = curve
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.minutes).toFixed(1)},${sy(p.longestGapM).toFixed(1)}`)
    .join(' ');

  const xTicks = [0, maxMinutes / 2, maxMinutes];
  const yTicks = [minGap, (minGap + maxGap) / 2, maxGap];
  const selected = paths.find((p) => p.key === selectedKey) ?? null;

  const activate = (p: ComparisonPath) => onSelect(p);
  const onKey = (e: KeyboardEvent<SVGGElement>, p: ComparisonPath) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      activate(p);
    }
  };

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`Trade-off chart: minutes against longest gap. Selected: ${
          selected ? `Path ${selected.letter}` : 'none'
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
                {v.toFixed(maxMinutes < 4 ? 1 : 0)} min
              </text>
            </g>
          );
        })}
        <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" fontSize="12" fill="rgba(201,214,227,0.6)">
          minutes
        </text>

        <path d={linePath} fill="none" stroke="rgba(124,196,240,0.4)" strokeWidth="1.6" />

        {paths.map((p, i) => {
          const x = sx(p.minutes);
          const y = sy(p.longestGapM);
          const isSel = p.key === selectedKey;
          const flip = x > W - 70;
          const lx = flip ? x - 10 : x + 10;
          const anchor = flip ? 'end' : 'start';
          const stagger = [-12, 16, -26, 30];
          const ly = isSel ? y - 12 : y + stagger[i % stagger.length];
          return (
            <g
              key={p.key}
              className="chart-point"
              role="button"
              tabIndex={0}
              aria-pressed={isSel}
              aria-label={pointAriaLabel(p)}
              onClick={() => activate(p)}
              onKeyDown={(e) => onKey(e, p)}
            >
              <title>{pointAriaLabel(p)}</title>
              <circle className="chart-focus-ring" cx={x} cy={y} r="15" fill="none" stroke="#7CC4F0" strokeWidth="1.5" />
              {isSel && (
                <circle cx={x} cy={y} r="11" fill="rgba(124,196,240,0.2)" stroke="rgba(124,196,240,0.7)" strokeWidth="1.5" />
              )}
              <circle
                cx={x}
                cy={y}
                r={isSel ? 6 : 4.6}
                fill={isSel ? '#D8EEFB' : p.isFastest ? '#C9D6E3' : '#7CC4F0'}
                stroke="#0B1220"
                strokeWidth="1.5"
              />
              <text
                x={lx}
                y={Math.max(12, Math.min(H - B - 4, ly))}
                textAnchor={anchor}
                fontSize="12"
                fill={isSel ? '#F3F7FB' : 'rgba(201,214,227,0.8)'}
                className="mono-num"
              >
                {p.letter}
              </text>
            </g>
          );
        })}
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
