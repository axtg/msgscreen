// Serves the built Vue page (web/dist). Files are read once at startup into a map keyed by URL path, so no
// filesystem path is ever built from a request. The page's client-side routes get index.html.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

export interface WebFile {
  body: Uint8Array;
  type: string;
}

export interface WebFiles {
  index: WebFile | undefined;
  get(path: string): WebFile | undefined;
}

function walk(dir: string, root: string, out: Map<string, WebFile>): void {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return; // not built: index stays undefined
  }
  for (const name of names) {
    const abs = join(dir, name);
    const st = lstatSync(abs);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      walk(abs, root, out);
      continue;
    }
    const type = TYPES[extname(name).toLowerCase()];
    if (!st.isFile() || !type) continue;
    const rel = relative(root, abs).split(sep).join('/');
    out.set(`/${rel}`, { body: readFileSync(abs), type });
  }
}

export function loadWebFiles(dir: string): WebFiles {
  const files = new Map<string, WebFile>();
  walk(dir, dir, files);
  return { index: files.get('/index.html'), get: (path) => files.get(path) };
}

export function fileResponse(f: WebFile, method: string, immutable = false): Response {
  return new Response(method === 'HEAD' ? null : (f.body as Uint8Array<ArrayBuffer>), {
    headers: immutable
      ? { 'content-type': f.type, 'cache-control': 'public, max-age=31536000, immutable' }
      : { 'content-type': f.type },
  });
}

export function indexResponse(web: WebFiles, method: string): Response {
  if (!web.index) return new Response('Web page not built: run npm run build:web', { status: 503 });
  return fileResponse(web.index, method);
}
