// Task 5.1: draft validation (R19.1 to R19.3, R19.5, R19.7 to R19.11, R19.15, R27.4, R27.6).
import { describe, expect, it } from 'vitest';
import { serializeWithinCap } from '../../../src/modem/tape';
import { capBytes, carrierProfile } from '../../../src/ui/carriers';
import { draftToPayload, EMPTY_DRAFT, type Draft } from '../../../src/ui/composer/draft';
import { validateDraft } from '../../../src/ui/composer/validate';
import * as copy from '../../../src/ui/copy';
import { INTERNALS } from '../../support/internals';

const draft = (over: Partial<Draft> = {}): Draft => ({ ...EMPTY_DRAFT, title: 'A tape', ...over });
const keys = (d: Draft): string[] => validateDraft(d, 'link').errors.map((e) => `${e.field}:${e.key}`);

const drafts: Draft[] = [
  draft(),
  draft({ title: '', from: 'Me' }),
  draft({ title: '', from: '', to: '' }),
  draft({ title: 'x'.repeat(41) }),
  draft({ from: 'y'.repeat(25), to: 'z'.repeat(25) }),
  draft({ date: '2026-10-31' }),
  draft({ date: '2256-01-01' }),
  draft({ date: '1999-12-31' }),
  draft({ date: '2025-02-29' }),
  draft({ date: 'tomorrow' }),
  draft({ tracks: Array(11).fill('t') }),
  draft({ tracks: ['ok', 'x'.repeat(61)] }),
  draft({ tracks: ['line\nbreak'] }),
  draft({ title: 'new\nline' }),
  draft({ letter: 'line one\nline two' }),
  draft({ letter: 'caf\u00e9 \u{1F47B}' }),
  draft({ letter: 'a\r\nb' }),
  draft({ letter: 'q'.repeat(801) }),
  draft({ letter: 'q'.repeat(800), tracks: Array(10).fill('t'.repeat(60)) }),
  draft({ letter: 'q'.repeat(800), tracks: ['t'.repeat(60), 't'.repeat(60)] }),
];

describe('errors are empty exactly when the modem accepts the tape within the cap (R19.1, R19.9)', () => {
  it.each(drafts.map((d, i) => [i, d] as const))('draft %i', (_i, d) => {
    const accepted = serializeWithinCap(draftToPayload(d), capBytes('link'), carrierProfile('link')).ok;
    const report = validateDraft(d, 'link');
    expect(report.errors.length === 0).toBe(accepted);
    expect(report.canRecord).toBe(accepted); // REC is disabled iff there are errors (R19.11)
  });

  it('shows no modem internals in any message, for every draft', () => {
    for (const d of drafts) for (const e of validateDraft(d, 'link').errors) expect(e.text, e.text).not.toMatch(INTERNALS);
  });
});

describe('pre-checks', () => {
  it('reports every field error at once, with counters "N of limit" (R19.2)', () => {
    const report = validateDraft(draft({ title: 'x'.repeat(43), from: 'y'.repeat(30), letter: 'q'.repeat(801) }), 'link');
    expect(report.errors.map((e) => e.field)).toEqual(['title', 'from', 'letter']);
    expect(report.errors[0]!.text).toBe(copy.validation.tooLong(copy.compose.title, 40, 43));
    expect(report.counters.find((c) => c.field === 'title')).toMatchObject({ length: 43, limit: 40, over: true, text: copy.compose.counter(43, 40) });
    expect(report.counters.find((c) => c.field === 'to')).toMatchObject({ over: false });
  });

  it('counts a newline in the letter as one character and a code point as one (R19.2)', () => {
    const report = validateDraft(draft({ letter: 'a\nb' }), 'link');
    expect(report.counters.find((c) => c.field === 'letter')!.length).toBe(3);
    expect(validateDraft(draft({ title: '\u{1F47B}'.repeat(2) }), 'link').counters[0]!.length).toBe(2);
  });

  it('highlights every unsupported character, quotes the first and counts them, keeping the text (R19.3)', () => {
    const d = draft({ letter: 'a\u00e9b\u{1F47B}c\u00e9' });
    const [e] = validateDraft(d, 'link').errors;
    expect(e).toMatchObject({ field: 'letter', key: 'unsupportedChar' });
    expect(e!.text).toBe(copy.validation.unsupportedCharQuoted(copy.compose.letter, '\u00e9', 3));
    expect(e!.ranges).toEqual([
      { start: 1, end: 2 },
      { start: 3, end: 5 }, // an emoji is two UTF-16 units
      { start: 6, end: 7 },
    ]);
  });

  it('accepts the seven marks and a newline in the letter with no message (R19.4)', () => {
    expect(keys(draft({ letter: 'x \u2018 \u2019 \u201C \u201D \u2014 \u2026 \u2013\ny' }))).toEqual([]);
  });

  it('flags a newline outside the letter and highlights it (R19.15)', () => {
    const [e] = validateDraft(draft({ title: 'a\nb' }), 'link').errors;
    expect(e).toMatchObject({ field: 'title', key: 'newlineNotAllowed', text: copy.validation.newlineNotAllowed });
    expect(e!.ranges).toEqual([{ start: 1, end: 2 }]);
  });

  it('asks for a title, from or to when all three are empty (R19.7)', () => {
    expect(validateDraft(draft({ title: '' }), 'link').errors).toMatchObject([{ field: 'title', key: 'trioEmpty', text: copy.validation.trioEmpty }]);
    expect(keys(draft({ title: '', to: 'You' }))).toEqual([]);
  });

  it('checks the date range and calendar, and leaves an empty date alone (R19.8)', () => {
    for (const date of ['2000-01-01', '2255-12-31', '2024-02-29', '']) expect(keys(draft({ date })), date).toEqual([]);
    for (const date of ['1999-12-31', '2256-01-01', '2025-02-29', '2026-13-01', '2026-1-1', 'x']) {
      expect(keys(draft({ date })), date).toEqual(['date:dateBad']);
    }
  });

  it('names the track by number (R19.1)', () => {
    const [e] = validateDraft(draft({ tracks: ['a', 'b', 'x'.repeat(61)] }), 'link').errors;
    expect(e!.text).toBe(copy.validation.tooLong(copy.compose.track(3), 60, 61));
  });
});

describe('size cap through the Carrier table (R19.9, R27.4, R27.6)', () => {
  const big = draft({ letter: 'q'.repeat(800), tracks: Array(10).fill('t'.repeat(60)) }); // 1 + 2 + ... about 1500 bytes

  it('refuses a tape over the cap with the excess and a track count, beside REC', () => {
    const [e] = validateDraft(big, 'link').errors;
    expect(e).toMatchObject({ field: 'rec', key: 'tooLongForCarrier' });
    expect(e!.text).toMatch(/too long.*remove \d+ tracks?/);
    expect(e!.text).not.toMatch(INTERNALS);
  });

  it('uses the cap of the Carrier asked for', () => {
    const forBroadcast = validateDraft(draft({ letter: 'q'.repeat(300) }), 'broadcast').errors;
    expect(forBroadcast.map((e) => e.key)).toEqual(['tooLongForCarrier']);
    expect(keys(draft({ letter: 'q'.repeat(300) }))).toEqual([]);
  });
});

describe('conversion notices (R19.5, R19.11)', () => {
  it('are reported but never disable REC', () => {
    const report = validateDraft(draft(), 'link', { title: 2, letter: 0 });
    expect(report.notices).toEqual([{ field: 'title', key: 'converted', text: copy.compose.converted(2), ranges: [] }]);
    expect(report.canRecord).toBe(true);
  });
});
