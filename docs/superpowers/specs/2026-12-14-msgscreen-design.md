# msgscreen: design

Date: 2026-12-14. Status: revised after three independent reviews (builder, UX, security and architecture); the
owner has settled lifetime, licence and polling.

Items marked **(call)** were decided by the writer of this document, not by the owner. They can be changed without
reopening the rest.

## 1. Intent

A person sends a message in their own way (a child taps pictures, an adult types a few words). A language model
turns that into a short sentence in a chosen tone. The sender confirms it, by reading or by hearing it read aloud,
and it appears on one TRMNL e-ink screen somewhere else.

The idea comes from Dagscherm (dagscherm.nl), a personal project that puts calm, reassuring messages on an e-ink
screen for someone with dementia. msgscreen is an independent take on that idea inside the TRMNL ecosystem, which
already supports many screens. The server runs on the owner's own machine in Europe and is open source so others
can host it. The owner intends to share what he learns with Dagscherm's maker.

The first real use is the owner's family: a young child who cannot read yet sends emoji to the screen in her
parent's office, and another adult sends short typed notes to the same screen. The dementia case is not built now,
but it shapes the structure (section 9).

## 2. Goals, non-goals, anti-goals

**Goals for the first version**

- A child who cannot read can send a message without help: pictures in, sentence read aloud, one button to send.
- An adult can type a note, send it as written or ask for a warmer wording, and see exactly what the screen will show.
- Senders are told the truth about delivery: whether the screen has collected their message yet.
- One private hub page manages several screens, each with its own TRMNL key and its own sender links.
- A TRMNL recipe shows the messages on a full or half layout. It is built to the standard of the owner's published
  recipes: TRMNL OG (800x480) and TRMNL X (1040x780), landscape and portrait, in black, white and greys. It is first
  proven on the owner's two TRMNL OG devices (four greys).
- Anyone can self-host it: one container, SQLite, any OpenAI-compatible model endpoint.

**Non-goals for the first version** (all of these are designed for, see section 9)

- The dementia profile: wording rules, a day and part-of-day header, night screen, visits, fallback text, a review
  step for contributed messages.
- Photos, weather, colour themes.
- Accounts or sign-in. Links are the credentials.
- Choosing a recipient on the send page. One sender link posts to one screen.
- A history of sent messages.
- Pushing to TRMNL by webhook.
- Submitting the recipe to TRMNL, and opening the owner's instance to people he does not know (section 10).
- A promise that the recipe runs on a self-hosted TRMNL server. This is unverified.

**Anti-goals** (it has failed if any of these is true, even if it works)

- The child's page needs reading to operate.
- A sender link can change settings, read a key, post as someone else, or put text on the screen that the server
  did not check.
- Sent messages are kept after they leave the screen.
- It is used or presented as a channel for urgent things. Delivery takes from minutes to over an hour.
- It borrows Dagscherm's name or look.

## 3. Constraints

