// Draft validation (R19): pre-checks in the design order, all field errors at once, then the
// modem as the backstop. Pure; every message text comes from copy.ts through messages.ts.
import { CHARSET_CHARACTERS, encodeDate, LIMITS, serializeWithinCap } from '../../modem/tape';
import { capBytes, carrierProfile, type Carrier } from '../carriers';
import * as copy from '../copy';
import { draftToPayload, type Draft } from './draft';
import { fieldLabel, messageForReason, type MessageKey } from './messages';

/** A half-open range of UTF-16 indexes in a field's text, for highlighting on the card. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

export interface FieldMessage {
  /** Modem field name ("title", "tracks[3]", "letter", "date", "tracks") or "rec". */
  readonly field: string;
  readonly key: MessageKey | 'converted';
  readonly text: string;
  /** Characters to highlight (unsupported characters, newlines outside the letter). */
  readonly ranges: readonly TextRange[];
}

export interface Counter {
  readonly field: string;
  readonly length: number;
  readonly limit: number;
  readonly over: boolean;
  /** "N of limit" */
  readonly text: string;
}

export interface ValidationReport {
  readonly errors: readonly FieldMessage[];
  /** Conversion notices; not errors, they never disable REC (R19.11). */
  readonly notices: readonly FieldMessage[];
  readonly counters: readonly Counter[];
  readonly canRecord: boolean;
}

const ALLOWED: ReadonlySet<string> = new Set(CHARSET_CHARACTERS);
const NEWLINE = '\n';

interface FieldValue {
  readonly field: string;
  readonly text: string;
  readonly limit: number;
  readonly isLetter: boolean;
}

function fieldsOf(draft: Draft): FieldValue[] {
  return [
    { field: 'title', text: draft.title, limit: LIMITS.title, isLetter: false },
    { field: 'from', text: draft.from, limit: LIMITS.from, isLetter: false },
    { field: 'to', text: draft.to, limit: LIMITS.to, isLetter: false },
    ...draft.tracks.map((text, i) => ({ field: `tracks[${i}]`, text, limit: LIMITS.track, isLetter: false })),
    { field: 'letter', text: draft.letter, limit: LIMITS.letter, isLetter: true },
  ];
}

/** Length in characters as the modem counts them: one per code point, a newline is one. */
const lengthOf = (text: string): number => [...text].length;

function rangesWhere(text: string, test: (ch: string) => boolean): { ranges: TextRange[]; first: string } {
  const ranges: TextRange[] = [];
  let first = '';
  let at = 0;
  for (const ch of text) {
    if (test(ch)) {
      if (ranges.length === 0) first = ch;
      ranges.push({ start: at, end: at + ch.length });
    }
    at += ch.length;
  }
  return { ranges, first };
}

/**
 * `converted` carries the per-field counts from convertChars so the report can hold the notices;
 * the validator itself never converts anything.
 */
export function validateDraft(draft: Draft, carrier: Carrier, converted: Readonly<Record<string, number>> = {}): ValidationReport {
  const fields = fieldsOf(draft);
  const errors: FieldMessage[] = [];
  const add = (field: string, key: MessageKey, text: string, ranges: readonly TextRange[] = []): void => {
    errors.push({ field, key, text, ranges });
  };

  const counters: Counter[] = fields.map((f) => {
    const length = lengthOf(f.text);
    return { field: f.field, length, limit: f.limit, over: length > f.limit, text: copy.compose.counter(length, f.limit) };
  });

  // 1. Length [R19.2]
  for (const c of counters) if (c.over) add(c.field, 'tooLong', copy.validation.tooLong(fieldLabel(c.field), c.limit, c.length));

  // 2. Characters outside the charset, newline aside [R19.3]
  for (const f of fields) {
    const found = rangesWhere(f.text, (ch) => !ALLOWED.has(ch) && ch !== NEWLINE);
    if (found.ranges.length > 0) {
      add(f.field, 'unsupportedChar', copy.validation.unsupportedCharQuoted(fieldLabel(f.field), found.first, found.ranges.length), found.ranges);
    }
  }

  // 3. Newline outside the letter [R19.15]
  for (const f of fields) {
    if (f.isLetter) continue;
    const found = rangesWhere(f.text, (ch) => ch === NEWLINE);
    if (found.ranges.length > 0) add(f.field, 'newlineNotAllowed', copy.validation.newlineNotAllowed, found.ranges);
  }

  // 4. Date [R19.8]; the modem's own rule, so the range and the calendar stay in step.
  if (draft.date !== '' && !encodeDate(draft.date).ok) add('date', 'dateBad', copy.validation.dateBad);

  // 5. Title, from and to all empty [R19.7]
  if (draft.title === '' && draft.from === '' && draft.to === '') add('title', 'trioEmpty', copy.validation.trioEmpty);

  // 6. Track count (the add control is disabled at the limit; this is the guard)
  if (draft.tracks.length > LIMITS.trackCount) add('tracks', 'tooManyTracks', copy.validation.tooManyTracks);

  // Backstop: anything the pre-checks missed, and the size cap [R19.9, R27.4]. The modem's reason
  // is mapped and discarded; its text is never shown.
  if (errors.length === 0) {
    const result = serializeWithinCap(draftToPayload(draft), capBytes(carrier), carrierProfile(carrier));
    if (!result.ok) {
      const m = messageForReason(result.reason, { tracks: draft.tracks });
      add(m.field, m.key, m.text);
    }
  }

  const notices: FieldMessage[] = Object.entries(converted)
    .filter(([, n]) => n > 0)
    .map(([field, n]) => ({ field, key: 'converted' as const, text: copy.compose.converted(n), ranges: [] }));

  return { errors, notices, counters, canRecord: errors.length === 0 };
}
