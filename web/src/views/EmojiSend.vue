<script setup lang="ts">
// The emoji send page: a young child taps pictures, hears the sentence they make, and sends it. Nothing on it needs
// reading to operate; the only words are for a grown-up (screen readers, the dead-link line).
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { ApiError, getState, propose, publish, type Proposal, type Published, type SendState } from '../api';
import Picture from '../components/Picture.vue';
import { randomId } from '../compat';
import { applyIdentity } from '../identity';
import { primeSpeech, speak, stopSpeech, type SpeechEnd } from '../speak';
import { readToken, wellFormedToken } from '../token';

const MAX_PICTURES = 6;
const POLL_MS = 60_000;
// Taps on "again" are ignored this long after the state shows, so a double tap on send cannot dismiss it.
const AGAIN_ARM_MS = 1200;
// After "no sentence" or "cannot speak", send arms for the pictures alone only after this pause, so the second half
// of a double tap cannot send them before she has seen the cannot-speak picture.
const ALONE_ARM_MS = 1200;

// Words only for assistive technology and the grown-up line; the child never needs them.
const WORDS = {
  nl: {
    row: 'Gekozen plaatjes', listen: 'Luister', send: 'Verstuur', backspace: 'Wis het laatste plaatje',
    again: 'Nog een bericht', onItsWay: 'Onderweg', pickedUp: 'Opgehaald door het scherm',
    cannotSpeak: 'Kan nu niet praten', retry: 'Probeer opnieuw', offline: 'Geen verbinding',
    dead: 'Deze link werkt niet meer. Vraag om een nieuwe link.',
  },
  en: {
    row: 'Chosen pictures', listen: 'Listen', send: 'Send', backspace: 'Remove the last picture',
    again: 'Another message', onItsWay: 'On its way', pickedUp: 'Picked up by the screen',
    cannotSpeak: 'Cannot speak right now', retry: 'Try again', offline: 'No connection',
    dead: 'This link no longer works. Ask for a new link.',
  },
} as const;

type Phase = 'loading' | 'compose' | 'sent' | 'dead' | 'offline';

// A token of the wrong shape is a dead link: it is never sent to the server.
const rawToken = readToken();
const token = wellFormedToken(rawToken) ? rawToken : null;
const phase = ref<Phase>('loading');
const state = ref<SendState | null>(null);
const row = ref<string[]>([]);
const sentence = ref('');
const listening = ref(false); // waiting for the server's sentence
const speaking = ref(false);
const cannotSpeak = ref(false); // shows the cannot-speak picture
const sendAlone = ref(false); // no sentence, or it cannot be spoken: the pictures may go alone
const publishing = ref(false);
// Heard belongs to the row: the proposal the server gave for it, and whether that was spoken to the end.
const proposalId = ref<string | null>(null);
const spokenToEnd = ref(false);
const current = ref<Published | null>(null);
const againArmed = ref(false);
const shakeRow = ref(false);
const shakeSend = ref(false);
const activeGroup = ref('');

// Bumped on every change of the row: answers and speech for an older row are thrown away.
let rowVersion = 0;
// Bumped by every listen, so a late arm timer from an earlier listen does nothing.
let listenSeq = 0;
// One id per composed row, kept for retries of the same send, so the server stores it once.
let clientId = randomId();

const lang = computed<'nl' | 'en'>(() => state.value?.screen.lang ?? (navigator.language.toLowerCase().startsWith('nl') ? 'nl' : 'en'));
const words = computed(() => WORDS[lang.value]);
const groups = computed(() => state.value?.board.groups ?? []);
const emojiById = computed(() => new Map(groups.value.flatMap((g) => g.keys).map((k) => [k.id, k.emoji])));
const heard = computed(() => spokenToEnd.value && proposalId.value !== null);
const ready = computed(() => row.value.length > 0 && (heard.value || sendAlone.value));
const emptySlots = computed(() => MAX_PICTURES - row.value.length);
// Up to 140 characters must fit the fixed bubble on a 360 px wide phone.
const sentenceSize = computed(() => {
  const n = sentence.value.length;
  return n > 105 ? 'is-longest' : n > 75 ? 'is-long' : n > 40 ? 'is-medium' : '';
});

