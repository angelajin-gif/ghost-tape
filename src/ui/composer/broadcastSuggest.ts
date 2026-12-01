// The message suggested to the Broadcaster from a tape's letter or title (R26.2 to R26.4). Pure.
import { CHARSET_CHARACTERS, LIMITS } from '../../modem/tape';

const ALLOWED: ReadonlySet<string> = new Set(CHARSET_CHARACTERS);

export interface BroadcastSuggestion {
  /** At most 140 characters, one line, all in the charset; '' when nothing usable can be suggested. */
  readonly text: string;
  /** The source is longer than a broadcast, so only its beginning fits (R26.4). */
  readonly truncated: boolean;
}

export function suggestBroadcast(letter: string, title: string): BroadcastSuggestion {
  const max = LIMITS.ghostMessageMax;
  const source = letter.trim() !== '' ? letter : title;
  const flat = source.replaceAll('\n', ' ');
  let result = flat;
  if (flat.length > max) {
    // The last space at index <= max keeps the cut on a word boundary; with no space the first
    // word alone is too long and is cut hard.
    const i = flat.slice(0, max + 1).lastIndexOf(' ');
    result = i > 0 ? flat.slice(0, i).trimEnd() : flat.slice(0, max);
  }
  // The Broadcaster opens empty, with the hint, rather than with text it cannot send [R26.3].
  if (result === '' || [...result].some((ch) => !ALLOWED.has(ch))) result = '';
  return { text: result, truncated: source.length > max };
}
