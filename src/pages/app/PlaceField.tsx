import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CityPreset } from '../../data/api';
import type { LngLat } from '../../data/dhundh';
import { haversine } from '../../lib/geo';
import { loadPlaceIndex, searchPlaces, type PlaceEntry, type PlaceIndex } from '../../lib/placeSearch';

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

interface Suggestion {
  name: string;
  type: string;
  locality: string;
  lat: number;
  lon: number;
  key: string;
}

interface PlaceFieldProps {
  label: string;
  tone: 'pickup' | 'drop';
  value: FieldValue | null;
  presets: CityPreset[];
  cityId: string;
  cityName?: string;
  armed: boolean;
  onArm: () => void;
  onSelectPreset: (p: CityPreset) => void;
  onClear: () => void;
  onUseLocation?: () => void;
  geoBusy?: boolean;
  geoMsg?: string | null;
  /** Shown as a Try again button next to geoMsg (timeout or unavailable). */
  onGeoRetry?: (() => void) | null;
}

function placeToSuggestion(p: PlaceEntry): Suggestion {
  return {
    name: p.name,
    type: p.type,
    locality: p.locality,
    lat: p.lat,
    lon: p.lon,
    key: `osm-${p.name}-${p.lat}-${p.lon}`,
  };
}

export default function PlaceField({
  label,
  tone,
  value,
  presets,
  cityId,
  cityName = '',
  armed,
  onArm,
  onSelectPreset,
  onClear,
  onUseLocation,
  geoBusy = false,
  geoMsg = null,
  onGeoRetry = null,
}: PlaceFieldProps) {
  const listId = useId();
  const [query, setQuery] = useState(value?.name ?? '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [index, setIndex] = useState<PlaceIndex | null>(null);
  const [indexLoading, setIndexLoading] = useState(false);
  const [indexError, setIndexError] = useState(false);
  const [confirmLoc, setConfirmLoc] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const loadedCityRef = useRef('');

  // Load the compressed OpenStreetMap index the first time this box is used.
  const ensureIndex = useCallback(() => {
    if (!cityId || loadedCityRef.current === cityId) return;
    loadedCityRef.current = cityId;
    setIndex(null);
    setIndexError(false);
    setIndexLoading(true);
    loadPlaceIndex(cityId)
      .then((idx) => {
        if (loadedCityRef.current === cityId) setIndex(idx);
      })
      .catch(() => {
        if (loadedCityRef.current === cityId) {
          setIndexError(true);
          loadedCityRef.current = '';
        }
      })
      .finally(() => {
        if (loadedCityRef.current === cityId) setIndexLoading(false);
      });
  }, [cityId]);

  // City change: drop the old city's index and reload when next used.
  useEffect(() => {
    loadedCityRef.current = '';
    setIndex(null);
    setIndexError(false);
    setIndexLoading(false);
  }, [cityId]);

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

  const presetSuggestions = useMemo<Suggestion[]>(
    () =>
      presets.map((p) => ({
        name: p.name,
        type: 'popular place',
        locality: cityName,
        lat: p.lat,
        lon: p.lon,
        key: `preset-${p.name}`,
      })),
    [presets, cityName],
  );

  const results = useMemo<Suggestion[]>(() => {
    const q = query.trim();
    if (!q) return presetSuggestions;
    const lower = q.toLowerCase();
    const fromIndex: Suggestion[] = index ? searchPlaces(index.places, q, 8).map(placeToSuggestion) : [];
    // Keep the hand-checked presets as suggestions when they match, ahead of
    // same-name small shops.
    const extras: Suggestion[] = [];
    for (const p of presets) {
      if (p.name.toLowerCase().includes(lower) && !fromIndex.some((r) => r.name === p.name && Math.abs(r.lat - p.lat) < 0.001)) {
        extras.push({
          name: p.name,
          type: 'popular place',
          locality: cityName,
          lat: p.lat,
          lon: p.lon,
          key: `preset-${p.name}`,
        });
      }
    }
    return [...extras, ...fromIndex].slice(0, 8);
  }, [query, index, presets, presetSuggestions, cityName]);

  useEffect(() => {
    setActive(-1);
  }, [query, open]);

  const choose = (s: Suggestion) => {
    onSelectPreset({ name: s.name, lat: s.lat, lon: s.lon });
    setQuery(s.name);
    setOpen(false);
    setActive(-1);
  };

  const commitBlur = () => {
    setOpen(false);
    if (query.trim() === '') {
      onClear();
    } else {
      setQuery(value?.name ?? '');
    }
  };

  const q = query.trim();
  const showNoMatch = q.length > 0 && !indexLoading && results.length === 0;
  const optionId = (i: number) => `${listId}-opt-${i}`;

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
              onClick={() => {
                if (!confirmLoc) setConfirmLoc(true);
                else {
                  setConfirmLoc(false);
                  onUseLocation();
                }
              }}
              disabled={geoBusy}
              aria-expanded={confirmLoc}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-2.5 text-[13px] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                armed
                  ? 'border-sky bg-sky/15 text-frost'
                  : 'border-white/15 text-mist hover:border-sky/60 hover:text-frost'
              } disabled:opacity-60`}
              style={{ minHeight: 44 }}
            >
              <TargetIcon />
              <span>{geoBusy ? 'Locating…' : confirmLoc ? 'Allow location' : 'Use my current location'}</span>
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
          aria-autocomplete="list"
          aria-activedescendant={open && active >= 0 && active < results.length ? optionId(active) : undefined}
          aria-label={`${label} place`}
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder="Search any place in the city"
          onFocus={(e) => {
            setOpen(true);
            ensureIndex();
            e.currentTarget.select();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            ensureIndex();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              setQuery(value?.name ?? '');
              setActive(-1);
              e.currentTarget.blur();
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              ensureIndex();
              if (results.length > 0) setActive((i) => (i + 1) % results.length);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (results.length > 0) setActive((i) => (i <= 0 ? results.length - 1 : i - 1));
            } else if (e.key === 'Enter' && open) {
              if (results.length > 0) {
                e.preventDefault();
                choose(results[active >= 0 && active < results.length ? active : 0]);
              }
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
            aria-label={`${label} suggestions`}
            className="absolute left-0 right-0 z-40 mt-1 max-h-72 overflow-y-auto rounded-xl border border-white/15 bg-night/95 p-1 shadow-[0_18px_50px_-18px_rgba(0,0,0,0.8)] backdrop-blur-sm"
          >
            {q.length === 0 && (
              <li className="px-3 pb-1 pt-1.5 mono-label text-[10px] text-mist/55" role="presentation">
                Popular places
              </li>
            )}
            {q.length > 0 && indexLoading && results.length === 0 ? (
              <li className="px-3 py-2 text-[14px] text-mist/70" role="status">
                Searching OpenStreetMap…
              </li>
            ) : showNoMatch ? (
              <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[14px] leading-snug text-mist/80">
                <span>
                  {indexError
                    ? 'Search is unavailable right now. Set it on the map instead.'
                    : 'Not found in OpenStreetMap. Set it on the map instead.'}
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setOpen(false);
                    setQuery(value?.name ?? '');
                    onArm();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky/60 px-2.5 py-1 text-[13px] text-sky hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
                  style={{ minHeight: 44 }}
                >
                  <PinIcon />
                  Set on map
                </button>
              </li>
            ) : (
              results.map((r, i) => {
                const selected = active === i || (value?.name === r.name && value?.coord[1] === r.lat && value?.coord[0] === r.lon);
                return (
                  <li
                    key={r.key}
                    id={optionId(i)}
                    role="option"
                    aria-selected={selected}
                    onMouseEnter={() => setActive(i)}
                  >
                    <button
                      type="button"
                      tabIndex={-1}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => choose(r)}
                      className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-[15px] text-frost focus-visible:outline-2 focus-visible:outline-sky ${
                        active === i ? 'bg-white/8' : 'hover:bg-white/8'
                      }`}
                      style={{ minHeight: 44 }}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{r.name}</span>
                        <span className="mono-num block truncate text-[12px] text-mist/65">
                          {r.type}
                          {r.locality ? ` · ${r.locality}` : ''}
                        </span>
                      </span>
                      <span className="mono-num flex-none text-[11px] text-mist/45">
                        {r.lat.toFixed(3)}, {r.lon.toFixed(3)}
                      </span>
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        )}
        <span className="mono-num mt-1 block text-[12px] text-mist/70">
          {value
            ? `${value.coord[1].toFixed(4)}° N, ${value.coord[0].toFixed(4)}° E`
            : 'No place picked yet'}
        </span>
      </div>

      {confirmLoc && !geoBusy && (
        <p role="status" className="mt-1.5 ml-6.5 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1.5 text-[12px] leading-snug text-mist">
          Dhundh asks your browser for your location once, to set this point. It stays in this browser.{' '}
          <button
            type="button"
            onClick={() => setConfirmLoc(false)}
            className="underline decoration-mist/50 underline-offset-2 hover:text-frost"
          >
            Cancel
          </button>
        </p>
      )}
      {armed && (
        <p className="mt-1.5 ml-6.5 rounded-lg border border-sky/35 bg-sky/10 px-2.5 py-1.5 text-[13px] text-sky">
          Click the map to set {label.toLowerCase()} · Esc to cancel
        </p>
      )}
      {geoMsg && (
        <div role="status" className="mt-1.5 ml-6.5 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-1.5 text-[13px] leading-snug text-mist">
          <p>{geoMsg}</p>
          {onGeoRetry && (
            <button
              type="button"
              onClick={onGeoRetry}
              className="mt-1.5 rounded-lg border border-sky/60 px-3 text-[13px] font-medium text-sky hover:bg-sky/10 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
              style={{ minHeight: 44 }}
            >
              Try again
            </button>
          )}
        </div>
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
