// Layout of the saved letter image (minimal version of task 9.3). Pure: text in, lines out. The DOM
// side (print/render.ts) measures text and draws the lines on a canvas.
import type { Payload } from '../../modem/types';
import * as copy from '../copy';

/** File name of the saved image. Not user-visible text: a file-system name. */
export const PNG_NAME = 'ghost-tape-letter.png';

export type LineRole = 'to' | 'body' | 'from' | 'song' | 'blank';
export interface PrintLine {
  readonly role: LineRole;
  readonly text: string;
}

/**
 * Greedy word wrap. `measure` gives a text's width in the same unit as `maxWidth`. A word wider
 * than a line is cut by characters, so no text is ever lost. Always returns at least one line.
 */
export function wrapText(text: string, measure: (s: string) => number, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  const push = (): void => {
    lines.push(line);
    line = '';
  };
  for (const word of text.split(' ')) {
    const attempt = line === '' ? word : `${line} ${word}`;
    if (measure(attempt) <= maxWidth || (line === '' && word === '')) {
      line = attempt;
      continue;
    }
    if (line !== '') push();
    let rest = word;
    while (measure(rest) > maxWidth && rest.length > 1) {
      let cut = rest.length - 1;
      while (cut > 1 && measure(rest.slice(0, cut)) > maxWidth) cut -= 1;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    line = rest;
  }
  push();
  return lines;
}

/** The lines of the print in order: to, the letter, a blank rule, the signature, then the songs. */
export function printLines(payload: Payload, measure: (s: string) => number, maxWidth: number): PrintLine[] {
  const out: PrintLine[] = [];
  if (payload.kind === 'ghost') {
    for (const text of wrapText(payload.message, measure, maxWidth)) out.push({ role: 'body', text });
    return out;
  }
  if (payload.to !== '') for (const text of wrapText(payload.to, measure, maxWidth)) out.push({ role: 'to', text });
  for (const paragraph of payload.letter.split('\n')) for (const text of wrapText(paragraph, measure, maxWidth)) out.push({ role: 'body', text });
  if (payload.from !== '') {
    out.push({ role: 'blank', text: '' });
    for (const text of wrapText(copy.radio.signature(payload.from), measure, maxWidth)) out.push({ role: 'from', text });
  }
  const songs = [payload.title, ...payload.tracks].filter((s) => s !== '');
  if (songs.length > 0) {
    out.push({ role: 'blank', text: '' });
    for (const song of songs) for (const text of wrapText(song, measure, maxWidth)) out.push({ role: 'song', text });
  }
  return out;
}
