import type { LngLat } from '../data/dhundh';
import { haversine } from './geo.ts';
import { bearingBetween, buildRideLine, pointAt, shortestAngle, type RideLine } from './ride.ts';

/**
 * Turn-by-turn directions worked out from the route geometry alone.
 *
 * The `/plan` response gives the chosen route's coordinates (simplified to
 * about 5 m) and, when the backend has them, `road_names` runs that become the
 * per-segment `roadNames`. Node ids, road types, per-segment lengths and
 * roundabout tags are not in the response, so those inputs are optional here:
 * when names are absent the steps are made without them, and roundabouts are
 * never guessed.
 */

export type StepKind = 'turn' | 'continue' | 'roundabout' | 'arrive';
export type StepDirection =
  | 'left'
  | 'right'
  | 'bear-left'
  | 'bear-right'
  | 'u-turn'
  | 'straight'
  | 'roundabout'
  | 'arrive';

export interface DirectionStep {
  kind: StepKind;
  direction: StepDirection;
  /** Metres along the route geometry where the manoeuvre starts. */
  atDistanceAlongRoute: number;
  /** Manoeuvre text without the distance, e.g. "Turn left" or "Arrive at Mahanagar". */
  text: string;
  /** Road being joined, when the road name changes and names are known. */
  roadName?: string;
}

/** A roundabout stretch along the route, when the data has OSM junction=roundabout. */
export interface RoundaboutSpan {
  fromM: number;
  toM: number;
  /** Road taken on leaving the roundabout, if known. */
  exit?: string | null;
}

export interface DirectionsInput {
  coords: LngLat[];
  /** Drop name for the last step, e.g. "Kalamboli Bus Depot". */
  dropName?: string | null;
  /**
   * Road name for the segment starting at each coordinate (the last entry is
   * ignored), if names are known. Absent in the current `/plan` response.
   */
  roadNames?: (string | null)[] | null;
  /** Roundabout stretches, if the data has them. Absent in the current `/plan` response. */
  roundabouts?: RoundaboutSpan[] | null;
}

/** Segments shorter than this are merged away before turns are measured. */
export const MIN_SEGMENT_M = 15;
/** Turn angles are measured over this many metres of road before and after a point. */
export const TURN_WINDOW_M = 25;
/**
 * Angle change thresholds (degrees). The brief said 25° for a bear; after
 * checking the real Panvel and Lucknow routes, 30° was used so gentle bends in
 * a road do not each become an instruction (25° gave 24 steps on the Lucknow
 * demo route, 30° gives 18).
 */
export const BEAR_MIN_DEG = 30;
export const TURN_MIN_DEG = 60;
export const UTURN_MIN_DEG = 150;
/** A road-name change only makes a "Continue onto" step when the angle is over this. */
export const NAME_CHANGE_MIN_DEG = 15;
/**
 * Instructions closer together than this along the route are merged into the
 * larger angle. The brief said 30 m; 40 m was used so a single offset junction
 * (a 32 m jog on the Panvel route) does not show "Turn left" then "Turn right".
 */
export const MERGE_TURNS_WITHIN_M = 40;

interface Candidate {
  at: number;
  angle: number;
  kind: StepKind;
  direction: StepDirection;
  text: string;
  roadName?: string;
}

function turnDirection(turnDeg: number): StepDirection {
  const angle = Math.abs(turnDeg);
  if (angle > UTURN_MIN_DEG) return 'u-turn';
  const side = turnDeg < 0 ? 'left' : 'right';
  return angle >= TURN_MIN_DEG ? side : (`bear-${side}` as StepDirection);
}

function turnText(direction: StepDirection): string {
  if (direction === 'u-turn') return 'Make a U-turn';
  if (direction === 'left') return 'Turn left';
  if (direction === 'right') return 'Turn right';
  if (direction === 'bear-left') return 'Bear left';
  if (direction === 'bear-right') return 'Bear right';
  return '';
}

/** Index of the last coordinate kept after merging segments shorter than MIN_SEGMENT_M. */
function mergeShortSegments(coords: LngLat[]): number[] {
  const kept: number[] = [0];
  for (let i = 1; i < coords.length; i++) {
    const last = kept[kept.length - 1];
    if (i === coords.length - 1 || haversine(coords[last], coords[i]) >= MIN_SEGMENT_M) kept.push(i);
  }
  return kept;
}

