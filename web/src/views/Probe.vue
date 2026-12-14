<script setup lang="ts">
// Throwaway phone probe (deleted in slice 4): shows how speech and home-screen icons behave on a phone.
import { onMounted, ref } from 'vue';
import { applyIdentity } from '../identity';
import { primeSpeech, speak, voicesFor } from '../speak';
import { readToken } from '../token';

const IDENTITIES: Record<string, string> = { unicorn: '\u{1F984}', rainbow: '\u{1F308}' };
const STORE_KEY = 'probe.stored';
const TEXT = 'Hallo, dit is een test van de spraak.';

const token = ref<string | null>(null);
const tokenFrom = ref('nowhere');
const stored = ref('(none)');
const standalone = ref('');
const voices = ref<string[]>([]);
const voicesNote = ref('loading...');
const prime = ref(false);
const results = ref<Record<string, string>>({});
const pending = ref(false); // the first tap of "two taps" has fetched

const setResult = (key: string, text: string) => (results.value = { ...results.value, [key]: text });

onMounted(async () => {
  const loc = window.location;
  token.value = readToken(loc);
  tokenFrom.value = loc.hash.length > 1 ? 'fragment (after #)' : token.value ? 'path' : 'nowhere';

  // Written once, by the first visit: a home-screen icon shows whether it can read what the browser wrote.
  try {
    if (!localStorage.getItem(STORE_KEY)) {
      const value = Math.random().toString(36).slice(2, 10);
      localStorage.setItem(STORE_KEY, JSON.stringify({ value, at: new Date().toISOString() }));
    }
    const s = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as { value: string; at: string };
    stored.value = `${s.value}, written ${s.at}`;
  } catch (e) {
    stored.value = `local storage failed: ${(e as Error).message}`;
  }

  const nav = navigator as Navigator & { standalone?: boolean };
  const mq = window.matchMedia('(display-mode: standalone)').matches;
  standalone.value = `navigator.standalone: ${String(nav.standalone)}; display-mode standalone: ${String(mq)}`;

  // The name comes from the token (fragment variant, /probe#unicorn) or the path (/probe/p/unicorn).
  const name = token.value ?? '';
  const icon = IDENTITIES[name];
  if (icon) {
    const fromPath = /^\/probe\/p\//.test(loc.pathname) && !loc.hash;
    const startUrl = fromPath ? `${loc.origin}/probe/p/${name}` : `${loc.origin}/probe#${name}`;
    applyIdentity({ name, icon, startUrl }, fromPath ? { manifestUrl: `/probe/p/${name}/manifest.webmanifest` } : {});
  }

  try {
    const list = await voicesFor('nl');
    voices.value = list.map((v) => `${v.name} (${v.lang})${v.localService ? ' local' : ' network'}`);
    voicesNote.value = list.length ? '' : 'No nl voice found';
  } catch (e) {
    voicesNote.value = (e as Error).message;
  }
});

async function run(key: string, fn: () => Promise<string>) {
  setResult(key, 'working...');
  try {
    setResult(key, await fn());
  } catch (e) {
    setResult(key, `error: ${(e as Error).message}`);
  }
}

const speakNow = () => {
  if (prime.value) primeSpeech();
  return run('now', async () => (await speak(TEXT, 'nl'), 'spoke'));
};

const speakAfter = () => {
  if (prime.value) primeSpeech();
  setResult('after', 'waiting 2 s...');
  setTimeout(() => void run('after', async () => (await speak(TEXT, 'nl'), 'spoke')), 2000);
};

async function twoTaps() {
  if (!pending.value) {
    if (prime.value) primeSpeech();
    await run('two', async () => {
      await fetch('/healthz', { cache: 'no-store' });
      pending.value = true;
      return 'fetched: tap again to speak';
    });
    return;
  }
  pending.value = false;
  await run('two', async () => (await speak(TEXT, 'nl'), 'spoke'));
}

// A short beep as a WAV data URL, so the repo needs no sound file.
function beepUrl(): string {
  const rate = 8000;
  const n = rate / 2;
  const bytes = new Uint8Array(44 + n);
  const v = new DataView(bytes.buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true); // 8-bit
  str(36, 'data');
  v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) bytes[44 + i] = 128 + Math.round(90 * Math.sin((2 * Math.PI * 660 * i) / rate));
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return `data:audio/wav;base64,${btoa(bin)}`;
}

function soundAfter() {
  setResult('sound', 'waiting 2 s...');
  setTimeout(() => void run('sound', async () => (await new Audio(beepUrl()).play(), 'played')), 2000);
}
</script>

<template>
  <main class="mx-auto max-w-xl space-y-6 p-6">
    <h1 class="text-3xl font-bold">Phone probe</h1>

    <section class="space-y-1">
      <h2 class="text-xl font-semibold">What this page sees</h2>
      <p>Token read: <strong>{{ token ?? '(none)' }}</strong>, from {{ tokenFrom }}</p>
      <p>Stored value: {{ stored }}</p>
      <p>{{ standalone }}</p>
    </section>

    <section class="space-y-3">
      <h2 class="text-xl font-semibold">Speech and sound</h2>
      <label class="flex items-center gap-3">
        <input v-model="prime" type="checkbox" class="checkbox" />
        Prime speech inside the tap
      </label>
      <button class="btn btn-primary btn-xl btn-block" @click="speakNow">Speak now</button>
      <p>{{ results.now }}</p>
      <button class="btn btn-primary btn-xl btn-block" @click="speakAfter">Speak after 2 s</button>
      <p>{{ results.after }}</p>
      <button class="btn btn-primary btn-xl btn-block" @click="twoTaps">Speak in two taps</button>
      <p>{{ results.two }}</p>
      <button class="btn btn-secondary btn-xl btn-block" @click="soundAfter">Play a sound after 2 s</button>
      <p>{{ results.sound }}</p>
    </section>

    <section class="space-y-1">
      <h2 class="text-xl font-semibold">Dutch (nl) voices</h2>
      <p v-if="voicesNote">{{ voicesNote }}</p>
      <ul class="list-inside list-disc">
        <li v-for="v in voices" :key="v">{{ v }}</li>
      </ul>
    </section>

    <section class="space-y-3">
      <h2 class="text-xl font-semibold">Add to home screen</h2>
      <p>Fragment variant (the page sets its own icon and name):</p>
      <div class="flex flex-col gap-3">
        <a class="btn btn-outline btn-lg btn-block" href="/probe#unicorn">/probe#unicorn</a>
        <a class="btn btn-outline btn-lg btn-block" href="/probe#rainbow">/probe#rainbow</a>
      </div>
      <p>Path variant (the server serves the manifest):</p>
      <div class="flex flex-col gap-3">
        <a class="btn btn-outline btn-lg btn-block" href="/probe/p/unicorn">/probe/p/unicorn</a>
        <a class="btn btn-outline btn-lg btn-block" href="/probe/p/rainbow">/probe/p/rainbow</a>
      </div>
    </section>
  </main>
</template>
