import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readLinks } from './env.js';

let sendLink = '';
let readKey = '';
let stubModelUrl = '';

// Read when the tests run, after the e2e server has written the file.
test.beforeAll(() => {
  ({ sendLink, readKey, stubModelUrl } = readLinks());
});

const screenAnswer = async (request: APIRequestContext) =>
  (await request.get('/api/screen', { headers: { authorization: `Bearer ${readKey}` } })).json();
const endSpeech = (page: Page) => page.evaluate(() => (window as any).__endSpeech());

test.beforeEach(async ({ page, request }) => {
  // One shared sender: start each test with no live message and no queued model answers.
  await request.post(stubModelUrl + '/reset');
  // Speech stub: `speak` records the text and ends only when the test calls window.__endSpeech().
  await page.addInitScript(() => {
    type U = { text: string; lang: string; voice: unknown; onend?: () => void; onerror?: (e: { error: string }) => void };
    const pending: U[] = [];
    const w = window as unknown as Record<string, unknown>;
    w.__spoken = [] as string[];
    w.SpeechSynthesisUtterance = class {
      text: string;
      lang = '';
      voice: unknown = null;
      constructor(text: string) {
        this.text = text;
      }
    };
    const voice = { name: 'Stub', lang: 'nl-NL', localService: true, default: true, voiceURI: 'stub' };
    // window.__silentCancels = n: the next n cancels drop speech without any event, as some phones do.
    w.__silentCancels = 0;
    // window.__noVoices = true (set by a later init script): the phone has no voice for any language.
    w.__noVoices = false;
    const synth = {
      getVoices: () => (w.__noVoices ? [] : [voice]),
      addEventListener: () => {},
      removeEventListener: () => {},
      get speaking() {
        return pending.length > 0;
      },
      get pending() {
        return false;
      },
      speak(u: U) {
        if (u.text === '') return; // primeSpeech's empty utterance
        (w.__spoken as string[]).push(u.text);
        pending.push(u);
      },
      cancel() {
        const dropped = pending.splice(0);
        if ((w.__silentCancels as number) > 0) {
          w.__silentCancels = (w.__silentCancels as number) - 1;
          return;
        }
        for (const u of dropped) u.onerror?.({ error: 'interrupted' });
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    w.__endSpeech = () => {
      for (const u of pending.splice(0)) u.onend?.();
    };
  });
});

test('compose, hear, send, picked up', async ({ page, request }) => {
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('key-kiss').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
  await page.evaluate(() => (window as any).__endSpeech());
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/);
  await page.getByTestId('send').dblclick();
  await expect(page.getByTestId('state-on-its-way')).toBeVisible();
  const answer = await screenAnswer(request);
  expect(answer.messages).toHaveLength(1);
  expect(answer.messages[0]).toMatchObject({ emoji: '❤️😘', text: 'Ik denk aan je.' });
  await page.reload();
  await expect(page.getByTestId('state-picked-up')).toBeVisible();
});

test('send on an unheard row speaks first and publishes nothing yet', async ({ page }) => {
  const published: string[] = [];
  page.on('request', (r) => r.url().endsWith('/api/send/publish') && published.push(r.url()));
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('send').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await page.getByTestId('send').click(); // speech has not ended
  // Let anything that second tap started settle before checking that nothing was published.
  await page.waitForTimeout(500);
  expect(published).toHaveLength(0);
  await expect(page.getByTestId('state-on-its-way')).toHaveCount(0);
  await expect(page.getByTestId('row')).toBeVisible();
});

test('a seventh picture is ignored and changing the row clears the preview', async ({ page }) => {
  await page.goto(sendLink);
  for (let i = 0; i < 7; i++) await page.getByTestId('key-heart').click();
  await expect(page.getByTestId('row').locator('[data-key]')).toHaveCount(6);
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).not.toBeEmpty();
  await page.getByTestId('backspace').click();
  await expect(page.getByTestId('preview')).toBeEmpty();
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
});

test('shows cannot-speak when no sentence can be had, and still sends the pictures', async ({ page, request }) => {
  await request.post(stubModelUrl + '/next', { data: { answers: ['', ''] } }); // the stub model answers empty twice
  await page.goto(sendLink);
  await page.getByTestId('key-moon').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('cannot-speak')).toBeVisible();
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/);
  await page.getByTestId('send').click();
  await expect(page.getByTestId('state-on-its-way')).toBeVisible();
});

test('a failed propose shows cannot-speak but does not arm send; the next listen tries again', async ({ page }) => {
  let failures = 1;
  await page.route('**/api/send/propose', (route) =>
    failures-- > 0 ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"boom"}' }) : route.continue(),
  );
  await page.goto(sendLink);
  await page.getByTestId('key-bread').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('cannot-speak')).toBeVisible();
  await page.waitForTimeout(1500); // longer than the delay that arms send after a real "no sentence"
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await expect(page.getByTestId('cannot-speak')).toHaveCount(0);
  await page.evaluate(() => (window as any).__endSpeech());
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/);
});

