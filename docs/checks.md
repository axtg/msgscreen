# Checks on real phones

Open `/probe` on each phone (deployed per `deploy/README.md`), run the buttons, add the four links to the home
screen, and fill in the table. Write yes, no, or a short note.

## Inputs

- [x] DNS record for msgscreen.xadi.eu
- [ ] Caddy block
- [ ] Model endpoint URL, key and model name in the server's `.env`
- [ ] Go-ahead for the private TRMNL plugin
- [ ] Both phones available for the probe

## Phone probe

| Question | iPhone browser | iPhone home-screen icon | Android browser | Android home-screen icon |
| --- | --- | --- | --- | --- |
| "Speak now" speaks | | | | |
| "Speak after 2 s" speaks | | | | |
| "Speak in two taps" speaks | | | | |
| "Play a sound after 2 s" plays | | | | |
| There is a Dutch voice, and it is good enough for a child | | | | |
| Anything is audible with the silent switch on or the volume at zero | | | | |
| The icon keeps the text after `#` | | | | |
| Two fragment icons (`/probe#unicorn`, `/probe#rainbow`) stay apart, each with its own picture and name | | | | |
| Two path icons (`/probe/p/unicorn`, `/probe/p/rainbow`) stay apart, each with its own picture and name | | | | |
| The icon sees the stored value written by the browser | | | | |

## Decision

- Send links: fragment (`/s#token`) or path (`/s/token`):
- Speech: which button works on both phones:

## Log of what was found

- 2026-12-14: deployed on the home server (the machine with Caddy), reachable as `https://msgscreen.xadi.eu`.
  `/healthz` answers 200 with the security headers; the screen endpoint answers 401 without a valid key.
- 2026-12-14: private plugin created in TRMNL (id 569865) from `integrations/trmnl-569865-msgscreen`. Findings:
  - TRMNL allows at most 35 characters for a plugin description; the first import was refused for that.
  - The import answer shows `polling_headers` empty because the field is stored encrypted; the plugin details show
    it as set.
  - With no screen key the full layout renders the "No answer from msgscreen" notice, not the "does not accept this
    key" one: TRMNL passes no data to the template when the server answers 401. The notice now names the key too.
  - First try of the send page on a phone: no sentence came back from the model, and the server logged no reason.
    The server now logs why a model call gave nothing (status, error name or "not usable"), never the content.