**TRMNL** (from TRMNL's documentation, December 2026)

- The device asks the server for its next screen; nothing can be pushed to it.
- Without TRMNL+ a plugin's data refreshes at most every 15 minutes. The owner has no TRMNL+.
- A new message is then shown when the plugin's turn comes in the device's playlist. On the owner's office device
  (four items, 15 minutes each) that can add up to an hour.
- TRMNL renders a new image only when the polled data changed. So the API answer must stay byte-identical while
  nothing changed: no timestamps, no counters, fields always in the same order.
- A polling answer with the top-level key `TRMNL_SKIP_DISPLAY: true` makes the playlist pass over the plugin. TRMNL
  advises against this in published recipes, because the user gets no sign of why the plugin is missing.
- Smart Skip (a playlist setting) passes over a screen only after it has not rendered for 1 to 7 days. Every
  lifetime offered (section 7.2) changes a message's "when" label each midnight, which makes TRMNL render again, so
  a live message never goes a day without rendering. msgscreen does not need Smart Skip.
- Liquid has the user's time zone and locale, but the API does not rely on them: the screen's own settings decide.

**Model**

- The rewrite uses the OpenAI-compatible chat completions API. Configuration is a base URL, an API key and a model
  name. The owner plans to point it at Scaleway (Mistral or an open model). Nothing in the code is provider-specific.

**Stack**

- Same as the owner's `prm-app`: Node 24, TypeScript, Hono, better-sqlite3, zod, a Vue 3 and Vite web page, vitest,
  Playwright, one Docker container behind Caddy, and its `TRUSTED_PROXIES` scheme so that the client address is
  the real one. No account system.

## 4. Approaches considered

1. **TRMNL polls our server (chosen).** Same pattern as the owner's two existing plugins. Installing is pasting one
   key. Anything time-driven (expiry now; day part and night later) happens without anyone sending anything. Slower:
   up to 15 minutes before TRMNL sees a message, plus the rotation.
2. **Our server pushes by webhook.** TRMNL renders at once only if the plugin has not refreshed in the last 15
   minutes, and pushes are capped at 12 an hour. Every install would have to hand over its webhook URL, and a
   scheduler would be needed for anything time-driven. The rotation wait is the same, so the gain is small.
3. **No server: the page talks to TRMNL directly.** Dropped, because the model key would sit in the browser.

The owner chose polling.

## 5. Concepts

```
Hub  (private manage link, created with an invite code)
 ├─ Screen "office"        read key -> pasted into the TRMNL recipe
 │    ├─ Sender "child"    emoji input, no pin     -> send link
 │    └─ Sender "adult"    words input, pin on     -> send link
 └─ Screen "…"             its own key and senders
```

- **Hub.** The owner's private page. It lists screens and is the way into every send page.
- **Screen.** One stream of messages with one read key. Pasting the same key into several TRMNL devices or slots
  shows the same messages on all of them. A screen holds what describes the *reader*: language, time zone, how many
  messages it shows, how long a message stays, which tones it allows, what happens when it is empty, and (later)
  wording rules and header slots.
- **Sender.** One person's link to one screen. It holds what describes the *sender*: a display name (a nickname is
  fine), a picture for the home-screen icon, the input style (emoji or words), a board (for emoji), a default tone,
  an optional pin, and two daily limits: model calls and sends.
- **Message.** The screen shows one message per sender, newest first. A new message from a sender replaces that
  sender's previous one and nobody else's. Section 7.2 says how messages are stored so that this can change later.
- **Tone.** Chosen per message on the send page, from the tones the screen allows. The first version has two:
  `as written` (words only, no model call) and `warm`. Emoji always go through the model. Section 7.7 says what a
  tone does and does not restrict.
- **Board.** The set of pictures an emoji sender can tap: a named list of keys, optionally in groups. A key is a
  symbol with an id. A sender link uses one board, chosen in the hub. The first version ships one board (emoji for
  messages, in a few groups) and has no board editor. **(call)**

## 6. What each person sees

### 6.1 Creating a hub

1. The landing page explains what msgscreen is and has one button, "Link new screen".
2. The form asks for the invite code, a screen name, a language and a time zone. The time zone is pre-filled from
   the browser and can be changed, because the reader may live elsewhere.
3. This creates the hub and its first screen.
4. Before the hub opens, a save step: the page shows the hub link with "copy" and "share", and says plainly that
   this link is the only way back in. The owner has to use one of them to continue. **(call)**
5. The browser that created the hub remembers it, so a return visit lists "your hubs". Any other device asks
   "remember this hub on this device?" the first time the link is opened there. Every device can forget it.

### 6.2 The hub

```
Your screens                                   [+ Link new screen]
┌ office ─────────────────────────────────────────────────┐
│ TRMNL key        ms_r_8f3k…q2        [Copy] [Replace]   │
│                  ● last checked 09:42                   │
│ Language         Nederlands                             │
│ Time zone        Europe/Amsterdam                       │
│ Shows            One message per sender, as many as fit │
│ A message stays  Until the end of the next day          │
│ Tones allowed    As written, Warm                       │
│ When empty       Show a quiet screen                    │
│ SENDERS                                                 │
│ child   [emoji] [no pin] [5 sends a day]  last sent 8:05│
│                               [QR] [Open] [Replace link]│
│ adult   [words] [pin on]                  last sent 9:10│
│                               [QR] [Open] [Replace link]│
│ + Add sender                                            │
│ CURRENT MESSAGES                                        │
│ ♡😘 Ik denk aan je. Liefs en kusjes!  · child           │
│      collected by the screen 08:12             [Remove] │
│ De tekening hangt op de koelkast.     · adult           │
│      not collected yet                         [Remove] │
│ SAVED SENTENCES (12)                 [Show] [Forget all]│
└─────────────────────────────────────────────────────────┘
[Open this hub on another device (QR)] [Replace hub link] [Forget on this device]
```

- "Last checked" is the time of the last poll with this screen's key. It confirms the key works before anyone
  sends anything.
- "Current messages" lists what the server would answer now, with whether the screen has collected each one
  (section 7.3). It does not claim to know what the e-ink is showing.
