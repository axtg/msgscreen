function synth(): SpeechSynthesis {
  if (typeof speechSynthesis === 'undefined') throw new Error('This browser has no speech (speechSynthesis is missing)');
  return speechSynthesis;
}

/** Voices load asynchronously in some browsers: wait for `voiceschanged`, but give up after about 2 seconds. */
function loadVoices(s: SpeechSynthesis): Promise<SpeechSynthesisVoice[]> {
  const now = s.getVoices();
  if (now.length > 0) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      s.removeEventListener('voiceschanged', done);
      resolve(s.getVoices());
    };
    const timer = setTimeout(done, 2000);
    s.addEventListener('voiceschanged', done);
  });
}

export async function voicesFor(lang: 'nl' | 'en'): Promise<SpeechSynthesisVoice[]> {
  const voices = await loadVoices(synth());
  return voices.filter((v) => v.lang.toLowerCase().startsWith(lang));
}

// Bumped by stopSpeech, so a speak still waiting for voices never starts after it was stopped.
let generation = 0;

/** How a `speak` finished: heard to the end, cut off by the guard, or replaced (stopped or a newer sentence). */
export type SpeechEnd = 'ended' | 'guard' | 'superseded';

/** How long speech may take before it counts as finished anyway: some phones never fire `end`. */
export function speechGuardMs(text: string): number {
  return Math.min(20000, 3000 + 120 * text.length);
}

/** What an utterance error means: interrupted and canceled follow a cancel or a newer utterance; others are failures. */
export function speechErrorEnd(error: string): SpeechEnd | null {
  return error === 'interrupted' || error === 'canceled' ? 'superseded' : null;
}

// The sentence being spoken now. A newer speak or stopSpeech settles it first, which also clears its guard, so an
// old guard can never cancel a newer sentence (some phones fire nothing when cancelled).
let active: { settle: (how: SpeechEnd) => void } | null = null;

function settleActive(how: SpeechEnd): void {
  const previous = active;
  active = null;
  previous?.settle(how);
}

/**
 * Speaks the text. Resolves with how it finished (see SpeechEnd): `guard` once `speechGuardMs(text)` has passed
 * (the speech is then cancelled). Rejects when there is no speech, no voice for the language, or a speech error.
 */
export async function speak(text: string, lang: 'nl' | 'en'): Promise<SpeechEnd> {
  const s = synth();
  const started = generation;
  const voice = (await voicesFor(lang))[0];
  if (started !== generation) return 'superseded';
  if (!voice) throw new Error(`No ${lang} voice on this device`);
  // One sentence at a time. Cancel only when needed: on iOS a speak straight after a cancel is sometimes dropped.
  settleActive('superseded');
  if (s.speaking || s.pending) s.cancel();
  return new Promise<SpeechEnd>((resolve, reject) => {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    let done = false;
    const me = {
      settle(how: SpeechEnd, error?: Error) {
        if (done) return;
        done = true;
        clearTimeout(guard);
        if (active === me) active = null;
        if (error) reject(error);
        else resolve(how);
      },
    };
    const guard = setTimeout(() => {
      if (active !== me) return;
      me.settle('guard');
      s.cancel();
    }, speechGuardMs(text));
    u.onend = () => me.settle('ended');
    u.onerror = (e) => {
      const how = speechErrorEnd(e.error);
      me.settle(how ?? 'superseded', how ? undefined : new Error(`Speech failed: ${e.error}`));
    };
    active = me;
    s.speak(u);
  });
}

/** Stops whatever is being spoken; its `speak` resolves as `superseded`. */
export function stopSpeech(): void {
  generation++;
  settleActive('superseded');
  if (typeof speechSynthesis === 'undefined') return;
  speechSynthesis.cancel();
}

/** Call directly inside a tap: an empty utterance unlocks later speech outside the tap on browsers that need it. */
export function primeSpeech(): void {
  if (typeof speechSynthesis === 'undefined') return;
  speechSynthesis.speak(new SpeechSynthesisUtterance(''));
}
