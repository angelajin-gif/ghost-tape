// Task 5.1: reason -> plain-language message (R19.1, R19.10, R27.4, R27.6).
import { describe, expect, it } from 'vitest';
import { encodeDate, encodeText, serializePayload, serializeWithinCap } from '../../../src/modem/tape';
import type { Payload } from '../../../src/modem/types';
import * as copy from '../../../src/ui/copy';
import { fieldLabel, messageForReason } from '../../../src/ui/composer/messages';
import { INTERNALS } from '../../support/internals';


const reasonOf = (r: { ok: boolean; reason?: string }): string => {
  if (r.ok) throw new Error('expected a failure');
  return r.reason!;
};

const tape = (over: Partial<Record<string, unknown>> = {}): Payload => ({ kind: 'tape', title: 'T', from: '', to: '', tracks: [], letter: '', ...over }) as Payload;

describe('messageForReason covers every reason pattern with real modem reasons', () => {
  const cases: [string, string, string, string][] = [
    ['newline', reasonOf(encodeText('title', 'a\nb', 40, false)), 'newlineNotAllowed', copy.validation.newlineNotAllowed],
    ['character', reasonOf(encodeText('from', '\u00e9', 24, false)), 'unsupportedChar', copy.validation.unsupportedChar(copy.compose.from)],
    ['long field', reasonOf(encodeText('title', 'x'.repeat(43), 40, false)), 'tooLong', copy.validation.tooLong(copy.compose.title, 40, 43)],
    ['long track', reasonOf(encodeText('tracks[3]', 'x'.repeat(61), 60, false)), 'tooLong', copy.validation.tooLong(copy.compose.track(4), 60, 61)],
    ['empty ghost', reasonOf(serializePayload({ kind: 'ghost', message: '' })), 'ghostEmpty', copy.validation.ghostEmpty],
    ['empty trio', reasonOf(serializePayload(tape({ title: '' }))), 'trioEmpty', copy.validation.trioEmpty],
    ['date form', reasonOf(encodeDate('31/10/2026')), 'dateBad', copy.validation.dateBad],
    ['date range', reasonOf(encodeDate('1999-01-01')), 'dateBad', copy.validation.dateBad],
    ['date calendar', reasonOf(encodeDate('2026-02-30')), 'dateBad', copy.validation.dateBad],
    ['too many tracks', reasonOf(serializePayload(tape({ tracks: Array(11).fill('a') }))), 'tooManyTracks', copy.validation.tooManyTracks],
    ['not text', reasonOf(encodeText('letter', 5 as unknown as string, 800, true)), 'generic', copy.validation.generic],
    ['doodle', reasonOf(serializePayload(tape({ doodle: {} }))), 'generic', copy.validation.generic],
    ['payload', reasonOf(serializePayload(null as unknown as Payload)), 'generic', copy.validation.generic],
    ['kind', reasonOf(serializePayload({ kind: 'x' } as unknown as Payload)), 'generic', copy.validation.generic],
    ['not a list', reasonOf(serializePayload(tape({ tracks: 'a' }))), 'generic', copy.validation.generic],
    ['sample rate', 'sample rate 8000 is not supported', 'recordFailed', copy.validation.recordFailed],
    ['unknown profile', 'unknown profile "x"', 'recordFailed', copy.validation.recordFailed],
    ['passes', 'passes must be at least 1', 'recordFailed', copy.validation.recordFailed],
    ['samples', 'track would need 99999999 samples', 'recordFailed', copy.validation.recordFailed],
  ];

  it.each(cases)('%s', (_name, reason, key, text) => {
    const m = messageForReason(reason);
    expect(m.key).toBe(key);
    expect(m.text).toBe(text);
    expect(m.text).not.toMatch(INTERNALS);
  });

  it('puts a track problem beside that track, and ghost and trio problems beside their fields', () => {
    expect(messageForReason(cases[3]![1]).field).toBe('tracks[3]');
    expect(messageForReason(cases[4]![1]).field).toBe('message');
    expect(messageForReason(cases[5]![1]).field).toBe('title');
  });
});

describe('size cap message (R27.4)', () => {
  it('states the excess and the fewest tracks to remove, naming no profile', () => {
    const tracks = ['a'.repeat(60), 'b'.repeat(60), 'c'.repeat(10)];
    const reason = reasonOf(serializeWithinCap(tape({ tracks, letter: 'z'.repeat(800) }), 900, 'standard'));
    const size = Number(/size (\d+)/.exec(reason)![1]);
    const excess = size - 900;
    const m = messageForReason(reason, { tracks });
    expect(m.key).toBe('tooLongForCarrier');
    expect(m.field).toBe('rec');
    // 61 bytes per long track: one removal saves 61, two save 122.
    expect(m.text).toBe(copy.validation.tooLongForCarrier(excess, excess <= 61 ? 1 : 2));
    expect(m.text).not.toMatch(INTERNALS);
  });

  it('omits the track hint when no number of tracks is enough or none are known', () => {
    const reason = 'encoded size 1500 bytes exceeds the 1024-byte cap of the standard profile';
    expect(messageForReason(reason).text).toBe(copy.validation.tooLongForCarrier(476));
    expect(messageForReason(reason, { tracks: ['a'] }).text).toBe(copy.validation.tooLongForCarrier(476));
  });
});

describe('fallbacks and labels (R19.10)', () => {
  it('gives the generic message beside REC for an unknown reason', () => {
    for (const reason of ['', 'something new', 'x: y: z']) {
      expect(messageForReason(reason)).toEqual({ field: 'rec', key: 'generic', text: copy.validation.generic });
    }
  });

  it('labels fields, with tracks counted from 1 and a neutral label for unknown names', () => {
    expect(fieldLabel('tracks[0]')).toBe(copy.compose.track(1));
    expect(fieldLabel('tracks[9]')).toBe(copy.compose.track(10));
    expect(fieldLabel('letter')).toBe(copy.compose.letter);
    expect(fieldLabel('message')).toBe(copy.broadcast.messageLabel);
    expect(fieldLabel('nonsense')).toBe(copy.validation.thisField);
  });
});
