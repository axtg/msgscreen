# msgscreen

Send a message in your own way to a TRMNL e-ink screen somewhere else. A child taps pictures and hears the sentence
read aloud before sending it; an adult types a few words and sends them as written or in a warmer wording. One
private hub page manages the screens, their TRMNL keys and the links people send from.

**Status: first slice built.** The emoji send page, the server and the TRMNL recipe with the full layout work;
screens and send links are made with a command-line tool on the server (see [`deploy/README.md`](deploy/README.md)).
The management page (hub), typed messages, pins and limits are not built yet. The design is in
[`docs/superpowers/specs/2026-12-14-msgscreen-design.md`](docs/superpowers/specs/2026-12-14-msgscreen-design.md).

## What it will be

- A small server (Node, TypeScript, SQLite, one Docker container) that you can host yourself.
- A web page with three faces: the hub, a picture page for someone who cannot read yet, and a page for typed notes.
- A TRMNL recipe that polls the server and shows one message per sender.
- A language model behind any OpenAI-compatible endpoint, and optionally a speech service for a recorded voice.

It is not for urgent messages: a TRMNL fetches new content on its own schedule, so a message appears anywhere from
minutes to over an hour after it is sent.

## Credit

The idea comes from [Dagscherm](https://dagscherm.nl), a personal project that puts calm, reassuring messages on an
e-ink screen for someone with dementia. msgscreen is an independent project and is not affiliated with it.

## Licence

MIT, see [`LICENSE`](LICENSE).
