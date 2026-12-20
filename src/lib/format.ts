/** Small display formatters shared by every view (no data imports, easy to test). */

/** "450 m" / "2.8 km" — gaps are shown rounded to 10 m below 1 km. */
export function formatGap(m: number): string {
  const v = Math.max(0, m);
  if (v >= 1000) return `${(v / 1000).toFixed(1)} km`;
  return `${Math.round(v / 10) * 10} m`;
}

/** "1.5 km" / "800 m" — gap limits from the data. */
export function formatLimit(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(m % 1000 === 0 ? 0 : 1)} km`;
  return `${m} m`;
}

export function formatMinutes(min: number): string {
  return `${Math.max(0, Math.round(min))} min`;
}

/** Minutes after midnight -> "6:14". */
export function formatClock(minutesAfterMidnight: number): string {
  const total = Math.round(minutesAfterMidnight);
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}
