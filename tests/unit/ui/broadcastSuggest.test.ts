// Task 5.1: the broadcast suggestion (R26.2 to R26.4).
import { describe, expect, it } from 'vitest';
import { encodeText, LIMITS } from '../../../src/modem/tape';
import { suggestBroadcast } from '../../../src/ui/composer/broadcastSuggest';

const fits = (text: string): boolean => encodeText('message', text, LIMITS.ghostMessageMax, false).ok;

describe('suggestBroadcast', () => {
  it('uses a short letter whole, with newlines as single spaces', () => {
    expect(suggestBroadcast('Hello\nthere', 'Title')).toEqual({ text: 'Hello there', truncated: false });
  });

  it('falls back to the title when the letter is empty or blank', () => {
    expect(suggestBroadcast('', 'My title').text).toBe('My title');
    expect(suggestBroadcast('  \n ', 'My title').text).toBe('My title');
  });

  it('cuts a long letter at the last word boundary within 140 characters', () => {
    const letter = Array.from({ length: 60 }, (_, i) => `w${i}`).join(' ');
    const r = suggestBroadcast(letter, '');
    expect(r.truncated).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(140);
    expect(r.text).not.toMatch(/[\r\n]/);
    expect(letter.startsWith(r.text)).toBe(true);
    expect(letter[r.text.length]).toBe(' '); // a whole word was kept
    expect(fits(r.text)).toBe(true);
  });

  it('keeps a text of exactly 140 characters whole', () => {
    const text = 'a'.repeat(70) + ' ' + 'b'.repeat(69);
    expect(suggestBroadcast(text, '')).toEqual({ text, truncated: false });
  });

  it('cuts a first word longer than 140 at exactly 140', () => {
    const r = suggestBroadcast('x'.repeat(200), '');
    expect(r.text).toBe('x'.repeat(140));
    expect(r.truncated).toBe(true);
  });

  it('suggests nothing when the result has a character outside the charset', () => {
    expect(suggestBroadcast('caf\u00e9 time', '').text).toBe('');
    expect(suggestBroadcast('', '').text).toBe('');
  });

  it('keeps the charset marks', () => {
    const text = 'Look \u2014 \u201Cghost\u201D\u2026';
    expect(suggestBroadcast(text, '').text).toBe(text);
    expect(fits(text)).toBe(true);
  });
});