- "Remove" takes a message out of the answer. The hub says that the screen only catches up at its next turn.
- "Replace" issues a new key or link and makes the old one stop working at once. The hub link can be replaced too.
- A sender's settings are edited here: name, icon picture, pin, sends per day, and for an emoji sender the board.
  The hub shows each sender's last send time and the number of wrong pin tries since the last correct one.
- "Saved sentences" lists what the screen has learned for emoji (section 7.4), with "forget" per sentence.
- The hub has no pin, because a forgotten one could not be reset without accounts.
- A screen can be deleted, and so can the whole hub. Deleting removes everything under it.
- Adding a second screen from the hub does not ask for the invite code again. **(call)**
- A short "where your words go" table is shown here and in the readme (section 7.6).
- The hub is in English in the first version. **(call)**

### 6.3 Handing a send link to a phone

1. In the hub, the owner shows the sender's QR and scans it with the phone that will send.
2. The first time, the page shows a strip for the grown-up: how to add it to the home screen, and (for an emoji
   sender) a "test the sound" button.
3. On the home screen the page has the sender's own icon picture and name, so a child can find hers without
   reading and tell it from an adult's on the same phone. It opens without browser bars. How this is done depends
   on a check (section 11, check 3), because it pulls against keeping tokens out of the address path.
4. A link that has been replaced or deleted shows one picture page with a single line for a grown-up, never a blank
   page or a technical error.

A pin on a phone the child also uses does not stop her opening the adult's icon while the pin is remembered there.
The hub says so next to the pin setting.

### 6.4 The emoji send page

```
┌──────────────────────┐
│  ✉ ✉ ✉ ✉ ✉           │  sends left today
│  [ ♡ 😘           ⌫ ]│  the pictures she picked
│ ┌──────────────────┐ │
│ │ Ik denk aan je.  │ │  the sentence, same preview box as
│ │ Liefs en kusjes! │ │  the words page; empty until heard
│ └──────────────────┘ │
│  (♡) (🍽) (🐶) (⚽)   │  groups, marked by a picture
│  ♡  😘  🤗  😀       │
│  🌈  😴  😢  🎂      │  big keys, scrolls for more
│  [   🔊   ] [  ➤   ] │  listen, send
└──────────────────────┘
```

**Composing and listening**

- No words are needed to operate it. The keys are our own grid, not the phone's keyboard. **(call; the owner saw
  both options and did not choose)**
- The keys are in a few groups (for example feelings, food, animals and play), each marked by a picture. Grouping
  is there so she can say more than a greeting, such as wanting pancakes tonight.
- At most 6 pictures. A seventh tap does nothing but a small shake. Listen and send do nothing on an empty row.
- Tapping the speaker asks the server for the sentence, shows it in the preview box and reads it aloud in the
  screen's language: with the browser's built-in speech, or with a recorded voice when the instance has one
  configured (section 7.9). While it speaks, the speaker button and the preview box
  visibly animate, so a muted phone does not look broken.
- Listening without sending is a use in itself: she can tap pictures and hear sentences as play.
- The same pictures always give the same sentence (section 7.4), so repeats cost nothing and she can learn what
  the pictures say. The order of the pictures does not matter; how often a picture is repeated does. **(call)**
- Changing the pictures empties the preview box.

**Sending**

- A sentence is always heard before it is sent. On a row she has not heard yet, the first tap on send speaks it;
  only when the speech has finished does the send button pulse and accept the tap that sends. **(call)** This
  keeps "the sender confirms" true and stops a quick double tap replacing a good message.
- When no sentence can be had, the first tap shows the "cannot speak right now" picture instead, and the next tap
  sends the pictures alone.
- What is sent is the list of pictures and, when she heard the sentence to the end, the id the server gave that
  sentence (section 7.4). The server attaches the sentence only for a matching id. The page never sends text.
- After sending she sees an "on its way" picture. When TRMNL has collected the message it changes to a "picked
  up" picture. That can still be up to an hour before the e-ink draws it (section 7.3), so the picture should not
  look like the screen itself. Reopening the page shows whichever is true, then one button to start again.
- Sending is rationed. Each sender has a "sends per day" setting in the hub (default 5 for an emoji sender, no
  limit for a words sender). **(call)** The sends left are shown as tokens that are used up one by one. When none
  are left the send button becomes a "tomorrow" picture and she can still listen. The owner expects this to need
  some teaching. "Tomorrow" is used for this and nothing else.

**When something is slow or wrong**

- Speaker and send show a busy state the moment they are tapped. A double tap on send counts once. An answer that
  arrives for pictures she has since changed is thrown away.
