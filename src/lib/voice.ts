/**
 * Spoken instructions use the browser's own speech (speechSynthesis): no
 * service, no key, no recording. Nothing here starts by itself.
 */

export type VoiceLang = 'en' | 'hi';

export function voiceSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function pickVoice(synth: SpeechSynthesis, lang: VoiceLang): SpeechSynthesisVoice | null {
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

export type SpeakResult = 'ok' | 'unsupported' | 'no-voice';

/** Speak one instruction in the chosen language; returns why nothing was said. */
export async function speakInstruction(text: string, lang: VoiceLang): Promise<SpeakResult> {
  if (!voiceSupported()) return 'unsupported';
  const synth = window.speechSynthesis;
  await waitForVoices(synth);
  const voice = pickVoice(synth, lang);
  if (!voice) return 'no-voice';
  synth.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = 0.95;
  synth.speak(utterance);
  return 'ok';
}

export function stopSpeaking(): void {
  if (voiceSupported()) window.speechSynthesis.cancel();
}
