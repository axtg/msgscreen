// Shared by the e2e server and the spec. The root is a fixed temp dir, wiped on every server start.
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(tmpdir(), 'msgscreen-e2e');
const port = 3200;

export const E2E = {
  root,
  port,
  base: `http://localhost:${port}`,
  /** Written by the e2e server once the screen and sender exist. */
  linksFile: join(root, 'links.json'),
};

export interface E2eLinks {
  sendLink: string;
  readKey: string;
  stubModelUrl: string;
}

export function readLinks(): E2eLinks {
  return JSON.parse(readFileSync(E2E.linksFile, 'utf8')) as E2eLinks;
}