- When no sentence can be had (the model fails, or a limit is spent), the speaker shows a "cannot speak right now"
  picture, different from "tomorrow", and tries again on the next tap. Pictures she has heard before keep
  working.
- When a request fails (no network, a server error), the same picture shows but send stays off, because a sentence
  she has not heard may exist. The next tap tries again.
- When the phone cannot speak (no speech, or no voice for the language), the page shows the "cannot speak" picture
  and no speaking animation, keeps the sentence in the preview for a grown-up, and sends the pictures alone.
  **(call; the recorded voice in section 7.9 is the remedy for such a phone)** Leaving the page while it speaks
  stops the speech, and that row is not heard.
- The page checks its state again whenever it comes back to the front, so a page left open overnight shows today's
  tokens. A send the server refuses turns into the right picture, never an error she cannot read.

### 6.5 The words send page

```
┌──────────────────────┐
│ adult -> office      │
│ Nieuw bericht        │
│ Wat wil je zeggen?   │
│ [De tekening hangt…] │
│ Toon                 │
│ (Zoals getypt)(Warm) │  shown only when the screen allows more than one
│ Zo komt het op het   │
│ scherm        33/140 │
│ ┌──────────────────┐ │
│ │ De tekening hangt│ │  editable before sending
│ │ op de koelkast.  │ │
│ └──────────────────┘ │
│ [ Nieuw voorstel ]   │  only for a model tone
│ [     Verstuur     ] │
│ Het scherm haalt dit │
│ op als het aan de    │
│ beurt is. Dat kan    │
│ een uur duren.       │
└──────────────────────┘
```

- `As written` shows the typed text as the screen will show it and makes no model call.
- Picking another tone asks for a proposal. "Nieuw voorstel" asks again, for example after changing the typed text.
- The preview can be edited by hand before sending. What is in the preview box is what gets published, after the
  server has cleaned it (section 7.5).
- Typed text and published text share one limit: 140 visible characters, with a live count. Send is blocked above
  it; nothing is cut off silently. **(call)**
- If the model fails, the page says so and falls back to `as written` when the screen allows that tone. When it
  does not, nothing can be sent until the model works again (section 7.7).
- If the sender already has a message on the screen, the page shows it above the form with its state ("nog niet
  opgehaald" or "opgehaald om 10:14") and a "Haal weg" button, and says that a new message replaces it.
- The delay line states what is true and promises no time. Placeholder and sample texts are never time-bound
  reminders.
- The page is in the screen's language (Dutch and English in the first version).

### 6.6 Pin

- Optional per sender link, 4 to 6 digits, set from the hub.
- A link with a pin shows only the keypad until the pin is right: no names, no messages.
- Checked on the server. Five wrong tries lock pin entry for 15 minutes, and each further round doubles the wait,
  up to a day. **(call)** The lock is for pin entry only: phones that are already remembered keep working, so
  someone holding a leaked link cannot lock the real sender out.
- After a correct pin the phone is remembered for 30 days. **(call)** Remembered phones are records on the server.
  They are dropped when the pin changes or the link is replaced, and the hub can drop them by hand.

### 6.7 The TRMNL screen

Full layout, one block per sender, newest on top:

```
┌────────────────────────────────┐
│ ♡😘  Ik denk aan je.           │
│      Liefs en kusjes!          │
│      child · vandaag           │
│ ────────────────────────────── │
│ De tekening hangt op de        │
│ koelkast.                      │
│      adult · gisteren          │
└────────────────────────────────┘
```

- **When not everything fits,** the oldest messages are left out and a small note names who else has one, with
  their pictures: "ook van child ♡😘". The half layouts (horizontal and vertical) show the newest message and the
  same kind of note.
- **The line under a message** says who and when: "vandaag", "gisteren", or the weekday it was sent. It only
  changes at midnight, so it does not disturb the byte-identical rule.
- **Quadrant** is informational only: it says msgscreen needs a half or full slot.
- **Emoji** are drawn as black outlines, not dithered colour. How to get there is settled by a test on the real
  device (section 11).
- **Empty.** A screen setting in the hub decides: show a quiet screen ("Geen nieuwe berichten"), which is the
  default, or step out of the rotation with `TRMNL_SKIP_DISPLAY`. The hub explains that the second option makes the
  plugin vanish from the playlist until there is a message. **(call, following TRMNL's advice for published
  recipes)**
- **Header region.** The markup and the API answer have a place for fixed items above the messages. It is empty and
  takes no room in the first version.
- **Setup problems.** A plugin that has never worked (no key, wrong key) shows a short instruction, as in the
  owner's other plugins. What the screen shows when a plugin that worked before starts failing is checked first
  (section 11).
- Every value the recipe prints is escaped.
- Black, white and greys only in the first version.

## 7. Behaviour behind the pages

### 7.1 The screen API

TRMNL polls one address with the read key in a request header, never in the URL. The answer is everything the
screen shows, already in the screen's language:

```json
{
  "v": 1,
  "lang": "nl",
  "header": null,
  "messages": [
    { "emoji": "❤️😘", "text": "Ik denk aan je. Liefs en kusjes!", "from": "child", "when": "vandaag" },
    { "emoji": "", "text": "De tekening hangt op de koelkast.", "from": "adult", "when": "gisteren" }
  ],
  "labels": { "empty": "Geen nieuwe berichten", "also_from": "ook van" }
}
```

- The answer is identical for as long as nothing changed.
- When the screen is empty and set to step out, the answer also carries `"TRMNL_SKIP_DISPLAY": true`.
- Each poll records the time on the screen ("last checked") and marks any message it hands out for the first time
  as collected. Neither appears in the answer.
- The recipe has two settings: the key, and the server address (defaulting to the owner's instance, for
  self-hosters). It polls every 15 minutes.
- This address is rate-limited per key only, never per client address, because TRMNL may poll many screens from
  the same addresses.

### 7.2 Messages and lifetime

- A message is a row with its own id, a state, a time from which it shows, and an expiry time fixed when it is
  sent. "One per sender" is a rule of the publish step (section 7.5), not of the storage, so that a review queue
  or a visit announced days ahead can be added later.
- **Lifetime is a screen setting** with three choices: the end of the day, the end of the next day, or the end of
  the day after that, each counted in the screen's time zone. "The end of the day" alone would lose most of what a child sends: she is
  near a phone in the evening and at weekends, and the reader is at his desk the next working morning. The default
  is the end of the next day, and the owner's office screen uses it too (the owner's choice). The cost of
  any lifetime past midnight is that a message written for today ("good luck today") is still up tomorrow, labelled
  "gisteren".
