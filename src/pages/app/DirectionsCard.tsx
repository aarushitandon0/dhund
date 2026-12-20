import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { RideSnapshot, RideStore } from '../../lib/rideStore';
import {
  currentStepIndex,
  directionMainText,
  directionSpeechText,
  directionSubText,
  formatStepListDistance,
  NOW_M,
  VOICE_NEAR_M,
  type DirectionStep,
  type StepDirection,
  type VoiceLang,
} from '../../lib/directions';
import { speakInstruction, stopSpeaking, voiceSupported } from '../../lib/voice';

const STROKE = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 4,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

function DirectionIcon({ direction, className }: { direction: StepDirection; className?: string }) {
  let shape: ReactNode;
  switch (direction) {
    case 'left':
      shape = (
        <>
          <path d="M29 44 V27 Q29 16 18 16 H7" {...STROKE} />
          <path d="M15 8 L7 16 L15 24" {...STROKE} />
        </>
      );
      break;
    case 'right':
      shape = (
        <>
          <path d="M19 44 V27 Q19 16 30 16 H41" {...STROKE} />
          <path d="M33 8 L41 16 L33 24" {...STROKE} />
        </>
      );
      break;
    case 'bear-left':
      shape = (
        <>
          <path d="M31 44 V32 Q31 23 24 17 L12 10" {...STROKE} />
          <path d="M23 14 L12 12 L14 23" {...STROKE} />
        </>
      );
      break;
    case 'bear-right':
      shape = (
        <>
          <path d="M17 44 V32 Q17 23 24 17 L36 10" {...STROKE} />
          <path d="M25 14 L36 12 L34 23" {...STROKE} />
        </>
      );
      break;
    case 'u-turn':
      shape = (
        <>
          <path d="M16 44 V21 Q16 10 24 10 Q32 10 32 21 V36" {...STROKE} />
          <path d="M24 28 L32 36 L40 28" {...STROKE} />
        </>
      );
      break;
    case 'roundabout':
      shape = (
        <>
          <path d="M24 10 A14 14 0 1 1 10 24" {...STROKE} />
          <path d="M4 17 L10 24 L17 18" {...STROKE} />
        </>
      );
      break;
    case 'arrive':
      shape = (
        <>
          <path d="M24 5 C16 5 10 11 10 20 C10 31 24 43 24 43 C24 43 38 31 38 20 C38 11 32 5 24 5 Z" {...STROKE} />
          <circle cx="24" cy="20" r="5" {...STROKE} />
        </>
      );
      break;
    default:
      shape = (
        <>
          <path d="M24 44 V11" {...STROKE} />
          <path d="M15 20 L24 11 L33 20" {...STROKE} />
        </>
      );
  }
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={className}>
      {shape}
    </svg>
  );
}

function stepListLabel(step: DirectionStep): string {
  if (step.roadName && step.kind !== 'continue') return `${step.text} onto ${step.roadName}`;
  return step.text;
}

interface DirectionsCardProps {
  store: RideStore;
  steps: DirectionStep[];
  /** Off the planned route: hide directions until the rider is back on it. */
  hidden?: boolean;
}

/**
 * Top-of-ride directions card: big arrow, the next instruction with a
 * countdown from the rider's position along the route, a Steps list and an
 * opt-in Voice toggle. Numbers are written straight to the DOM from the ride
 * store; React re-renders only when the current step changes or a control is
 * tapped. Sound is off by default.
 */
