/**
 * OpenStreetMap place search for every covered city (the city list comes from the API).
 *
 * The index is a compressed static file per city (`/data/places/<city>.json.gz`)
 * built by `backend/scripts/build_place_index.py`. It is loaded only when a
 * search box is first used. Ranking is pure and tested in `placeSearch.test.ts`.
 *
 * Data © OpenStreetMap contributors, ODbL.
 */

export interface PlaceEntry {
  name: string;
  type: string;
  locality: string;
  lat: number;
  lon: number;
  rank: number;
  nameEn: string;
  nameHi: string;
  altNames: string[];
  /** Normalised search strings, built once on load. */
  keys: string[];
}

export interface PlaceIndex {
  city: string;
  name: string;
  attribution: string;
  places: PlaceEntry[];
}

type RawRow = [string, string, string, number, number, number, string, string, string];

interface RawIndex {
  city: string;
  name?: string;
  attribution?: string;
  places: RawRow[];
}

/** Lowercase, strip accents and punctuation, collapse whitespace. */
export function normalizePlaceText(s: string): string {
  return s
    .normalize('NFKD')
    // Strip Latin accent marks only; Devanagari nukta and anusvara are marks
    // that carry meaning, so \p{M} stays in the allowed characters below.
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .normalize('NFC');
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** Sørensen–Dice similarity on character bigrams, 0..1. */
export function diceSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let overlap = 0;
  let totalA = 0;
  let totalB = 0;
  for (const v of ga.values()) totalA += v;
  for (const v of gb.values()) totalB += v;
  for (const [g, v] of ga) {
    const w = gb.get(g);
    if (w) overlap += Math.min(v, w);
  }
  return (2 * overlap) / (totalA + totalB);
}

/** Bounded Levenshtein distance; returns max+1 when the distance is larger. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array<number>(b.length + 1);
  const cur = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

function matchTier(query: string, key: string): { tier: number; sim: number } | null {
  if (!query || !key) return null;
  if (key === query) return { tier: 0, sim: 1 };
  if (key.startsWith(query)) return { tier: 1, sim: query.length / key.length };
  const words = key.split(' ');
  for (let i = 0; i < words.length; i++) {
    if (words[i].startsWith(query)) return { tier: 2, sim: query.length / Math.max(1, words[i].length) };
  }
  if (query.length >= 2 && key.includes(query)) return { tier: 3, sim: query.length / key.length };
  if (query.length >= 3) {
    const maxDist = query.length <= 4 ? 1 : query.length <= 7 ? 2 : 3;
    if (editDistance(query, key, maxDist) <= maxDist) return { tier: 4, sim: 1 - maxDist / Math.max(query.length, key.length) };
    const sim = diceSimilarity(query, key);
    const threshold = query.length <= 4 ? 0.55 : 0.42;
    if (sim >= threshold) return { tier: 4, sim };
  }
  return null;
}

function tokenMatch(queryTokens: string[], place: PlaceEntry): boolean {
  const hay = `${place.keys.join(' ')} ${normalizePlaceText(place.locality)} ${normalizePlaceText(place.type)}`;
  return queryTokens.every((t) => hay.includes(t));
}

export interface RankedPlace extends PlaceEntry {
  tier: number;
  similarity: number;
}

/**
 * Rank places for a typed query: exact and prefix matches first, then
 * well-known places and localities ahead of small shops. Tolerant of small
 * spelling mistakes and works in Hindi or English. At most `limit` results.
 */
export function searchPlaces(places: readonly PlaceEntry[], rawQuery: string, limit = 8): RankedPlace[] {
  const query = normalizePlaceText(rawQuery);
  if (!query) return [];
  const tokens = query.split(' ');
  const hits: { place: PlaceEntry; tier: number; sim: number; score: number }[] = [];
  for (const place of places) {
    let best: { tier: number; sim: number } | null = null;
    for (const key of place.keys) {
      const m = matchTier(query, key);
      if (m && (!best || m.tier < best.tier || (m.tier === best.tier && m.sim > best.sim))) best = m;
    }
    let tier = best?.tier ?? 99;
    let sim = best?.sim ?? 0;
    if (!best && tokens.length > 1 && tokenMatch(tokens, place)) {
      tier = 3;
      sim = 0.3;
    }
    if (!best && tier === 99) continue;
    // Lower score sorts first. Exact/prefix matches use importance first;
    // fuzzy matches use similarity first so the closest spelling wins.
    const score =
      tier * 100000 +
      (tier >= 4 ? -sim * 12000 : 0) -
      place.rank * (tier >= 4 ? 40 : 200) -
      sim * 60 +
      Math.min(place.name.length, 60);
    hits.push({ place, tier, sim, score });
  }
  hits.sort((a, b) => a.score - b.score || a.place.name.localeCompare(b.place.name));
  return hits.slice(0, limit).map((h) => ({ ...h.place, tier: h.tier, similarity: h.sim }));
}

export function decodePlaceIndex(raw: RawIndex): PlaceIndex {
  const places: PlaceEntry[] = (raw.places ?? []).map((row) => {
    const [name, type, locality, lat, lon, rank, nameEn = '', nameHi = '', alt = ''] = row;
    const altNames = alt ? alt.split('|').filter(Boolean) : [];
    const keys = Array.from(
      new Set(
        [name, nameEn, nameHi, ...altNames]
          .map(normalizePlaceText)
          .filter((k) => k.length > 0),
      ),
    );
    return { name, type, locality, lat, lon, rank, nameEn, nameHi, altNames, keys };
  });
  return {
    city: raw.city,
    name: raw.name ?? raw.city,
    attribution: raw.attribution ?? '© OpenStreetMap contributors, ODbL',
    places,
  };
}

const indexPromises = new Map<string, Promise<PlaceIndex>>();

async function gunzip(buf: ArrayBuffer): Promise<string> {
  if (typeof DecompressionStream === 'undefined') {
    // Very old browser: assume the server already decoded it.
    return new TextDecoder().decode(buf);
  }
  const ds = new DecompressionStream('gzip');
  const writer = ds.writable.getWriter();
  void writer.write(new Uint8Array(buf));
  void writer.close();
  return new Response(ds.readable).text();
}

/** Load (once) and cache the compressed place index for a city. */
export function loadPlaceIndex(city: string, baseUrl = ''): Promise<PlaceIndex> {
  const key = `${baseUrl}|${city}`;
  const hit = indexPromises.get(key);
  if (hit) return hit;
  const p = (async () => {
    const res = await fetch(`${baseUrl}/data/places/${encodeURIComponent(city)}.json.gz`);
    if (!res.ok) throw new Error(`place index HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const gzip = bytes.length > 1 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    const text = gzip ? await gunzip(buf) : new TextDecoder().decode(buf);
    return decodePlaceIndex(JSON.parse(text) as RawIndex);
  })();
  indexPromises.set(key, p);
  p.catch(() => indexPromises.delete(key));
  return p;
}

export function clearPlaceIndexCache(): void {
  indexPromises.clear();
}
