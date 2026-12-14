import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('needs APP_SECRET of 32+ characters', () => {
    expect(() => loadConfig({ APP_SECRET: 'short' })).toThrow(/APP_SECRET/);
  });
  it('gives llm null when no LLM variables are set', () => {
    expect(loadConfig({ APP_SECRET: 'x'.repeat(32) }).llm).toBeNull();
  });
  it('rejects a partial LLM configuration', () => {
    expect(() => loadConfig({ APP_SECRET: 'x'.repeat(32), LLM_BASE_URL: 'https://e.test/v1' })).toThrow(/LLM_/);
  });
  it('accepts MODEL_CALLS_PER_DAY=0, which stops all model calls, and defaults to 1000', () => {
    expect(loadConfig({ APP_SECRET: 'x'.repeat(32), MODEL_CALLS_PER_DAY: '0' }).modelCallsPerDay).toBe(0);
    expect(loadConfig({ APP_SECRET: 'x'.repeat(32) }).modelCallsPerDay).toBe(1000);
  });
  it('requires BASE_URL in production', () => {
    expect(() => loadConfig({ APP_SECRET: 'x'.repeat(32), NODE_ENV: 'production' })).toThrow(/BASE_URL/);
  });
});
