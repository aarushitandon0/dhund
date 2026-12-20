import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppPlan, GapSelection } from '../../data/api';
import { countSeparateSpots, selectRoute } from '../../data/api';
import { placeLabel } from '../../lib/placeName';

type Lang = 'hi' | 'en';

interface BriefValues {
  min: number | null;
  spots: number | null;
  gap: string | null;
  start: string | null;
  name: string | null;
}

function lastPlaceBeforeGap(route: ReturnType<typeof selectRoute>['route']): string | null {
  const places = route.places;
  if (!places || places.length === 0) return null;
  const ordered = [...places].sort((a, b) => a.atM - b.atM);
  let last: { name: string | null; kind: string } | null = null;
  for (const p of ordered) {
    if (p.atM <= route.gapStartM + 1) last = p;
  }
  if (!last) return null;
  return placeLabel(last.name, last.kind);
}

function buildBrief(lang: Lang, v: BriefValues): string {
  if (lang === 'hi') {
    const parts: string[] = [];
    if (v.min !== null) parts.push(`यह रास्ता लगभग ${v.min} मिनट का है।`);
    if (v.spots !== null) parts.push(`रास्ते में रुकने की ${v.spots} अलग-अलग जगहें हैं।`);
    if (v.gap !== null) {
      parts.push(
        `सबसे लंबा हिस्सा, जहाँ नक्शे पर रुकने की कोई जगह नहीं है, लगभग ${v.gap} किलोमीटर का है।`,
      );
    }
    if (v.start !== null) parts.push(`यह हिस्सा निकलने के ${v.start} किलोमीटर बाद शुरू होता है।`);
    if (v.name !== null) parts.push(`उससे पहले की आख़िरी जगह ${v.name} है।`);
    parts.push('जगहें खुली हैं या नहीं, इसकी पुष्टि नहीं है।');
    parts.push('अगर कोहरा बहुत घना हो, तो निकलने से पहले इंतज़ार करें।');
    return parts.join(' ');
  }
  const parts: string[] = [];
  if (v.min !== null) parts.push(`This route takes about ${v.min} minutes.`);
  if (v.spots !== null) parts.push(`It passes ${v.spots} separate spots where you could stop.`);
  if (v.gap !== null) {
    parts.push(`The longest stretch with no mapped place to stop is about ${v.gap} kilometres.`);
  }
  if (v.start !== null) parts.push(`It starts ${v.start} kilometres after you leave.`);
  if (v.name !== null) parts.push(`The last place before it is ${v.name}.`);
  parts.push('Opening hours are not confirmed.');
  parts.push('If the fog is very thick, wait before you leave.');
  return parts.join(' ');
}

function pickVoice(synth: SpeechSynthesis, lang: Lang): SpeechSynthesisVoice | null {
  const voices = synth.getVoices();
  const prefix = lang === 'hi' ? 'hi' : 'en';
  const exact = lang === 'hi' ? 'hi-in' : 'en-in';
  return (
    voices.find((v) => v.lang.toLowerCase() === exact) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) ??
    null
  );
}

function waitForVoices(synth: SpeechSynthesis): Promise<void> {
  if (synth.getVoices().length > 0) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      synth.removeEventListener('voiceschanged', finish);
      resolve();
    };
    synth.addEventListener('voiceschanged', finish);
    window.setTimeout(finish, 800);
  });
}

/**
 * Spoken briefing before leaving (Part D). Uses the browser's own speech
 * (speechSynthesis): no service, no key, no recording. Never starts by itself;
 * stops when the ride starts or the trip/path changes.
 */
export default function Briefing({
  plan,
  gapSel,
  rideActive,
}: {
  plan: AppPlan;
  gapSel: GapSelection;
  rideActive: boolean;
}) {
  const [lang, setLang] = useState<Lang>('en');
  const [notice, setNotice] = useState<string | null>(null);
  const aliveRef = useRef(true);

  const sel = useMemo(() => selectRoute(plan, gapSel), [plan, gapSel]);
  const route = sel.route;

  const values = useMemo<BriefValues>(() => {
    const places = route.places;
    const spots = places !== null ? countSeparateSpots(places) : null;
    const min = Number.isFinite(route.minutes) ? Math.round(route.minutes) : null;
    const gap = Number.isFinite(route.longestGapM) ? (route.longestGapM / 1000).toFixed(1) : null;
    const start = Number.isFinite(route.gapStartM) ? (route.gapStartM / 1000).toFixed(1) : null;
    const name = lastPlaceBeforeGap(route);
    return { min, spots, gap, start, name };
  }, [route]);

  const text = useMemo(() => buildBrief(lang, values), [lang, values]);

  const stopSpeaking = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  // Stop when the path or trip changes, when the ride starts, and on unmount.
  useEffect(() => {
    stopSpeaking();
    setNotice(null);
  }, [plan, gapSel, rideActive, stopSpeaking]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      stopSpeaking();
    };
  }, [stopSpeaking]);

  const onListen = async () => {
    const missing = lang === 'hi' ? 'No Hindi voice on this device' : 'No English voice on this device';
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setNotice(missing);
      return;
    }
    const synth = window.speechSynthesis;
    synth.cancel();
    await waitForVoices(synth);
    if (!aliveRef.current) return;
    const voice = pickVoice(synth, lang);
    if (!voice) {
      setNotice(missing);
      return;
    }
    setNotice(null);
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = 0.95;
    synth.speak(utterance);
  };

  return (
    <section
      aria-label="Spoken briefing"
      className="w-full max-w-[320px] rounded-xl border border-white/8 bg-white/[0.03] p-3.5"
    >
      <div
        role="group"
        aria-label="Briefing language"
        className="flex gap-1 rounded-lg border border-white/10 bg-night/55 p-1"
      >
        {(
          [
            { id: 'hi', label: 'हिन्दी' },
            { id: 'en', label: 'English' },
          ] as const
        ).map((l) => (
          <button
            key={l.id}
            type="button"
            aria-pressed={lang === l.id}
            onClick={() => setLang(l.id)}
            className={`flex-1 rounded-md px-2 text-[14px] font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky ${
              lang === l.id ? 'bg-sky text-night' : 'text-mist/75 hover:bg-white/6 hover:text-frost'
            }`}
            style={{ minHeight: 44 }}
          >
            {l.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => {
          void onListen();
        }}
        className="mt-2.5 w-full rounded-xl bg-sky px-4 text-[15px] font-medium text-night transition-colors duration-200 hover:bg-ice focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ice"
        style={{ minHeight: 44 }}
      >
        Listen before you leave
      </button>
      {notice && (
        <p role="status" className="mt-2 text-[13px] leading-snug text-gap">
          {notice}
        </p>
      )}
      <p className="mt-3 text-[14px] leading-relaxed text-frost">{text}</p>
      <p className="mt-1.5 text-[12px] leading-relaxed text-mist/70">
        Uses your browser&apos;s own speech. Nothing is recorded or sent.
      </p>
    </section>
  );
}