function shake(which: typeof shakeRow) {
  which.value = false;
  requestAnimationFrame(() => {
    which.value = true;
    setTimeout(() => (which.value = false), 450);
  });
}

function fail(e: unknown): boolean {
  if (e instanceof ApiError && e.status === 401) {
    stopSpeech();
    phase.value = 'dead';
    return true;
  }
  return false;
}

function setRow(next: string[]) {
  rowVersion++;
  clientId = randomId();
  row.value = next;
  sentence.value = '';
  cannotSpeak.value = false;
  sendAlone.value = false;
  proposalId.value = null;
  spokenToEnd.value = false;
  if (listening.value || speaking.value) stopSpeech();
  listening.value = false;
  speaking.value = false;
}

function tapKey(id: string) {
  if (row.value.length >= MAX_PICTURES) return shake(shakeRow);
  setRow([...row.value, id]);
}

function backspace() {
  if (row.value.length === 0) return;
  setRow(row.value.slice(0, -1));
}

/** After this pause, the row may go as pictures alone (unless something newer happened meanwhile). */
function armAlone(version: number, attempt: number) {
  setTimeout(() => {
    if (version === rowVersion && attempt === listenSeq && cannotSpeak.value) sendAlone.value = true;
  }, ALONE_ARM_MS);
}

/** Asks for the sentence, shows it and speaks it. Called straight from a tap, so speech is primed inside it. */
async function hear() {
  if (row.value.length === 0 || listening.value || speaking.value || !token) return;
  primeSpeech();
  const version = rowVersion;
  const attempt = ++listenSeq;
  listening.value = true;
  cannotSpeak.value = false;
  sendAlone.value = false;
  // Hearing again starts afresh: the answer may be a different proposal.
  proposalId.value = null;
  spokenToEnd.value = false;
  let answer: Proposal;
  try {
    answer = await propose(token, [...row.value]);
  } catch (e) {
    if (fail(e)) return;
    // A lost answer or a server error: a sentence may exist that she has not heard, so send stays unarmed.
    // The next tap on listen or send tries again.
    if (version !== rowVersion) return;
    listening.value = false;
    cannotSpeak.value = true;
    return;
  }
  if (version !== rowVersion || attempt !== listenSeq) return;
  listening.value = false;
  if (answer.text === null) {
    cannotSpeak.value = true;
    armAlone(version, attempt);
    return;
  }
  sentence.value = answer.text;
  proposalId.value = answer.proposalId;
  speaking.value = true;
  let how: SpeechEnd;
  try {
    how = await speak(answer.text, lang.value);
  } catch {
    // No speech, no voice, or a speech error: not heard. The sentence stays for a grown-up to read, and after a
    // pause the pictures may go alone.
    if (version !== rowVersion || attempt !== listenSeq) return;
    speaking.value = false;
    cannotSpeak.value = true;
    armAlone(version, attempt);
    return;
  }
  if (version !== rowVersion || attempt !== listenSeq) return;
  speaking.value = false;
  // A sentence cut off by something newer (or by hiding the page) was not heard to the end.
  spokenToEnd.value = how === 'ended' || how === 'guard';
}

async function tapSend() {
  if (row.value.length === 0 || publishing.value || !token) return;
  if (!ready.value) return void hear();
  publishing.value = true;
  try {
    current.value = await publish(token, clientId, [...row.value], heard.value ? proposalId.value! : undefined);
    showSent();
  } catch (e) {
    if (!fail(e)) shake(shakeSend); // same clientId on the next tap, so a retry cannot send twice
  } finally {
    publishing.value = false;
  }
}

function showSent() {
  phase.value = 'sent';
  againArmed.value = false;
  setTimeout(() => (againArmed.value = true), AGAIN_ARM_MS);
}

function again() {
  if (!againArmed.value) return;
  startComposing();
}

function startComposing() {
  stopSpeech();
  setRow([]);
  current.value = null;
  phase.value = 'compose';
  void nextTick(watchGroups);
}

