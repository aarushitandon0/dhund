/**
 * Display names for mapped places. OpenStreetMap has many places with no name;
 * "Unnamed" looks broken, so an unnamed place is shown by its type instead
 * ("Fuel station", "Hospital", ...). One helper for every view.
 */

export function placeKindLabel(kind: string | null | undefined): string {
  if (kind === 'hospital') return 'Hospital';
  if (kind === 'fuel') return 'Fuel station';
  if (kind === 'pharmacy') return 'Pharmacy';
  if (kind === 'parking') return 'Parking area';
  const text = (kind ?? '').trim();
  if (!text) return 'Place';
  return text.charAt(0).toUpperCase() + text.slice(1).replace(/_/g, ' ');
}

export function isUnnamedPlace(name: string | null | undefined): boolean {
  if (name === null || name === undefined) return true;
  const t = name.trim().toLowerCase();
  return t === '' || t === 'unnamed' || t === 'unnamed place';
}

/** The name to show for a place: its OSM name, or its type when it has none. */
export function placeLabel(name: string | null | undefined, kind: string | null | undefined): string {
  if (isUnnamedPlace(name)) return placeKindLabel(kind);
  return (name as string).trim();
}
