import { useEffect, useState } from 'react';
import type { CityInfo, WireConditions } from '../../data/api';
import { getConditions } from '../../data/api';
import { formatIstIso, staleReadingText } from '../../lib/clock';

export interface AirQuality {
  pm25: number | null;
  usAqi: number | null;
}

/** Conditions refresh every 10 minutes while the app is open. */
export const CONDITIONS_REFRESH_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;

interface Cached<T> {
  at: number;
  promise: Promise<T | null>;
}

// Live per city, kept for 10 minutes (a failed fetch is remembered for the same 10 minutes).
const conditionsCache = new Map<string, Cached<WireConditions>>();
const airCache = new Map<string, Cached<AirQuality>>();

/** GET /conditions for a city, live from the API (at most once per 10 minutes per city). */
export function loadConditions(cityId: string, force = false): Promise<WireConditions | null> {
  const hit = conditionsCache.get(cityId);
  if (!force && hit && Date.now() - hit.at < CONDITIONS_REFRESH_MS) return hit.promise;
  const promise = getConditions(cityId, FETCH_TIMEOUT_MS).catch(() => null);
  conditionsCache.set(cityId, { at: Date.now(), promise });
  return promise;
}

async function fetchAir(city: CityInfo): Promise<AirQuality | null> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    // Open-Meteo air quality (CAMS model estimate) for the city centre, fetched live.
    const url =
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${city.center.lat}` +
      `&longitude=${city.center.lon}&current=pm2_5,us_aqi`;
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (!res.ok) return null;
    const body = (await res.json()) as { current?: { pm2_5?: number | null; us_aqi?: number | null } };
    const cur = body.current;
    if (!cur) return null;
    const pm25 = typeof cur.pm2_5 === 'number' && Number.isFinite(cur.pm2_5) ? cur.pm2_5 : null;
    const usAqi = typeof cur.us_aqi === 'number' && Number.isFinite(cur.us_aqi) ? cur.us_aqi : null;
    if (pm25 === null && usAqi === null) return null;
    return { pm25, usAqi };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export function loadAir(city: CityInfo, force = false): Promise<AirQuality | null> {
  const hit = airCache.get(city.id);
  if (!force && hit && Date.now() - hit.at < CONDITIONS_REFRESH_MS) return hit.promise;
  const promise = fetchAir(city);
  airCache.set(city.id, { at: Date.now(), promise });
  return promise;
}

function visibilityText(c: WireConditions): string | null {
  if (typeof c.visibility_m !== 'number' || !Number.isFinite(c.visibility_m)) return null;
  if (c.at_least) return '10 km or more';
  return `${Math.round(c.visibility_m).toLocaleString('en-US')} m`;
}

/**
 * Airport line, e.g.
 * "Mumbai airport (CSMIA), about 20 km away · 5:00 PM IST · visibility 2,800 m · smoke · 29°C · humidity 62%"
 * Old readings get "reading from 3 hours ago". A failed source says "Not available right now".
 */
export function airportLine(c: WireConditions | null, nowMs: number): string {
  if (!c || !c.station_name || !c.observed_at) return 'Airport reading: Not available right now';
  const clock = formatIstIso(c.observed_at);
  const vis = visibilityText(c);
  if (!clock || !vis) return 'Airport reading: Not available right now';
  const parts: string[] = [c.station_name, `${clock} IST`, `visibility ${vis}`];
  if (c.weather) parts.push(c.weather);
  if (typeof c.temperature_c === 'number' && Number.isFinite(c.temperature_c)) {
    parts.push(`${Math.round(c.temperature_c)}°C`);
  }
  if (typeof c.humidity_pct === 'number' && Number.isFinite(c.humidity_pct)) {
    parts.push(`humidity ${Math.round(c.humidity_pct)}%`);
  }
  const stale = staleReadingText(c.observed_at, nowMs);
  if (stale) parts.push(stale);
  return parts.join(' · ');
}

export function airLine(a: AirQuality | null): string {
  if (!a) return 'Air quality now (model estimate): Not available right now';
  const parts: string[] = [];
  if (a.pm25 !== null) parts.push(`PM2.5 ${Math.round(a.pm25)} µg/m³`);
  if (a.usAqi !== null) parts.push(`US AQI ${Math.round(a.usAqi)}`);
  if (parts.length === 0) return 'Air quality now (model estimate): Not available right now';
  return `Air quality now (model estimate): ${parts.join(' · ')}`;
}

/**
 * Area conditions under the departure time: measured airport weather (NOAA
 * Aviation Weather METAR, via /conditions) and modelled air quality (CAMS via
 * Open-Meteo, fetched live in the browser). Information only; it never touches
 * routes, ranking, tags, defaults or the path list. Refreshes every 10 minutes
 * and when the city changes.
 */
export default function ConditionsBlock({
  city,
  conditionsFeature,
}: {
  city: CityInfo;
  conditionsFeature: boolean;
}) {
  const [cond, setCond] = useState<WireConditions | null | undefined>(undefined);
  const [air, setAir] = useState<AirQuality | null | undefined>(undefined);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    setCond(undefined);
    setAir(undefined);
    const load = () => {
      setNowMs(Date.now());
      if (conditionsFeature) {
        loadConditions(city.id).then((r) => {
          if (alive) setCond(r);
        });
      } else {
        setCond(null);
      }
      loadAir(city).then((r) => {
        if (alive) setAir(r);
      });
    };
    load();
    const t = window.setInterval(load, CONDITIONS_REFRESH_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [city, conditionsFeature]);

  // keep the age label ("reading from 3 hours ago") current between refreshes
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  if (cond === undefined || air === undefined) return null;

  const measured = airportLine(cond, nowMs);
  const airText = airLine(air);

  return (
    <section
      aria-label="Area conditions"
      data-testid="conditions"
      className="rounded-xl border border-white/8 bg-white/[0.02] px-3.5 py-3 text-[12px] leading-relaxed text-mist/75"
    >
      <p className="text-mist/85">{measured}</p>
      <p className="text-mist/85">{airText}</p>
      <p className="mt-1.5">For the whole area, not for a road or a path. Air quality is not fog.</p>
      <p className="mt-0.5 text-mist/60">
        Airport weather: NOAA Aviation Weather (METAR). Air quality: Open-Meteo / CAMS (model estimate, CC BY 4.0).
      </p>
    </section>
  );
}
