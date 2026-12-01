// Modem reason -> plain-language message (R19.10). The one place that reads reason text; the text
// itself is never shown. Patterns follow the reasons written in src/modem/tape.ts.
import * as copy from '../copy';

export type MessageKey =
  | 'newlineNotAllowed'
  | 'unsupportedChar'
  | 'tooLong'
  | 'ghostEmpty'
  | 'trioEmpty'
  | 'dateBad'
  | 'tooManyTracks'
  | 'tooLongForCarrier'
  | 'generic'
  | 'recordFailed';

export interface ReasonMessage {
  /** Modem field name ("title", "tracks[3]", "letter", ...), or "rec" when no field is identifiable. */
  readonly field: string;
  readonly key: MessageKey;
  readonly text: string;
}

export interface ReasonContext {
  /** Needed only to say how many tracks to remove when the tape is too long. */
  readonly tracks?: readonly string[];
}

export const REC_FIELD = 'rec';

/** "tracks[3]" becomes "Track 4"; names the mapping does not know become a neutral label. */
export function fieldLabel(field: string): string {
  const track = /^tracks\[(\d+)\]$/.exec(field);
  if (track) return copy.compose.track(Number(track[1]) + 1);
  switch (field) {
    case 'title':
      return copy.compose.title;
    case 'from':
      return copy.compose.from;
    case 'to':
      return copy.compose.to;
    case 'date':
      return copy.compose.date;
    case 'letter':
      return copy.compose.letter;
    case 'tracks':
      return copy.compose.tracks;
    case 'message':
      return copy.broadcast.messageLabel;
    default:
      return copy.validation.thisField;
  }
}

/** Fewest tracks whose removal saves at least `excess` bytes (each track costs its length plus one). */
function tracksToRemove(excess: number, tracks: readonly string[] | undefined): number | undefined {
  if (tracks === undefined) return undefined;
  const costs = tracks.map((t) => [...t].length + 1).sort((a, b) => b - a);
  let saved = 0;
  for (let k = 0; k < costs.length; k++) {
    saved += costs[k]!;
    if (saved >= excess) return k + 1;
  }
  return undefined;
}

const made = (field: string, key: MessageKey, text: string): ReasonMessage => ({ field, key, text });

const RECORD_FAILED: readonly RegExp[] = [/^sample rate /, /^unknown profile /, /^passes must /, /would need \d+ samples/];
const GENERIC_FIELDS: readonly (readonly [RegExp, string])[] = [
  [/^tracks: must be a list/, 'tracks'],
  [/^doodle: /, REC_FIELD],
  [/^payload: /, REC_FIELD],
  [/^kind: /, REC_FIELD],
];

/** Total: any string gives a message. Unknown reasons get the generic message beside REC. */
export function messageForReason(reason: string, context: ReasonContext = {}): ReasonMessage {
  let m = /^(.+): newline is only allowed in the letter$/.exec(reason);
  if (m) return made(m[1]!, 'newlineNotAllowed', copy.validation.newlineNotAllowed);
  m = /^(.+): character U\+[0-9A-F]+ is not in the Ghost Tape charset$/.exec(reason);
  if (m) return made(m[1]!, 'unsupportedChar', copy.validation.unsupportedChar(fieldLabel(m[1]!)));
  m = /^(.+): (\d+) characters, maximum (\d+)$/.exec(reason);
  if (m) return made(m[1]!, 'tooLong', copy.validation.tooLong(fieldLabel(m[1]!), Number(m[3]), Number(m[2])));
  if (/^message: must not be empty$/.test(reason)) return made('message', 'ghostEmpty', copy.validation.ghostEmpty);
  if (/^title, from and to: /.test(reason)) return made('title', 'trioEmpty', copy.validation.trioEmpty);
  if (/^date: .*(not in the form|outside|not a real calendar date)/.test(reason) || /^date: must be text/.test(reason)) {
    return made('date', 'dateBad', copy.validation.dateBad);
  }
  if (/^tracks: \d+ tracks, maximum 10$/.test(reason)) return made('tracks', 'tooManyTracks', copy.validation.tooManyTracks);
  m = /^encoded size (\d+) bytes exceeds the (\d+)-byte cap of the .+ profile$/.exec(reason);
  if (m) {
    const excess = Number(m[1]) - Number(m[2]);
    return made(REC_FIELD, 'tooLongForCarrier', copy.validation.tooLongForCarrier(excess, tracksToRemove(excess, context.tracks)));
  }
  m = /^(.+): must be text$/.exec(reason);
  if (m) return made(m[1]!, 'generic', copy.validation.generic);
  for (const [re, field] of GENERIC_FIELDS) if (re.test(reason)) return made(field, 'generic', copy.validation.generic);
  if (RECORD_FAILED.some((re) => re.test(reason))) return made(REC_FIELD, 'recordFailed', copy.validation.recordFailed);
  return made(REC_FIELD, 'generic', copy.validation.generic);
}