- Expired messages are deleted by a timer, not only when polled, so a screen that is no longer polled does not
  keep them.

### 7.3 Collected

- A message is "collected" once a poll has handed it out. That is the most the server can know. It does not mean
  the e-ink has drawn it; that happens at the device's next turn in its playlist.
- Send pages and the hub show this state. It is the honest substitute for "delivered".

### 7.4 Proposals and saved sentences

- **Emoji.** A screen keeps the sentence for each combination of pictures it has been asked about. Asking again
  returns the saved sentence without a model call. This is what lets a child listen as play. **(call)** The cost
  is variety: the same two hearts give the same sentence every time.
  - A saved sentence is tied to the pictures, the language, the tone and its wording version, and the model. A
    change in any of those means a new sentence is made.
  - A screen keeps at most 500 and drops the least recently used. The list holds no sender, but it does hold an
    order of use, and with one emoji sender it reflects what that child played with. Section 7.6 lists it as
    stored data.
  - The first sentence made for a combination is the one that is kept; a later model answer never replaces it.
  - The hub lists the saved sentences and can forget one or all. A clumsy sentence is fixed by forgetting it.
  - Every sentence handed to a page is also held as a pending proposal with its own id. Saved sentences are only a
    shortcut for making proposals: sending never reads them.
- **Pending proposals.** A sender has a few at a time (the six newest), so a slow answer for pictures she has
  left behind cannot push out the sentence for the pictures she is on. They are deleted on send and by a timer
  after an hour.
- **Heard before sent, checked by the server.** The page names the pending proposal it spoke to the end. The
  server attaches that text only when the id belongs to this sender and to these pictures; anything else goes out
  as pictures alone. **(call, from the whole-branch review)**
- **Words.** Typed text is never saved for reuse; a words sender's proposals are pending proposals like any other.
- The model receives the input, the language, the tone and, later, the screen's rules. It does not receive names.
  **(call)**
- The answer must be one or two short sentences of plain text, without emoji, within the length limit. An answer
  that is empty or too long is rejected and asked for once more, never cut to fit.
- Typed text is treated as content to rephrase, never as instructions. In the first version a words sender gains
  nothing by trying, since they can type any text anyway; an emoji sender can only send picture ids.

### 7.5 Publishing: the one way onto a screen

Every message goes through one publish step on the server. In the first version it does four things:

