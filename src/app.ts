import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { Config } from './config.js';
import { extname } from 'node:path';
import { openDatabases, type Database } from './db.js';
import { openAiCompatible } from './llm.js';
import { Publisher } from './publish.js';
import { Sentences } from './sentences.js';
import { screenApi } from './screen-api.js';
import { sendApi } from './send-api.js';
import { Tokens } from './tokens.js';
import { fileResponse, indexResponse, loadWebFiles } from './webapp.js';

/** Collaborators of the app; any left out are built from the config (tests inject their own). Later tasks add to it. */
export interface AppDeps {
  clock: () => Date;
  settings: Database;
  content: Database;
  tokens: Tokens;
  sentences: Sentences;
  publisher: Publisher;
}

export interface AppBundle extends AppDeps {
  app: Hono;
  /** Closes the databases; index.ts calls it on shutdown. */
  close(): void;
}

export function createApp(config: Config, deps: Partial<AppDeps> = {}): AppBundle {
  const clock = deps.clock ?? (() => new Date());
  // Tests may hand in their own databases (and then close them); otherwise the app opens and owns them.
  const owned = deps.settings && deps.content ? null : openDatabases(config.dataDir);
  const settings = deps.settings ?? owned!.settings;
  const content = deps.content ?? owned!.content;
  const tokens = deps.tokens ?? new Tokens(settings, config.appSecret);
  const sentences =
    deps.sentences ??
    new Sentences({
      content,
      llm: config.llm ? openAiCompatible(config.llm) : null,
      model: config.llm?.model ?? '',
      modelCallsPerDay: config.modelCallsPerDay,
      now: clock,
    });
  const publisher = deps.publisher ?? new Publisher({ settings, content, sentences, now: clock });
  const web = loadWebFiles(config.webDir);
  const app = new Hono();

  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        // The built Vue page: its own scripts and stylesheets only (no inline code, no eval), fetches to itself.
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        // data: for daisyUI's CSS mask/background SVGs; images only, never scripts.
        imgSrc: ["'self'", 'data:'],
        // manifest-src data: is needed by the real send page: it builds its home-screen manifest (name and icon) as
        // a data: URL. Only blob: here and media-src exist for the phone probe (deleted in slice 4).
        manifestSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ['data:', 'blob:'],
        connectSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
      referrerPolicy: 'no-referrer',
      xContentTypeOptions: true,
      strictTransportSecurity: false, // set by Caddy
    }),
  );
  // Everything is no-store unless a handler already chose otherwise: only real files under /assets/ (Vite's hashed
  // names, which change with their content) are cached. Set after the handler so errors are covered too.
  app.use('*', async (c, next) => {
    await next();
    if (!c.res.headers.has('cache-control')) c.res.headers.set('cache-control', 'no-store');
  });

  // One answer for anything that throws. The log line names no request data: messages, tokens and pictures stay out.
  app.onError((_err, c) => {
    console.error(`request failed: ${c.req.method} ${c.req.routePath}`);
    return c.json({ error: 'internal' }, 500);
  });

  app.get('/healthz', (c) => c.text('ok'));

  app.route('/api/screen', screenApi({ settings, content, tokens, clock }));
  app.route('/api/send', sendApi({ settings, tokens, sentences, publisher }));

  // Unknown API paths are JSON, never the page shell.
  app.all('/api/*', (c) => c.json({ error: 'not_found' }, 404));

  // Phone probe (deleted in slice 4): the path variant, to compare with the fragment variant. A name is lowercase
  // letters, digits and dashes only; anything else is a 404, not the page shell.
  const probeName = (name: string | undefined) => (name !== undefined && /^[a-z0-9-]{1,32}$/.test(name) ? name : null);
  app.get('/probe/p/:name/manifest.webmanifest', (c) => {
    const name = probeName(c.req.param('name'));
    if (!name) return c.text('Not found', 404);
    const start = `/probe/p/${name}`;
    const icons = [{ src: `${start}/icon.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }];
    return c.body(JSON.stringify({ name, short_name: name, start_url: start, id: start, scope: start, display: 'standalone', icons }), 200, {
      'content-type': 'application/manifest+json',
    });
  });
  // The server cannot draw an emoji to PNG, so the path variant's icon is an SVG with the emoji as text.
  const PROBE_EMOJI: Record<string, string> = { unicorn: '\u{1F984}', rainbow: '\u{1F308}' };
  app.get('/probe/p/:name/icon.svg', (c) => {
    const name = probeName(c.req.param('name'));
    if (!name) return c.text('Not found', 404);
    const emoji = PROBE_EMOJI[name];
    const mark = emoji
      ? `<text x="50" y="54" font-size="62" text-anchor="middle" dominant-baseline="middle">${emoji}</text>`
      : '<circle cx="50" cy="50" r="30" fill="#444"/>';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#f8f4ee"/>${mark}</svg>`;
    return c.body(svg, 200, { 'content-type': 'image/svg+xml' });
  });
  app.get('/probe/p/:name', (c) => (probeName(c.req.param('name')) ? indexResponse(web, c.req.method) : c.text('Not found', 404)));

  // The Vue page: built files, and index.html for client-side routes (paths without a file extension).
  app.get('*', (c) => {
    const path = c.req.path;
    if (extname(path) === '') return indexResponse(web, c.req.method);
    const file = web.get(path);
    if (!file || path === '/index.html') return c.text('Not found', 404);
    return fileResponse(file, c.req.method, path.startsWith('/assets/'));
  });

  return { app, clock, settings, content, tokens, sentences, publisher, close: () => owned?.close() };
}
