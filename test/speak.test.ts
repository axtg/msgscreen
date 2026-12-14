import { describe, expect, it } from 'vitest';
import { speechErrorEnd, speechGuardMs } from '../web/src/speak.js';

describe('speechGuardMs', () => {
  it('gives 3 s plus 120 ms per character, at most 20 s', () => {
    expect(speechGuardMs('')).toBe(3000);
    expect(speechGuardMs('Ik denk aan je.')).toBe(4800);
    expect(speechGuardMs('x'.repeat(200))).toBe(20000);
  });
});

describe('speechErrorEnd', () => {
  it('treats interrupted and canceled as replaced, never as heard', () => {
    expect(speechErrorEnd('interrupted')).toBe('superseded');
    expect(speechErrorEnd('canceled')).toBe('superseded');
  });
  it('treats other errors as failures', () => {
    expect(speechErrorEnd('synthesis-failed')).toBeNull();
    expect(speechErrorEnd('not-allowed')).toBeNull();
  });
});
