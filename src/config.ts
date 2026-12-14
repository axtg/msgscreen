import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * The directory holding this package's package.json, found by walking up from `from`. Works the same whether this
 * module runs from `src/` (tsx) or compiled from `dist/src/` (node).
 */
export function packageRoot(from: string = dirname(fileURLToPath(import.meta.url))): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const pkg = join(dir, 'package.json');
    if (existsSync(pkg)) {
      try {
        if ((JSON.parse(readFileSync(pkg, 'utf8')) as { name?: unknown }).name === 'msgscreen') return dir;
      } catch {
        // not ours; keep walking
      }
    }
    if (dirname(dir) === dir) throw new Error(`package root of msgscreen not found above ${from}`);
  }
}

/** The built web page (`npm run build:web`). Only looked up when WEB_DIR is not set; tests pass a stub. */
export function defaultWebDir(): string {
  return join(packageRoot(), 'web', 'dist');
}

export interface Config {
  dataDir: string;
  baseUrl: string;
  /** Bind address. 127.0.0.1 locally; in Docker HOST=0.0.0.0 (no published port; the proxy reaches it over its network). */
  host: string;
  port: number;
  /** Directory with the built Vue page (index.html + assets/). */
  webDir: string;
  appSecret: string;
  /** The language model endpoint; null when no LLM variables are set. */
  llm: { baseUrl: string; apiKey: string; model: string } | null;
  modelCallsPerDay: number;
}

const schema = z.object({
  DATA_DIR: z.string().min(1).default('./data'),
  BASE_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  WEB_DIR: z.string().min(1).optional(),
  APP_SECRET: z.string().min(32, 'APP_SECRET must be at least 32 characters'),
  LLM_BASE_URL: z.url({ protocol: /^https?$/ }).optional(),
  LLM_API_KEY: z.string().min(1).optional(),
  LLM_MODEL: z.string().min(1).optional(),
  MODEL_CALLS_PER_DAY: z.coerce.number().int().min(0).default(1000),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Empty strings (e.g. `PORT=` in an env file) count as unset, so defaults apply.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v.trim() !== ''));
  // In production there is no localhost default: links are built from BASE_URL.
  if (cleaned.NODE_ENV === 'production' && cleaned.BASE_URL === undefined) {
    throw new Error('BASE_URL must be set when NODE_ENV=production');
  }
  const e = schema.parse(cleaned);
  const llmVars = [e.LLM_BASE_URL, e.LLM_API_KEY, e.LLM_MODEL];
  const llmSet = llmVars.filter((v) => v !== undefined).length;
  if (llmSet !== 0 && llmSet !== 3) {
    throw new Error('LLM_BASE_URL, LLM_API_KEY and LLM_MODEL must be set together or not at all');
  }
  return {
    dataDir: e.DATA_DIR,
    baseUrl: e.BASE_URL.replace(/\/+$/, ''),
    host: e.HOST,
    port: e.PORT,
    webDir: e.WEB_DIR ?? defaultWebDir(),
    appSecret: e.APP_SECRET,
    llm: llmSet === 3 ? { baseUrl: e.LLM_BASE_URL!, apiKey: e.LLM_API_KEY!, model: e.LLM_MODEL! } : null,
    modelCallsPerDay: e.MODEL_CALLS_PER_DAY,
  };
}