export default function DirectionsCard({ store, steps, hidden = false }: DirectionsCardProps) {
  const [idx, setIdx] = useState(0);
  const [open, setOpen] = useState(false);
  const [voiceOn, setVoiceOn] = useState(false);
  const [lang, setLang] = useState<VoiceLang>('en');
  const [notice, setNotice] = useState<string | null>(null);
  const [voiceAvailable] = useState(() => voiceSupported());

  const rootRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLDivElement | null>(null);
  const lastIdxRef = useRef(-1);
  const spokenRef = useRef<Set<string>>(new Set());
  const voiceOnRef = useRef(voiceOn);
  const langRef = useRef(lang);
  const hiddenRef = useRef(hidden);
  const applyRef = useRef<(s: RideSnapshot) => void>(() => {});
  voiceOnRef.current = voiceOn;
  langRef.current = lang;
  hiddenRef.current = hidden;

  const speak = (text: string, l: VoiceLang) => {
    void speakInstruction(text, l).then((res) => {
      if (res === 'no-voice') setNotice(l === 'hi' ? 'No Hindi voice on this device' : 'No English voice on this device');
      else if (res === 'ok') setNotice(null);
    });
  };

  useEffect(() => {
    spokenRef.current = new Set();
    lastIdxRef.current = -1;
    const apply = (s: RideSnapshot) => {
      if (steps.length === 0) return;
      const i = currentStepIndex(steps, s.alongM);
      if (i !== lastIdxRef.current) {
        lastIdxRef.current = i;
        setIdx(i);
      }
      const step = steps[Math.min(i, steps.length - 1)];
      const remaining = Math.max(0, step.atDistanceAlongRoute - s.alongM);
      const text = directionMainText(step, remaining, s.arrived);
      if (rootRef.current) {
        rootRef.current.setAttribute('data-step-index', String(i));
        rootRef.current.setAttribute('data-step-text', step.text);
        rootRef.current.setAttribute('data-direction', step.direction);
        rootRef.current.setAttribute('data-remaining-m', String(Math.round(remaining)));
        rootRef.current.setAttribute('data-main-text', text);
      }
      if (mainRef.current) mainRef.current.textContent = text;

      if (!voiceOnRef.current || hiddenRef.current) return;
      const spoken = spokenRef.current;
      const nearKey = `${i}:near`;
      const nowKey = `${i}:now`;
      const l = langRef.current;
      if (s.arrived) {
        if (step.kind === 'arrive' && !spoken.has(nowKey)) {
          spoken.add(nowKey);
          spoken.add(nearKey);
          speak(directionSpeechText(step, 0, l), l);
        }
      } else if (remaining <= NOW_M) {
        if (!spoken.has(nowKey)) {
          spoken.add(nowKey);
          spoken.add(nearKey);
          speak(directionSpeechText(step, remaining, l), l);
        }
      } else if (remaining <= VOICE_NEAR_M && !spoken.has(nearKey)) {
        spoken.add(nearKey);
        speak(directionSpeechText(step, remaining, l), l);
      }
    };
    applyRef.current = apply;
    apply(store.current);
    return store.subscribe(apply);
  }, [store, steps]);

  // A new step (or first render) needs the text written once more after the re-render.
  useEffect(() => {
    applyRef.current(store.current);
  }, [idx, steps]);

  // Voice off, hidden, or unmount: stop anything being said.
  useEffect(() => {
    if (!voiceOn || hidden) stopSpeaking();
  }, [voiceOn, hidden]);
  useEffect(() => () => stopSpeaking(), []);

  if (steps.length === 0) return null;
  const current = steps[Math.min(idx, steps.length - 1)];
  const sub = directionSubText(current, steps[idx + 1]);

  return (
    <div ref={rootRef} data-testid="directions" data-step-count={steps.length} data-step-index="0" hidden={hidden}>
      <div className="flex items-start gap-2.5">
        <DirectionIcon direction={current.direction} className="h-11 w-11 flex-none text-sky md:h-14 md:w-14" />
        <div className="min-w-0 flex-1 pt-0.5">
          <div
            ref={mainRef}
            data-testid="direction-main"
            className="mono-num text-[22px] font-semibold leading-tight tracking-tight text-frost min-[380px]:text-[24px] md:text-[26px]"
          />
          {sub && <div className="mt-0.5 truncate text-[14px] leading-snug text-mist/85">{sub}</div>}
        </div>
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="rounded-lg border border-white/15 bg-white/[0.04] px-3 text-[13px] font-medium text-frost transition-colors duration-200 hover:border-sky/50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
          style={{ minHeight: 44 }}
        >
          {open ? 'Hide steps' : 'Steps'}
        </button>
        {voiceAvailable && (
          <button
            type="button"
            aria-pressed={voiceOn}
            onClick={() => {
              setVoiceOn((v) => !v);
              setNotice(null);
            }}
            className={`rounded-lg border px-3 text-[13px] font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
              voiceOn ? 'border-sky/60 bg-sky/15 text-sky' : 'border-white/15 bg-white/[0.04] text-frost hover:border-sky/50'
            }`}
            style={{ minHeight: 44 }}
          >
            {voiceOn ? 'Voice: on' : 'Voice: off'}
          </button>
        )}
        {voiceAvailable && voiceOn && (
          <div role="group" aria-label="Voice language" className="flex items-center gap-1">
            {(
              [
                { id: 'en', label: 'English' },
                { id: 'hi', label: 'हिन्दी' },
              ] as const
            ).map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={lang === l.id}
                onClick={() => setLang(l.id)}
                className={`rounded-lg border px-2.5 text-[13px] font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
                  lang === l.id
                    ? 'border-sky/60 bg-sky/15 text-sky'
                    : 'border-white/10 text-mist hover:border-sky/40 hover:text-frost'
                }`}
                style={{ minHeight: 44 }}
              >
                {l.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {notice && (
        <p role="status" className="mt-1 text-[12px] leading-snug text-gap">
          {notice}
        </p>
      )}

      {open && (
        <div role="region" aria-label="All steps" className="mt-2 rounded-lg border border-white/10 bg-night/50">
          <div className="flex items-center justify-between gap-2 px-2.5 pt-1">
            <span className="mono-label text-[10px] text-mist/70">All steps</span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg px-2 text-[13px] font-medium text-sky hover:text-ice focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky"
              style={{ minHeight: 44 }}
            >
              Close
            </button>
          </div>
          <ol className="max-h-[34vh] overflow-y-auto px-2.5 pb-2">
            {steps.map((st, i) => (
              <li
                key={`${st.atDistanceAlongRoute}-${i}`}
                data-testid="direction-step"
                aria-current={i === idx ? 'step' : undefined}
                className={`flex items-center gap-2 border-t border-white/8 py-1.5 first:border-t-0 ${
                  i === idx ? 'text-frost' : 'text-mist/85'
                }`}
              >
                <DirectionIcon direction={st.direction} className="h-5 w-5 flex-none text-sky" />
                <span className="min-w-0 flex-1 text-[13px] leading-snug">{stepListLabel(st)}</span>
                <span className="mono-num flex-none text-[12px] text-mist/75">
                  {formatStepListDistance(st.atDistanceAlongRoute)}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