test('no sentence arms send for the pictures alone only after a pause', async ({ page, request }) => {
  await request.post(stubModelUrl + '/next', { data: { answers: ['', ''] } });
  await page.goto(sendLink);
  await page.getByTestId('key-pizza').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('cannot-speak')).toBeVisible();
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/, { timeout: 3000 });
});

test('the speech guard of an abandoned row does not mark the new row heard', async ({ page }) => {
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  // The row change's cancel fires nothing, as on some phones; later cancels interrupt what is speaking.
  await page.evaluate(() => ((window as any).__silentCancels = 1));
  await page.waitForTimeout(2500);
  await page.getByTestId('key-kiss').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  // Past the first row's guard (4.8 s after the first listen), before the second row's.
  await page.waitForTimeout(3000);
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
  await page.evaluate(() => (window as any).__endSpeech());
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/);
});

test('a load that fails shows the offline picture', async ({ page }) => {
  await page.route('**/api/send/state', (route) => route.abort('timedout'));
  await page.goto(sendLink);
  await expect(page.getByTestId('offline')).toBeVisible();
});

test('speech that never ends still lets the row be sent', async ({ page }) => {
  // The stub never fires onend unless the test calls __endSpeech; the guard for 'Ik denk aan je.' is 4.8 s.
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/, { timeout: 8000 });
});

test('a replaced link shows the dead-link page', async ({ page }) => {
  await page.goto('/s#' + 'x'.repeat(43));
  await expect(page.getByTestId('dead-link')).toBeVisible();
});

test('heard belongs to the row: the same pictures again are not ready until heard again', async ({ page }) => {
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await endSpeech(page);
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/);
  await page.getByTestId('key-kiss').click();
  await page.getByTestId('backspace').click();
  await expect(page.getByTestId('preview')).toBeEmpty();
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await endSpeech(page);
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/);
  await page.getByTestId('send').click();
  await expect(page.getByTestId('state-on-its-way')).toBeVisible();
  await expect(page.getByTestId('again')).toHaveClass(/is-armed/);
  await page.getByTestId('again').click();
  await page.getByTestId('key-heart').click();
  await expect(page.getByTestId('preview')).toBeEmpty();
  await page.waitForTimeout(1500); // longer than any arm delay
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
});

test('a phone without a voice shows cannot-speak, keeps the sentence, and sends the pictures alone', async ({ page, request }) => {
  await page.addInitScript(() => ((window as any).__noVoices = true));
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('key-kiss').click();
  await page.getByTestId('listen').click();
  // The page waits about 2 s for voices to load before it gives up.
  await expect(page.getByTestId('cannot-speak')).toBeVisible({ timeout: 5000 });
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await expect(page.locator('.bubble')).not.toHaveClass(/is-speaking/);
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/, { timeout: 3000 });
  await page.getByTestId('send').click();
  await expect(page.getByTestId('state-on-its-way')).toBeVisible();
  const answer = await screenAnswer(request);
  expect(answer.messages).toHaveLength(1);
  expect(answer.messages[0]).toMatchObject({ emoji: '❤️😘', text: '' });
});

test('speech stopped because the page was hidden does not count as heard', async ({ page }) => {
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('listen').click();
  await expect(page.getByTestId('preview')).toHaveText('Ik denk aan je.');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('.bubble')).not.toHaveClass(/is-speaking/);
  await page.waitForTimeout(5500); // past the speech guard of this sentence (4.8 s)
  await expect(page.getByTestId('send')).not.toHaveClass(/is-ready/);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.getByTestId('listen').click();
  await endSpeech(page);
  await expect(page.getByTestId('send')).toHaveClass(/is-ready/);
});

test('a link whose token has the wrong shape shows the dead-link page without asking the server', async ({ page }) => {
  const api: string[] = [];
  page.on('request', (r) => new URL(r.url()).pathname.startsWith('/api/') && api.push(r.url()));
  await page.goto('/s#not-a-token!');
  await expect(page.getByTestId('dead-link')).toBeVisible();
  await page.waitForTimeout(300);
  expect(api).toHaveLength(0);
});

test('a message that is gone from the server sends the page back to composing', async ({ page, request }) => {
  await page.goto(sendLink);
  await page.getByTestId('key-heart').click();
  await page.getByTestId('listen').click();
  await endSpeech(page);
  await page.getByTestId('send').click();
  await expect(page.getByTestId('state-on-its-way')).toBeVisible();
  await request.post(stubModelUrl + '/reset'); // deletes the message, as screen:clear or expiry would
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByTestId('row')).toBeVisible();
  await expect(page.getByTestId('state-on-its-way')).toHaveCount(0);
  await expect(page.getByTestId('row').locator('[data-key]')).toHaveCount(0);
});