function insideRoundabout(roundabouts: RoundaboutSpan[], at: number): boolean {
  return roundabouts.some((r) => at >= r.fromM - 1 && at <= r.toM + 1);
}

/**
 * Build the ordered list of direction steps for a route. The last step is
 * always `Arrive at <drop name>`; a straight road has no other steps.
 */
export function buildDirections(input: DirectionsInput): DirectionStep[] {
  const coords = (input.coords ?? []).filter(
    (c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]),
  );
  if (coords.length < 2) return [];
  const line = buildRideLine(coords);
  if (!(line.total > 0)) return [];

  const kept = mergeShortSegments(coords);
  const mergedCoords = kept.map((i) => coords[i]);
  const mergedLine: RideLine = buildRideLine(mergedCoords);
  const roundabouts = (input.roundabouts ?? []).filter(
    (r) => Number.isFinite(r.fromM) && Number.isFinite(r.toM) && r.toM >= r.fromM,
  );
  const roadNames = input.roadNames ?? null;

  const candidates: Candidate[] = [];
  for (let k = 1; k < mergedCoords.length - 1; k++) {
    const at = line.cum[kept[k]];
    if (roundabouts.length > 0 && insideRoundabout(roundabouts, at)) continue;
    const d = mergedLine.cum[k];
    const before = pointAt(mergedLine, Math.max(0, d - TURN_WINDOW_M));
    const after = pointAt(mergedLine, Math.min(mergedLine.total, d + TURN_WINDOW_M));
    const turn = shortestAngle(bearingBetween(before, mergedCoords[k]), bearingBetween(mergedCoords[k], after));
    const angle = Math.abs(turn);

    const origIndex = kept[k];
    const nameBefore = roadNames ? (roadNames[origIndex - 1] ?? null) : null;
    const nameAfter = roadNames ? (roadNames[origIndex] ?? null) : null;
    const nameChanged = Boolean(nameAfter && nameAfter !== nameBefore);

    if (angle >= BEAR_MIN_DEG) {
      const direction = turnDirection(turn);
      const c: Candidate = { at, angle, kind: 'turn', direction, text: turnText(direction) };
      if (nameChanged && nameAfter) c.roadName = nameAfter;
      candidates.push(c);
    } else if (nameChanged && nameAfter && angle > NAME_CHANGE_MIN_DEG) {
      candidates.push({
        at,
        angle,
        kind: 'continue',
        direction: 'straight',
        text: `Continue onto ${nameAfter}`,
        roadName: nameAfter,
      });
    }
  }

  // One instruction per roundabout stretch, replacing the turns inside it.
  for (const r of roundabouts) {
    const c: Candidate = {
      at: r.fromM,
      angle: UTURN_MIN_DEG + 1,
      kind: 'roundabout',
      direction: 'roundabout',
      text: 'At the roundabout, take the exit',
    };
    if (r.exit) c.roadName = r.exit;
    candidates.push(c);
  }

  // Merge instructions closer than MERGE_TURNS_WITHIN_M into the larger angle.
  candidates.sort((a, b) => a.at - b.at);
  const merged: Candidate[] = [];
  for (const c of candidates) {
    const last = merged[merged.length - 1];
    if (last && c.at - last.at < MERGE_TURNS_WITHIN_M) {
      if (c.angle > last.angle) merged[merged.length - 1] = c;
    } else {
      merged.push(c);
    }
  }

  const steps: DirectionStep[] = merged.map((c) => {
    const step: DirectionStep = {
      kind: c.kind,
      direction: c.direction,
      atDistanceAlongRoute: round1(c.at),
      text: c.text,
    };
    if (c.roadName) step.roadName = c.roadName;
    return step;
  });

  const drop = (input.dropName ?? '').trim() || 'your destination';
  steps.push({
    kind: 'arrive',
    direction: 'arrive',
    atDistanceAlongRoute: round1(line.total),
    text: `Arrive at ${drop}`,
  });
  return steps;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Move to the next step once the rider passes the turn point by this many metres. */
export const STEP_ADVANCE_M = 15;
/** Under this distance the card says "now". */
export const NOW_M = 20;
/** Show "then <direction>" when the next step is within this many metres of the current one. */
export const THEN_WITHIN_M = 150;
/** Speak the instruction when the rider gets this close, and again at NOW_M. */
export const VOICE_NEAR_M = 200;

/** Index of the current step for a rider at `alongM` metres along the route. */
export function currentStepIndex(steps: readonly DirectionStep[], alongM: number): number {
  let idx = 0;
  while (idx < steps.length - 1 && alongM >= steps[idx].atDistanceAlongRoute + STEP_ADVANCE_M) idx += 1;
  return idx;
}

