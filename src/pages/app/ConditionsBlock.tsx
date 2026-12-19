import { useEffect, useState } from 'react';
import type { CityInfo, WireConditions } from '../../data/api';
import { getConditions } from '../../data/api';

interface AirQuality {
  pm25: number | null;
  usAqi: number | null;
}

const REPORT_MAX_AGE_MS = 90 * 60 * 1000;
const FETCH_TIMEOUT_MS = 4000;

// Once per city per page session (a failed fetch is remembered too).
const conditionsCache = new Map<string, Promise<WireConditions | null>>();
const airCache = new Map<string, Promise<AirQuality | null>>();

export function loadConditions(cityId: string): Promise<WireConditions | null> {
  let p = conditionsCache.get(cityId);
  if (!p) {
    p = getConditions(cityId, FETCH_TIMEOUT_MS).catch(() => null);
    conditionsCache.set(cityId, p);
  }
  return p;
}

async function fetchAir(city: CityInfo): Promise<AirQuality | null> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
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

function loadAir(city: CityInfo): Promise<AirQuality | null> {
  let p = airCache.get(city.id);
  if (!p) {
    p = fetchAir(city);
    airCache.set(city.id, p);
  }
  return p;
}

/** ISO timestamp -> "5:30 AM" in India Standard Time. */
function istClock(iso: string): string | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const ist = new Date(ms + (5 * 60 + 30) * 60 * 1000);
  const h24 = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function visibilityText(c: WireConditions): string | null {
  if (typeof c.visibility_m !== 'number' || !Number.isFinite(c.visibility_m)) return null;
  if (c.at_least) return '10 km or more';
  return `${Math.round(c.visibility_m)} m`;
}

/**
 * Area conditions under the departure time: measured airport visibility and
 * modelled air quality for the whole area. Information only; it never touches
 * routes, ranking, tags, defaults or the path list. Shows nothing without data.
 */
export default function ConditionsBlock({
  city,
  conditionsFeature,
}: {
  city: CityInfo;
  conditionsFeature: boolean;
}) {
  const [cond, setCond] = useState<WireConditions | null>(null);
  const [air, setAir] = useState<AirQuality | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    if (conditionsFeature) {
      loadConditions(city.id).then((r) => {
        if (!alive) return;
        setCond(r);
        setNowMs(Date.now());
      });
    }
    loadAir(city).then((r) => {
      if (alive) setAir(r);
    });
    return () => {
      alive = false;
    };
  }, [city, conditionsFeature]);

  // hide the measured line once the report is over 90 minutes old
  useEffect(() => {
    if (!cond?.observed_at) return;
    const obs = Date.parse(cond.observed_at);
    if (!Number.isFinite(obs)) return;
    const remaining = obs + REPORT_MAX_AGE_MS - Date.now();
    if (remaining <= 0) return;
    const t = window.setTimeout(() => setNowMs(Date.now()), remaining + 100);
    return () => window.clearTimeout(t);
  }, [cond]);

  let measured: string | null = null;
  if (cond && cond.observed_at && cond.station_name) {
    const obs = Date.parse(cond.observed_at);
    const vis = visibilityText(cond);
    const clock = istClock(cond.observed_at);
    if (Number.isFinite(obs) && nowMs - obs <= REPORT_MAX_AGE_MS && vis && clock) {
      measured = `Measured at ${cond.station_name}, ${clock}: visibility ${vis}${cond.weather ? ` · ${cond.weather}` : ''}`;
    }
  }

  let airLine: string | null = null;
  if (air) {
    const parts: string[] = [];
    if (air.pm25 !== null) parts.push(`PM2.5 ${Math.round(air.pm25)} µg/m³`);
    if (air.usAqi !== null) parts.push(`US AQI ${Math.round(air.usAqi)}`);
    if (parts.length > 0) airLine = `Air quality now (model): ${parts.join(' · ')}`;
  }

  if (!measured && !airLine) return null;

  const credits: string[] = [];
  if (measured) credits.push('Visibility: airport report (METAR) via NOAA.');
  if (airLine) credits.push('Air quality: CAMS via Open-Meteo (CC BY 4.0).');

  return (
    <section
      aria-label="Area conditions"
      className="rounded-xl border border-white/8 bg-white/[0.02] px-3.5 py-3 text-[12px] leading-relaxed text-mist/75"
    >
      {measured && <p className="text-mist/85">{measured}</p>}
      {airLine && <p className="text-mist/85">{airLine}</p>}
      <p className="mt-1.5">For the whole area, not for a road or a path. Air quality is not fog.</p>
      <p className="mt-0.5 text-mist/60">{credits.join(' ')}</p>
    </section>
  );
}