async function load() {
  if (!token) {
    phase.value = 'dead';
    return;
  }
  try {
    const s = await getState(token);
    state.value = s;
    document.documentElement.lang = s.screen.lang;
    applyIdentity({ name: s.sender.name, icon: s.sender.icon, startUrl: location.href });
    activeGroup.value = s.board.groups[0]?.id ?? '';
    if (s.current) {
      current.value = s.current;
      phase.value = 'sent';
      againArmed.value = true;
    } else {
      phase.value = 'compose';
      void nextTick(watchGroups);
    }
  } catch (e) {
    if (!fail(e)) phase.value = 'offline';
  }
}

/** Moves "on its way" to "picked up" once the screen has collected the message. */
async function refresh() {
  if (!token) return;
  if (phase.value === 'offline' || phase.value === 'loading') return void load();
  if (phase.value !== 'sent') return;
  try {
    const s = await getState(token);
    if (phase.value !== 'sent') return;
    // The message is gone (expired, or cleared by the operator): back to composing.
    if (s.current) current.value = s.current;
    else startComposing();
  } catch (e) {
    fail(e);
  }
}

// Group tabs: jump to a group in the one scrolling grid, and light up the group in view.
const keysEl = ref<HTMLElement | null>(null);
const sectionEls = new Map<string, HTMLElement>();
let observer: IntersectionObserver | null = null;

function setSection(id: string, el: unknown) {
  if (el instanceof HTMLElement) sectionEls.set(id, el);
  else sectionEls.delete(id);
}

function jumpTo(id: string) {
  const el = sectionEls.get(id);
  if (!el || !keysEl.value) return;
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  keysEl.value.scrollTo({ top: el.offsetTop - keysEl.value.offsetTop, behavior: smooth ? 'smooth' : 'auto' });
  activeGroup.value = id;
}

function watchGroups() {
  observer?.disconnect();
  if (!keysEl.value) return;
  observer = new IntersectionObserver(
    (entries) => {
      const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      const id = top?.target.getAttribute('data-group');
      if (id) activeGroup.value = id;
    },
    { root: keysEl.value, rootMargin: '0px 0px -70% 0px' },
  );
  sectionEls.forEach((el) => observer!.observe(el));
}

let timer: ReturnType<typeof setInterval> | undefined;
const onVisible = () => {
  if (document.visibilityState === 'visible') return void refresh();
  // Hidden while speaking: stop, so the row is not heard and she taps listen again.
  if (speaking.value) stopSpeech();
};
const onFocus = () => void refresh();
// The token is read once; a new link opened in this tab (only the part after # differs) starts afresh.
const onHashChange = () => location.reload();

onMounted(() => {
  void load();
  timer = setInterval(() => {
    if (document.visibilityState === 'visible' && phase.value === 'sent') void refresh();
  }, POLL_MS);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', onFocus);
  window.addEventListener('hashchange', onHashChange);
});

onUnmounted(() => {
  clearInterval(timer);
  document.removeEventListener('visibilitychange', onVisible);
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('hashchange', onHashChange);
  observer?.disconnect();
  stopSpeech();
});
</script>