1. **Checks the sender's right to send** (link, pin, sends left today).
2. **Resolves the text.** For emoji: the pending proposal the page names as heard, when it is this sender's and
   for these pictures; otherwise none. For words: the text in the preview box.
3. **Cleans it into screen text.** One rule for everything that can reach a screen (typed text, edited text, model
   output, sender names, screen names): normalised, control and text-direction characters removed, runs of
   whitespace collapsed, length counted in visible characters. Markup has no meaning in it.
4. **Replaces that sender's previous message** and stores the new one with its expiry.

Later steps (wording rules, review) are added here and nowhere else.

### 7.6 Links, keys and what is stored

**Links and keys**

- Every link and key is a long random token. Links are opened by QR or share, not typed.
- Tokens are kept in the part of the address after `#`, which browsers do not send to servers, and are passed to
  the API in a request header. So they stay out of proxy logs, referrers and link previews. **(call; depends on
  check 3 in section 11, which may move send links back into the address path)** Pages still send no referrer and are not cached, and the proxy keeps no access log.
- Three kinds of token with three powers. They are stored as generic records (kind, target), so a fourth kind,
  such as a reviewer, is an addition later.
  - The hub link manages everything under one hub.
  - A read key only reads one screen's current answer.
  - A send link only proposes and sends for one sender, and reads and removes that sender's own current message.
- The hub link is stored only as a hash. Read keys and send links must be shown again in the hub, so they are
  stored encrypted with a server secret that can be rotated, plus a hash for lookup. Pins are stored as slow
  hashes, and pin attempts are rate-limited before any hashing. **(call)**
- The server's operator has commands to list hubs (counts and last activity, never content), issue a new hub link
  for a hub whose link was lost, and delete a hub. Until the hub exists, the operator can also remove a sender
  (which kills its link and its message) and clear a screen's messages, for a link that has leaked.

**What is stored**

| What | Kept until |
|---|---|
| Hubs, screens, senders, their settings and tokens | Deleted by the owner of the hub |
| One current message per sender | It expires, is replaced or is removed |
| A few pending proposals per sender | Sent, pushed out by newer ones, or an hour old |
| Saved emoji sentences per screen (pictures, sentence, order of use, and its audio when a speech service is configured) | Forgotten in the hub, pushed out by newer ones, or the screen is deleted |
| Remembered phones for a pin | 30 days, a pin change or a link replace |
| Counters for daily limits, pin lock state, "last checked", "last sent" | Overwritten daily or by the next event |
| Rate-limit state per client address | Minutes, in memory only |

- No history of what was sent.
- Settings and tokens live in one database file, which is backed up. Messages, proposals, saved sentences and
  counters live in a second file that is never backed up, so a restore cannot bring old messages back. The server
  secret is not stored with the backup. **(call)**
- Logs never contain message text, pictures, tokens or pins.

**Where your words go** (shown in the hub and the readme)

| To | What | Notes |
|---|---|---|
| The msgscreen server | Everything in the table above | The owner's machine, or the self-hoster's |
| The model endpoint | The pictures or typed text, the language, the tone. No names. | Whatever the operator configured. Its retention is the provider's. |
| TRMNL | The screen answer: text, pictures, sender names | TRMNL's cloud. It keeps the last answer and image. Where and for how long is not verified. |
| The phone's speech engine | The sentence | Only when no speech service is configured. Some phones use a network voice. Not verified. |
| The speech service, if configured | The emoji sentence. No names, no typed text. | The owner plans ElevenLabs, which is not a European provider. Its retention and hosting are not verified. |

### 7.7 What a tone restricts **(call)**

- A tone is a starting point for the proposal, not a filter on the final text. The server checks that a requested
  tone is one the screen allows; it does not check that hand-edited text still "has" that tone.
- An emoji sender has no picker. Its proposals use the sender's default tone, which must be a tone that uses the
  model. The hub will not let a screen drop its last model tone while it has an emoji sender.
- `as written` exists only for words senders. A screen may leave it out of its allowed tones. Then, if the model
  fails or a limit is spent, the words page says so and nothing can be sent until it works again.
- The thing a sender must not be able to get around is a screen's *rules* (section 9), not its tones.

### 7.8 Limits

- **Creating a hub** needs the instance's invite code. When no code is configured, creation is closed and only the
  operator can create hubs; opening it to everyone is a separate, explicit setting. **(call)** Wrong codes are
  limited per client address and in total.
