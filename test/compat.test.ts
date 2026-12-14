import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomId, timeoutSignal } from '../web/src/compat.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** Runs fn with obj[key] hidden, as on a browser that lacks it. */
function without<T>(obj: object, key: string, fn: () => T): T {
  const own = Object.getOwnPropertyDescriptor(obj, key);
  Object.defineProperty(obj, key, { value: undefined, configurable: true, writable: true });
  try {
    return fn();
  } finally {
    if (own) Object.defineProperty(obj, key, own);
    else delete (obj as Record<string, unknown>)[key];
  }
}

describe('timeoutSignal', () => {
  it('uses AbortSignal.timeout when it exists', () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    timeoutSignal(1000);
    expect(spy).toHaveBeenCalledWith(1000);
  });
  it('aborts after the time without AbortSignal.timeout, as on older iOS', () => {
    vi.useFakeTimers();
    const signal = without(AbortSignal, 'timeout', () => timeoutSignal(1000));
    vi.advanceTimersByTime(999);
    expect(signal.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal.aborted).toBe(true);
  });
});

describe('randomId', () => {
  const ACCEPTED = /^[A-Za-z0-9_-]{8,64}$/; // the server's clientId rule
  it('uses crypto.randomUUID when it exists', () => {
    expect(randomId()).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('builds 16 random bytes as hex without crypto.randomUUID', () => {
    const [a, b] = without(crypto, 'randomUUID', () => [randomId(), randomId()]);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).toMatch(ACCEPTED);
    expect(b).not.toBe(a);
  });
});