<template>
  <main class="send-page">
    <!-- Composing -->
    <template v-if="phase === 'compose'">
      <div class="top">
        <div data-testid="row" class="row" :class="{ shake: shakeRow }" role="group" :aria-label="words.row">
          <span v-for="(id, i) in row" :key="`${i}-${id}`" :data-key="id" class="pic">{{ emojiById.get(id) }}</span>
          <span v-for="n in emptySlots" :key="`slot-${n}`" class="slot" aria-hidden="true"></span>
        </div>
        <button data-testid="backspace" class="backspace" type="button" :aria-label="words.backspace" :disabled="row.length === 0" @click="backspace">
          <Picture name="backspace" />
        </button>
      </div>

      <div class="bubble" :class="{ 'is-speaking': speaking, 'is-thinking': listening, 'has-note': cannotSpeak && sentence }">
        <p data-testid="preview" class="sentence" :class="sentenceSize">{{ sentence }}</p>
        <Picture v-if="cannotSpeak" name="cannot-speak" data-testid="cannot-speak" class="cannot-speak" :label="words.cannotSpeak" />
        <span class="waves" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
      </div>

      <nav class="group-tabs">
        <button
          v-for="g in groups"
          :key="g.id"
          :data-testid="`group-${g.id}`"
          type="button"
          class="group-tab"
          :class="{ 'is-active': activeGroup === g.id }"
          :aria-label="g.id"
          @click="jumpTo(g.id)"
        >{{ g.icon }}</button>
      </nav>

      <div ref="keysEl" class="keys">
        <section v-for="g in groups" :key="g.id" :ref="(el) => setSection(g.id, el)" :data-group="g.id" class="group">
          <button
            v-for="k in g.keys"
            :key="k.id"
            :data-testid="`key-${k.id}`"
            type="button"
            class="key"
            :aria-label="k.id"
            @click="tapKey(k.id)"
          >{{ k.emoji }}</button>
        </section>
      </div>

      <div class="actions">
        <button
          data-testid="listen"
          type="button"
          class="action listen"
          :class="{ 'is-busy': listening, 'is-speaking': speaking }"
          :aria-label="words.listen"
          :aria-busy="listening"
          :disabled="row.length === 0"
          @click="hear"
        >
          <Picture :name="cannotSpeak ? 'listen-off' : 'listen'" :class="{ 'is-speaking': speaking }" />
        </button>
        <button
          data-testid="send"
          type="button"
          class="action send"
          :class="{ 'is-ready': ready, 'is-busy': publishing || (!ready && (listening || speaking)), shake: shakeSend }"
          :aria-label="words.send"
          :aria-busy="publishing"
          :disabled="row.length === 0"
          @click="tapSend"
        >
          <Picture name="send" />
        </button>
      </div>
    </template>

    <!-- After sending, or on opening with a live message -->
    <section v-else-if="phase === 'sent' && current" class="sent">
      <div class="sent-picture">
        <Picture v-if="current.state === 'on_its_way'" name="on-its-way" data-testid="state-on-its-way" :label="words.onItsWay" />
        <Picture v-else name="picked-up" data-testid="state-picked-up" :label="words.pickedUp" />
      </div>
      <p class="sent-row" aria-hidden="true">{{ current.emoji }}</p>
      <p v-if="current.text" class="sent-text">{{ current.text }}</p>
      <button data-testid="again" type="button" class="again" :class="{ 'is-armed': againArmed }" :aria-label="words.again" @click="again">
        <Picture name="again" />
      </button>
    </section>

    <section v-else-if="phase === 'dead'" data-testid="dead-link" class="sent">
      <div class="sent-picture">
        <Picture name="dead-link" />
      </div>
      <p class="grown-up">{{ words.dead }}</p>
    </section>

    <section v-else-if="phase === 'loading'" class="sent" aria-busy="true">
      <div class="sent-picture">
        <Picture name="loading" />
      </div>
    </section>

    <section v-else-if="phase === 'offline'" data-testid="offline" class="sent">
      <div class="sent-picture">
        <Picture name="offline" :label="words.offline" />
      </div>
      <button type="button" class="again is-armed" :aria-label="words.retry" @click="load">
        <Picture name="again" />
      </button>
    </section>
  </main>
</template>

<style scoped>
/* Night-sky navy and sunflower on pale sage: calm and warm, and the same picture language in light and dark. */
.send-page {
  --paper: #e6efea;
  --surface: #ffffff;
  --ink: #1d2848;
  --soft: #c3d3cb;
  --sun: #f2b236;
  --sky: #a8cbe8;
  --emoji: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif;

  box-sizing: border-box;
  height: 100dvh;
  display: grid;
  grid-template-rows: auto auto auto minmax(0, 1fr) auto;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.75rem;
  max-width: 32rem;
  margin: 0 auto;
  padding: max(0.75rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right))
    max(0.75rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left));
  background: var(--paper);
  color: var(--ink);
  font-family: ui-rounded, 'SF Pro Rounded', 'Nunito', system-ui, sans-serif;
  -webkit-tap-highlight-color: transparent;
  user-select: none;
  touch-action: manipulation; /* no double-tap zoom: a double tap on send must count once */
}
@media (prefers-color-scheme: dark) {
  .send-page {
    --paper: #131b31;
    --surface: #202b4b;
    --ink: #eef2f8;
    --soft: #34416a;
    --sky: #6f9dc9;
  }
}
/* The page fills the screen; the body colour must match it behind the safe areas. */
:global(html:has(.send-page)),
:global(body:has(.send-page)) {
  background: #e6efea;
}
@media (prefers-color-scheme: dark) {
  :global(html:has(.send-page)),
  :global(body:has(.send-page)) {
    background: #131b31;
  }
}

