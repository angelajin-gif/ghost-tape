// Task 6.3: pass counter from the audio clock. Validates: Requirements 28.3, 28.6
import { describe, expect, it } from 'vitest';
import { passIndexAt, passPeriodSec } from '../../../src/ui/passClock';

describe('passPeriodSec', () => {
  it('is the pass plus one second of silence', () => {
    expect(passPeriodSec(48000 * 5, 48000, 1)).toBe(6);
    expect(passPeriodSec(44100 * 2, 44100, 1)).toBe(3);
  });
});

describe('passIndexAt', () => {
  it('is 0 before the first pass, 1 at its start, and rises by 1 at each period', () => {
    expect(passIndexAt(10, 6, 9.99)).toBe(0);
    expect(passIndexAt(10, 6, 10)).toBe(1);
    expect(passIndexAt(10, 6, 15.99)).toBe(1);
    expect(passIndexAt(10, 6, 16)).toBe(2);
    expect(passIndexAt(10, 6, 10 + 6 * 41 + 1)).toBe(42);
  });

  it('never counts with a bad period', () => {
    expect(passIndexAt(0, 0, 5)).toBe(0);
    expect(passIndexAt(0, Number.NaN, 5)).toBe(0);
  });
});
