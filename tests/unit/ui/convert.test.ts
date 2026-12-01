// Task 5.1: character conversion (R19.4 to R19.6). Plain examples; the table is the design's.
import { describe, expect, it } from 'vitest';
import { CHARSET_MARKS } from '../../../src/modem/tape';
import { convertChars } from '../../../src/ui/composer/convert';

const cp = (code: number): string => String.fromCodePoint(code);
const one = { allowNewline: false };
const letter = { allowNewline: true };

describe('convertChars table (R19.5)', () => {
  it.each([
    [0x00a0, 0x0020],
    [0x201a, 0x2019],
    [0x2032, 0x2019],
    [0x201e, 0x201d],
    [0x2033, 0x201d],
    [0x2012, 0x2014],
    [0x2015, 0x2014],
    [0x2010, 0x002d],
    [0x2011, 0x002d],
  ])('U+%s becomes U+%s in every field', (from, to) => {
    for (const options of [one, letter]) expect(convertChars(`a${cp(from)}b`, options)).toEqual({ text: `a${cp(to)}b`, converted: 1 });
  });

  it('counts every replacement', () => {
    expect(convertChars(`${cp(0xa0)}${cp(0x2010)}${cp(0x2033)}`, one)).toEqual({ text: ` -${cp(0x201d)}`, converted: 3 });
  });
});

describe('line endings (R19.5)', () => {
  it('turns CR LF and a lone CR into one LF in the letter, counting a pair once', () => {
    expect(convertChars('a\r\nb\rc\nd', letter)).toEqual({ text: 'a\nb\nc\nd', converted: 2 });
  });

  it('leaves a CR alone outside the letter, for the validator to flag', () => {
    expect(convertChars('a\r\nb', one)).toEqual({ text: 'a\r\nb', converted: 0 });
  });
});

describe('unchanged text (R19.4, R19.6)', () => {
  it('keeps the seven charset marks and plain text, with no conversion', () => {
    const text = `Hi ${CHARSET_MARKS.join(' ')} ok~`;
    expect(convertChars(text, one)).toEqual({ text, converted: 0 });
    expect(convertChars(`${text}\nline`, letter)).toEqual({ text: `${text}\nline`, converted: 0 });
  });

  it('leaves characters outside both the table and the charset in place', () => {
    expect(convertChars('caf\u00e9 \u{1F47B}', one)).toEqual({ text: 'caf\u00e9 \u{1F47B}', converted: 0 });
  });

  it('is idempotent', () => {
    const messy = `x${cp(0xa0)}y${cp(0x2011)}\r\n${cp(0x201a)}\r`;
    const first = convertChars(messy, letter);
    expect(convertChars(first.text, letter)).toEqual({ text: first.text, converted: 0 });
  });
});