- **Per instance:** at most 20 hubs, and a daily budget of 1000 model calls. **(call)**
- **Per hub:** up to 10 screens, 10 senders per screen, and a daily budget of 200 model calls. **(call)**
- **Per sender:** 100 model calls a day for an emoji sender, 30 for a words sender. **(call)** Only real model
  calls count; a saved or pending sentence returned again is free. A call counts when it starts, whether or not it
  succeeds.
- **Per sender:** an optional number of sends a day (section 6.4). This one is about habits, not cost.
- Limits per link and per hub are the first line. Limits per client address are a second line, because a household
  or a mobile network shares one address.

### 7.9 Speaking

- **Two ways to speak,** behind one small function in the page:
  - **The phone's own voice** (the browser's built-in speech). Free, nothing extra leaves the server, and the
    default. Its quality and its Dutch differ per phone.
  - **A recorded voice from a speech service,** when the operator configures one. The owner intends to add
    ElevenLabs for his household. The same voice on every phone.
- **Configuration is optional and per instance:** provider, key, voice. Nothing configured means the phone's own
  voice. The server side is a small interface with one adapter per provider, because speech services do not share
  one API the way chat models do. The first adapter is ElevenLabs. **(call)**
- **Audio is made once per saved sentence** and kept with it (section 7.4). Hearing the same pictures again plays
  the stored audio and costs nothing. Forgetting a sentence deletes its audio.
- **Only emoji sentences are spoken.** The words page does not speak, so typed text never goes to the speech
  service.
- **If the speech service fails or its budget is spent,** the page falls back to the phone's own voice.
- **Limits:** a speech call counts against the same per-sender, per-hub and per-instance budgets as a model call.
  **(call)**
- **Later:** a hub choosing its own voice, or bringing its own key (section 9).

## 8. Repository

- `msgscreen` holds the server, the web page, the deploy files and the recipe.
- The recipe lives in `integrations/trmnl-<id>-msgscreen/` like the owner's other plugins: `settings.yml`,
  `shared.liquid`, `full.liquid`, `half_horizontal.liquid`, `half_vertical.liquid`, `quadrant.liquid`. The folder
  gets its number once the plugin exists in TRMNL.
- The owner's instance runs at `msgscreen.xadi.eu`.
- The recipe runs as a private plugin on the owner's account. It is built to be publishable but is not submitted to
  TRMNL in this version.
