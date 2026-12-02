// Task 5.4: the downloaded file's name (R25.3, R25.4).
import { describe, expect, it } from 'vitest';
import { DEFAULT_WAV_NAME, wavFileName } from '../../../src/ui/composer/fileName';

describe('wavFileName', () => {
  it('turns every other character into a hyphen and adds .wav', () => {
    expect(wavFileName('A tape from the other side')).toBe('A-tape-from-the-other-side.wav');
    expect(wavFileName('Ça va?')).toBe('-a-va-.wav');
  });

  it('counts an emoji as one character', () => {
    expect(wavFileName('hi \u{1F600}')).toBe('hi--.wav');
  });

  it('cuts the base name to 40 characters', () => {
    const name = wavFileName('a'.repeat(60));
    expect(name).toBe(`${'a'.repeat(40)}.wav`);
  });

  it('falls back to the default when no letter or digit remains', () => {
    expect(wavFileName('')).toBe(DEFAULT_WAV_NAME);
    expect(wavFileName('  ?!  ')).toBe(DEFAULT_WAV_NAME);
    expect(wavFileName('---')).toBe(DEFAULT_WAV_NAME);
    expect(DEFAULT_WAV_NAME).toBe('ghost-tape.wav');
  });

  it('keeps digits and always matches the allowed pattern', () => {
    expect(wavFileName('Mix 2026')).toBe('Mix-2026.wav');
    for (const title of ['', 'x', 'a/b\\c', '\u{1F600}'.repeat(50), 'z'.repeat(41)]) {
      expect(wavFileName(title)).toMatch(/^[A-Za-z0-9-]{1,40}\.wav$/);
    }
  });
});