button {
  font: inherit;
  color: inherit;
  border: 0;
  cursor: pointer;
}
button:focus-visible {
  outline: 4px solid var(--sky);
  outline-offset: 3px;
}
svg {
  display: block;
}

/* The chosen pictures: six places, so she can see how many are left. */
.top {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.row {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 0.3rem;
  min-height: 3.25rem;
}
.pic, .slot {
  display: grid;
  place-items: center;
  aspect-ratio: 1;
  border-radius: 50%;
}
.pic {
  font-family: var(--emoji);
  font-size: 1.85rem;
  line-height: 1;
  animation: drop-in 180ms ease-out;
}
.slot {
  border: 2px dashed var(--soft);
  margin: 18%;
}
.backspace {
  width: 4rem;
  height: 4rem;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 1rem;
  background: var(--surface);
}
.backspace svg { width: 2.4rem; }
.backspace:disabled { opacity: 0.35; }
.backspace:active:not(:disabled) { transform: scale(0.94); }

/* The sentence: a speech bubble with a fixed height, so filling it moves nothing. */
.bubble {
  position: relative;
  height: 8.5rem;
  padding: 0.9rem 1.1rem;
  border-radius: 1.5rem;
  background: var(--surface);
  border: 3px solid transparent;
  display: flex;
  align-items: center;
  transition: border-color 200ms;
}
.bubble::before {
  /* the tail points up at the pictures that made the sentence */
  content: '';
  position: absolute;
  top: -0.75rem;
  left: 2.25rem;
  border: 0.75rem solid transparent;
  border-top: 0;
  border-bottom-color: var(--surface);
}
.sentence {
  margin: 0;
  font-size: 1.6rem;
  line-height: 1.25;
  font-weight: 800;
  letter-spacing: -0.01em;
  overflow: hidden;
  user-select: text;
}
.sentence.is-medium { font-size: 1.3rem; }
.sentence.is-long { font-size: 1.12rem; line-height: 1.25; }
.sentence.is-longest { font-size: 0.98rem; line-height: 1.22; }
.cannot-speak {
  position: absolute;
  inset: 0;
  margin: auto;
  width: 7rem;
  height: 4.5rem;
}
/* Cannot speak with a sentence on screen: the picture moves aside so a grown-up can still read the sentence. */
.bubble.has-note .sentence { padding-right: 4.75rem; }
.bubble.has-note .cannot-speak {
  inset: 0 0.75rem 0 auto;
  width: 4.25rem;
  height: 3rem;
}
.waves {
  position: absolute;
  right: 1rem;
  bottom: 0.7rem;
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 1.25rem;
  opacity: 0;
  transition: opacity 200ms;
}
.waves i {
  width: 5px;
  height: 100%;
  border-radius: 3px;
  background: var(--sun);
  transform-origin: bottom;
}
.bubble.is-speaking { border-color: var(--sun); }
.bubble.is-speaking .waves,
.bubble.is-thinking .waves { opacity: 1; }
.bubble.is-thinking .waves i { background: var(--soft); }
.bubble.is-speaking .waves i { animation: wave 900ms ease-in-out infinite; }
.bubble.is-thinking .waves i { animation: wave 1400ms ease-in-out infinite; }
.waves i:nth-child(2) { animation-delay: -200ms !important; }
.waves i:nth-child(3) { animation-delay: -450ms !important; }
.waves i:nth-child(4) { animation-delay: -650ms !important; }

/* Groups, each marked by its picture. */
.group-tabs {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 0.5rem;
}
.group-tab {
  height: 4rem;
  border-radius: 1rem;
  background: transparent;
  font-family: var(--emoji);
  font-size: 1.9rem;
  border: 3px solid var(--soft);
  opacity: 0.7;
  transition: opacity 150ms, border-color 150ms, background 150ms;
}
.group-tab.is-active {
  opacity: 1;
  background: var(--surface);
  border-color: var(--ink);
}

/* All keys in one scrolling grid: the tabs jump within it. */
.keys {
  overflow-y: auto;
  overscroll-behavior: contain;
  border-radius: 1.25rem;
  scroll-padding-top: 0.25rem;
  scrollbar-width: none;
}
.keys::-webkit-scrollbar { display: none; }
.group {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.6rem;
  padding-bottom: 1.1rem;
  margin-bottom: 1.1rem;
  border-bottom: 2px dashed var(--soft);
}
.group:last-child { border-bottom: 0; margin-bottom: 0; }
.key {
  min-height: 4.5rem;
  aspect-ratio: 1;
  border-radius: 1.25rem;
  background: var(--surface);
  font-family: var(--emoji);
  font-size: 2.6rem;
  line-height: 1;
  box-shadow: 0 3px 0 var(--soft);
  transition: transform 80ms;
}
.key:active {
  transform: translateY(3px);
  box-shadow: 0 0 0 var(--soft);
}

/* Listen and send: the two biggest things on the page. */
.actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.35fr);
  gap: 0.75rem;
}
.action {
  height: 5.75rem;
  border-radius: 1.75rem;
  display: grid;
  place-items: center;
  position: relative;
  transition: transform 100ms, opacity 150ms;
}
.action svg { width: 3.25rem; }
.action:active:not(:disabled) { transform: scale(0.96); }
.action:disabled { opacity: 0.4; }
.listen { background: var(--sky); }
.listen { --pic-ink: #1d2848; }
.send { background: var(--surface); border: 3px solid var(--soft); }
.send.is-ready { background: var(--sun); border-color: var(--sun); --pic-ink: #1d2848; --pic-paper: var(--sun); }
.is-busy svg { opacity: 0.45; }
.listen.is-speaking::after,
.send.is-ready::after {
  content: '';
  position: absolute;
  inset: -3px;
  border-radius: inherit;
  pointer-events: none;
}
.listen.is-speaking::after { animation: ring-sky 1100ms ease-out infinite; }
.send.is-ready::after { animation: ring-sun 1600ms ease-out infinite; }

.shake { animation: shake 400ms ease-in-out; }

/* After sending: one big picture, her pictures under it, one button to start again. */
.sent {
  grid-row: 1 / -1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1.25rem;
  text-align: center;
}
.sent-picture svg { width: min(72vw, 17rem); height: auto; }
.sent-row {
  margin: 0;
  font-family: var(--emoji);
  font-size: 2.5rem;
  letter-spacing: 0.15em;
}
.sent-text {
  margin: 0;
  max-width: 22rem;
  font-size: 1.25rem;
  font-weight: 700;
  opacity: 0.8;
}
.grown-up {
  margin: 0;
  max-width: 20rem;
  font-size: 1.15rem;
  font-weight: 600;
  line-height: 1.4;
}
.again {
  margin-top: 1rem;
  width: 6rem;
  height: 6rem;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: var(--sky);
  opacity: 0.4;
  transition: opacity 300ms;
}
.again.is-armed { opacity: 1; }
.again svg { width: 3rem; }
.again { --pic-ink: #1d2848; }

@keyframes drop-in { from { transform: scale(0.4); opacity: 0; } }
@keyframes wave { 0%, 100% { transform: scaleY(0.3); } 50% { transform: scaleY(1); } }
@keyframes ring-sky { from { box-shadow: 0 0 0 0 var(--sky); } to { box-shadow: 0 0 0 14px transparent; } }
@keyframes ring-sun { from { box-shadow: 0 0 0 0 var(--sun); } to { box-shadow: 0 0 0 16px transparent; } }
@keyframes shake {
  20% { transform: translateX(-8px); }
  40% { transform: translateX(7px); }
  60% { transform: translateX(-5px); }
  80% { transform: translateX(3px); }
}

/* Reduced motion: nothing moves, but speaking and ready still show as steady rings and colour. */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
  .bubble.is-speaking .waves i { transform: scaleY(0.8); }
  .listen.is-speaking::after { box-shadow: 0 0 0 6px var(--sun); }
  .send.is-ready::after { box-shadow: 0 0 0 6px var(--ink); }
}
</style>
