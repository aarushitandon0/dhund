import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CityPreset } from '../../data/api';
import type { LngLat } from '../../data/dhundh';
import { haversine } from '../../lib/geo';

export type FieldKey = 'pickup' | 'drop';

export interface FieldValue {
  name: string;
  coord: LngLat;
}

/** "Pin · 28.6519, 77.1889" (4 decimals) or the preset's name if within 150 m. */
export function labelForCoord(coord: LngLat, presets: CityPreset[]): string {
  let best: CityPreset | null = null;
  let bestD = Infinity;
  for (const p of presets) {
    const d = haversine(coord, [p.lon, p.lat]);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  if (best && bestD <= 150) return best.name;
  return `Pin · ${coord[1].toFixed(4)}, ${coord[0].toFixed(4)}`;
}

interface PlaceFieldProps {
  label: string;
  tone: 'pickup' | 'drop';
  value: FieldValue | null;
  presets: CityPreset[];
  armed: boolean;
  onArm: () => void;
  onSelectPreset: (p: CityPreset) => void;
  onClear: () => void;
  onUseLocation?: () => void;
  geoBusy?: boolean;
  geoMsg?: string | null;
}

export default function PlaceField({
  label,
  tone,
  value,
  presets,
  armed,
  onArm,
  onSelectPreset,
  onClear,
  onUseLocation,
  geoBusy = false,
  geoMsg = null,
}: PlaceFieldProps) {
  const listId = useId();
  const [query, setQuery] = useState(value?.name ?? '');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // Sync the text when the committed value changes (preset pick, swap, map
  // click). Deliberately not keyed on `open`: closing the list by clicking
  // away must let the input's blur handler see what was typed.
  useEffect(() => {
    if (!open) setQuery(value?.name ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDocDown);
    return () => document.removeEventListener('pointerdown', onDocDown);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q && q !== (value?.name ?? '').toLowerCase()
      ? presets.filter((p) => p.name.toLowerCase().includes(q))
      : presets;
    return matches;
  }, [query, presets, value]);

  const commitBlur = () => {
    setOpen(false);
    if (query.trim() === '') {
      onClear();
    } else {
      setQuery(value?.name ?? '');
    }
  };

  return (
    <div className="min-w-0" ref={wrapRef}>
      <div className="flex flex-wrap items-center gap-1.5">
        <span
          aria-hidden="true"
          className={`relative flex h-5 w-5 flex-none items-center justify-center rounded-full border ${
            tone === 'pickup' ? 'border-sky/70' : 'border-ice/50'
          }`}
        >
          <span className={`block h-1.5 w-1.5 rounded-full ${tone === 'pickup' ? 'bg-sky' : 'bg-ice'}`} />
        </span>
        <span className="mono-label text-[12px] text-mist/80">{label}</span>
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          {onUseLocation && (
            <button
              type="button"
              onClick={onUseLocation}
              disabled={geoBusy}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-2.5 text-[13px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                armed
                  ? 'border-sky bg-sky/15 text-frost'
                  : 'border-white/15 text-mist hover:border-sky/60 hover:text-frost'
              } disabled:opacity-60`}
              style={{ minHeight: 44 }}
            >
              <TargetIcon />
              <span>{geoBusy ? 'Locating…' : 'Use my current location'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onArm}
            aria-pressed={armed}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 text-[13px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
              armed
                ? 'border-sky bg-sky/15 text-frost'
                : 'border-white/15 text-mist hover:border-sky/60 hover:text-frost'
            }`}
            style={{ minHeight: 44 }}
          >
            <PinIcon />
            <span>{armed ? 'Click the map…' : 'Set on map'}</span>
          </button>
        </span>
      </div>

      <div className="relative mt-1.5 ml-6.5">
        <input
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-label={`${label} place`}
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder="Type to find a place"
          onFocus={(e) => {
            setOpen(true);
            e.currentTarget.select();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              setQuery(value?.name ?? '');
              e.currentTarget.blur();
            } else if (e.key === 'Enter' && open && filtered.length > 0) {
              e.preventDefault();
              onSelectPreset(filtered[0]);
              setOpen(false);
            }
          }}
          onBlur={commitBlur}
          className="w-full rounded-lg border border-white/12 bg-night/60 px-3 py-2 text-[15px] font-medium text-frost outline-none transition-colors duration-200 placeholder:text-mist/45 focus:border-sky/60"
          style={{ minHeight: 44 }}
        />
        {open && (
          <ul
            id={listId}
            role="listbox"
            aria-label={`${label} presets`}
            className="absolute left-0 right-0 z-40 mt-1 max-h-60 overflow-y-auto rounded-xl border border-white/15 bg-night/95 p-1 shadow-[0_18px_50px_-18px_rgba(0,0,0,0.8)] backdrop-blur-sm"
          >
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-[14px] text-mist/70">No place matches that name.</li>
            ) : (
              filtered.map((p) => (
                <li key={p.name} role="option" aria-selected={value?.name === p.name}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      onSelectPreset(p);
                      setQuery(p.name);
                      setOpen(false);
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-3 text-left text-[15px] text-frost hover:bg-white/8 focus-visible:outline-2 focus-visible:outline-sky"
                    style={{ minHeight: 44 }}
                  >
                    <span>{p.name}</span>
                    <span className="mono-num text-[12px] text-mist/60">
                      {p.lat.toFixed(4)}, {p.lon.toFixed(4)}
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
        <span className="mono-num mt-1 block text-[12px] text-mist/70">
          {value
            ? `${value.coord[1].toFixed(4)}° N, ${value.coord[0].toFixed(4)}° E`
            : 'No place picked yet'}
        </span>
      </div>

      {armed && (
        <p className="mt-1.5 ml-6.5 rounded-lg border border-sky/35 bg-sky/10 px-2.5 py-1.5 text-[13px] text-sky">
          Click the map to set {label.toLowerCase()} · Esc to cancel
        </p>
      )}
      {geoMsg && (
        <p role="status" className="mt-1.5 ml-6.5 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1.5 text-[13px] leading-snug text-mist">
          {geoMsg}
        </p>
      )}
    </div>
  );
}

function PinIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11Z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

function TargetIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="7" />
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
    </svg>
  );
}