/**
 * Distance to show on the card: under 100 m in steps of 10 m, under 1 km in
 * steps of 50 m, otherwise "1.2 km".
 */
export function formatDirectionDistance(m: number): string {
  const d = Math.max(0, m);
  if (d < 100) return `${Math.max(10, Math.round(d / 10) * 10)} m`;
  if (d < 1000) {
    const rounded = Math.round(d / 50) * 50;
    if (rounded >= 1000) return '1.0 km';
    return `${Math.max(100, rounded)} m`;
  }
  return `${(d / 1000).toFixed(1)} km`;
}

/** Main line of the directions card, e.g. "Turn left in 250 m", "Turn left now". */
export function directionMainText(step: DirectionStep, remainingM: number, arrived = false): string {
  if (step.kind === 'arrive') {
    if (arrived || remainingM < NOW_M) return step.text;
    return `${step.text} in ${formatDirectionDistance(remainingM)}`;
  }
  if (remainingM < NOW_M) return `${step.text} now`;
  return `${step.text} in ${formatDirectionDistance(remainingM)}`;
}

function shortDirection(d: StepDirection): string {
  if (d === 'left' || d === 'right') return d;
  if (d === 'bear-left') return 'left';
  if (d === 'bear-right') return 'right';
  if (d === 'u-turn') return 'U-turn';
  if (d === 'roundabout') return 'roundabout';
  if (d === 'arrive') return 'arrive';
  return 'straight';
}

/**
 * Smaller line under the main instruction: "onto <name>" when the step joins a
 * named road, then "then <direction>" when the next step is within 150 m.
 */
export function directionSubText(
  step: DirectionStep,
  next: DirectionStep | null | undefined,
  currentAt?: number,
): string | null {
  const parts: string[] = [];
  if (step.roadName && step.kind !== 'continue') parts.push(`onto ${step.roadName}`);
  if (next) {
    const from = currentAt ?? step.atDistanceAlongRoute;
    if (next.atDistanceAlongRoute - from <= THEN_WITHIN_M) parts.push(`then ${shortDirection(next.direction)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Distance shown in the full step list, from the start of the route. */
export function formatStepListDistance(m: number): string {
  const d = Math.max(0, m);
  if (d < 1000) return `${Math.round(d / 10) * 10} m`;
  return `${(d / 1000).toFixed(1)} km`;
}

export type VoiceLang = 'en' | 'hi';

function spokenDistanceEn(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} metres`;
  return `${(m / 1000).toFixed(1)} kilometres`;
}

function spokenDistanceHi(m: number): string {
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} मीटर में`;
  return `${(m / 1000).toFixed(1)} किलोमीटर में`;
}

function speechTextHi(step: DirectionStep): string {
  switch (step.direction) {
    case 'left':
      return 'बाएँ मुड़ें';
    case 'right':
      return 'दाएँ मुड़ें';
    case 'bear-left':
      return 'थोड़ा बाएँ मुड़ें';
    case 'bear-right':
      return 'थोड़ा दाएँ मुड़ें';
    case 'u-turn':
      return 'यू-टर्न लें';
    case 'roundabout':
      return 'गोल चक्कर से बाहर निकलें';
    case 'arrive': {
      const name = step.text.replace(/^Arrive at\s+/, '');
      return name && name !== step.text ? `पहुँचें, ${name}` : 'पहुँचें';
    }
    default: {
      const name = step.text.replace(/^Continue onto\s+/, '');
      return name && name !== step.text ? `आगे बढ़ें, ${name}` : 'सीधे चलें';
    }
  }
}

/** What the voice says for a step at `remainingM` metres before it. */
export function directionSpeechText(step: DirectionStep, remainingM: number, lang: VoiceLang): string {
  const named = Boolean(step.roadName) && step.kind !== 'continue' && step.kind !== 'arrive';
  if (lang === 'hi') {
    const when = remainingM < NOW_M ? 'अभी' : spokenDistanceHi(remainingM);
    const on = named ? `${step.roadName} पर ` : '';
    return `${when} ${on}${speechTextHi(step)}`;
  }
  const base = named ? `${step.text} onto ${step.roadName}` : step.text;
  if (remainingM < NOW_M) return `${base} now`;
  return `${base} in ${spokenDistanceEn(remainingM)}`;
}
