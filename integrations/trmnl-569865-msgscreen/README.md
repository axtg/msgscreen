# TRMNL msgscreen

The newest short messages that people send to a screen in msgscreen, on a TRMNL. Each message shows its pictures
(emoji, drawn as outlines), the sentence in large bold type and a small line with who sent it and when. Two messages
show at a time; when there are more, one small line at the bottom names the other senders and their pictures.

Only the full layout is made so far. The half and quadrant layouts say that msgscreen needs the full layout for now.
It runs as a private plugin and is not published.

## Setup

1. In msgscreen, create a screen and copy its key.
2. In TRMNL, create a private plugin from this folder: import a zip of `settings.yml` and the five `.liquid`
   files, or paste the files into the plugin's markup and settings editors.
3. Keep the serverless language empty: there is no transform script.
4. In the plugin settings, paste the screen key, and add the plugin to a playlist.

## Settings

| Setting          | Default                      | Notes                                                              |
| ---------------- | ---------------------------- | ------------------------------------------------------------------ |
| msgscreen address | `https://msgscreen.xadi.eu` | Change only when you host msgscreen yourself. A trailing slash is ignored. |
| Screen key       |                              | From msgscreen, when you create the screen. Sent only to your msgscreen. |

## How it works

TRMNL polls `GET <address>/api/screen` every 15 minutes with the key in the `Authorization: Bearer` header. The
answer is what the screen shows: the newest messages first, with their texts and labels already in the screen's
language. The templates only lay it out.

When something is wrong the screen says so instead of the messages: a key msgscreen rejects, or no answer from the
address in the settings.

## Privacy

The key is stored in TRMNL as a password field and sent only to your msgscreen, as a request header. It can read
nothing but the current messages of that one screen. TRMNL keeps the last answer in the plugin's merge variables.