- Sample data, fixtures and documentation use placeholder names, never the owner's family.
- Licence: MIT (the owner's choice).

## 9. Designed for, not built

These must be possible later without reshaping what is built now.

| Later | What the first version keeps ready |
|---|---|
| Wording rules per screen ("no questions", "no time promises"), which a sender cannot switch off | One publish step where the check goes. A model that judges text can be talked round by the text, so a rule check must refuse when in doubt, and for a dementia screen human review is the real safeguard. With rules on, `as written` also costs a model call. |
| A review step for contributed messages | Messages are rows with a state, so a waiting message can sit beside the live one. Tokens are generic records, so a reviewer link with only that power is an addition. Send pages already show a state per message. |
| Family members seeing what the screen shows before they send | Another token power ("may see this screen"), for the same reason. |
| "One thing at a time" | The screen's "shows" setting allows a maximum of one. What happens to the other senders' messages then (queued, or not accepted) must be decided with that feature. |
| A header above the messages: day, part of day, date; a weather icon and temperature | The `header` field in the API answer and the header region in the markup. A screen would switch slots on in the hub. |
| Night screen, visits that go from "morgen" to "vandaag", fallback text | The answer is "what the screen shows now", computed on the server in the screen's time zone, and messages have a show-from and an expiry time. |
| A reader's screen that never shows a technical sentence | The recipe separates "never connected" from "failing now"; a calm fallback for the second is added with the dementia profile. |
| Other lifetimes, more tones | Both are lists a screen picks from. |
| A hub choosing its own voice or its own speech key | Speech sits behind one interface on the server and one function in the page; the voice is a setting that would move from the instance to the hub. |
| More boards, or a board per child | Boards are data with optional groups. A full talker for a child who cannot speak yet (fixed phrases, speak-only, pictograms) was considered and left out: the page itself would be the product, nothing would need sending, and other apps exist for it. |
| Colour: a primary and a secondary colour with grey and near-black fallbacks | The markup keeps colours in one place. |
| Photos, picking a recipient, sign-in for the hub, more languages | Nothing built; nothing in the way. |

## 10. Before it is shared beyond people the owner knows

Not built in the first version. Each matters once strangers use the owner's instance or the recipe is published.

- **Invite codes issued one by one,** each good for a set number of hubs and recorded on the hub. One shared code
  can be forwarded.
- **Several named read keys per screen,** each with its own "last checked" and its own replace. A copied recipe
  with a different server address could collect keys, and with one key a second reader is invisible.
- **A clear answer for a replaced or deleted key** ("this screen is no longer linked") for some days, so the last
  message does not stay up on a device whose key stopped working.
- **Removing hubs that are no longer used** after a long time without a poll or a send.
- **Editing a saved sentence** in the hub, not only forgetting it.
- **Responsibility for other people's data.** Hosting other families' messages makes the owner answerable for
  them. This was not assessed.

## 11. To verify first

These are unknowns that could change details. Each has a fallback.

1. **Emoji on the real screen.** Try an outline emoji font in the recipe markup. Fallback: outline emoji served as
   images from our own server.
2. **Speech on the phones she will use.** These are one iPhone and one Android phone; both are tested, in the
   browser and from the home-screen icon.
   - Does the browser read the sentence aloud when speech starts after the server round-trip? Some mobile browsers
     only allow speech started directly inside a tap. Fallback: fetch on the first tap and play on a second tap of
     a now-pulsing speaker.
   - Is there a Dutch voice, and is it good enough for a child? If not, the recorded voice (section 7.9) is the
     answer rather than a fallback.
   - Does recorded audio play when it arrives after the server round-trip? Same fallback as above.
   - What happens with the silent switch on or the volume at zero?
   - A phone that cannot speak sends pictures without a sentence (section 6.4). If that is either of these
     phones, the recorded voice moves up.
3. **The home-screen icon and where tokens travel.** Settled in the first slice, because it fixes how every link
   is built. On both phones:
   - Does the icon keep the part of the address after `#`?
   - Can the page give each sender its own icon picture and name when the server cannot see which sender is
     loading it?
   - Are two sender icons from the same site kept apart, or treated as one app?
   - Does the icon share stored data with the browser (tested with a dummy value; pins come later)?

   Fallback: send links carry their token in the address path, so the server can serve a per-sender icon and name,
   relying on the proxy keeping no logs. The hub link and the read key are not affected.
4. **Stepping out of the rotation.** Does `TRMNL_SKIP_DISPLAY` in a polled answer remove the plugin from the
   rotation, and does it return when a message arrives? What shows when msgscreen is the only item? Fallback: the
   quiet screen only.
5. **A plugin that stops working.** What does TRMNL show after a failed poll, a rejected key, or a server that is
   down: the last image, or an error?
6. **Model quality.** Does the chosen model write natural, short Dutch from a handful of emoji? Fallback, in
   order: another model on the same endpoint (a configuration change); then a table of fixed sentences for the
   common combinations, with the model used only for the rest. **(call)**

7. **The speech service.** Before building the adapter: its current API, whether it has a good Dutch voice for a
   child's messages, what it costs per sentence, and where it processes and keeps text.

## 12. Build order

1. **Onto the real screen.** A server with one screen and one emoji sender created from the command line, the
   emoji page with its grouped board (listen, saved sentences, hear before send, send) opened from a home-screen
   icon, the publish step, the screen API with "collected", and the recipe's full layout on the owner's device. This slice settles the checks
   in section 11. TRMNL polls from its cloud, so this slice already needs a public address:
   - The builder writes the deploy files and a runbook in the style of `prm-app`. The owner deploys to
     `msgscreen.xadi.eu` (same server as his other apps, its own folder) and puts the model key in `.env`. No
     third-party tunnel.
   - The builder creates the private plugin in the owner's TRMNL account through the TRMNL connection, after the
     owner says go.
   - The owner judges the results on the real screen and both phones: whether the emoji outlines and the Dutch are
     good enough. Dutch quality and the wording of the `warm` tone are tuned from that experience.
2. **The hub.** Create with a code and the save step, manage screens and senders, the handover to a phone, QR,
   replace (including the hub link), remove, "last checked", saved sentences, operator commands.
3. **Words and limits.** The words page, tones, pins and remembered phones, sends per day, model-call limits and
   budgets, lifetimes, and the recorded voice with its ElevenLabs adapter. The recorded voice moves up to slice 1
   if the phones' own voices turn out poor.
4. **Finish.** Half layouts, the informational quadrant, the empty-screen setting, the "where your words go"
   table, readme.

## 13. Left to the builder

- File layout, route names, database schema, component structure.
- The groups and the exact emoji on the board.
- The prompts.
- The pictures for "on its way", "picked up", "tomorrow" and "cannot speak right now".
- The visual design of the pages. The sketches above fix what is on each page and in what order, not the look.
