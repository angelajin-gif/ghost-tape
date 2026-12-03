// Geometry of the ruled letter that the radio prints (docs/design/ui-redesign.md, P0-4). Pure: a
// function of the layout hint, the payload length and the paper width in CSS px.
//
// Rows are exactly one rule high, so every row of glyphs sits on a rule of the paper, like the final
// text. With a layout hint the rows follow the letter: "to", the letter, a blank rule, the signature
// (right-aligned), then the title and tracks. Before the hint is accepted, or for a payload that is
// not a tape, the cells flow as a plain grid. Every payload position gets at most one cell, and
// bytes that are not letter text (the date, length prefixes) get none: nothing is drawn for them.
import type { Cell } from './glyphCanvas';
import type { LetterSheet } from './sheet';
import type { Paper } from './state';

/** Height of one rule, in CSS px. look/radio.css draws the rules with the same number. */
export const LETTER_RULE_PX = 34;
/** Width the letter's cells aim for: about the width of a handwritten character at 22 px. */
export const LETTER_CELL_PX = 13;
/** The telegram slip's rows and cells (Courier at 22 px, line height 1.45). */
export const TELEGRAM_RULE_PX = 32;
export const TELEGRAM_CELL_PX = 14;

const finite = (x: number): number => (Number.isFinite(x) ? Math.max(0, x) : 0);

interface Slot {
  readonly start: number;
  readonly length: number;
  readonly align: 'left' | 'right';
}

function build(cols: number, widthPx: number, rulePx: number, slots: readonly (Slot | 'blank')[]): LetterSheet {
  const cellWidthPx = widthPx / cols;
  const cellList: Cell[] = [];
  let row = 0;
  let index = 0;
  for (const slot of slots) {
    if (slot === 'blank') {
      row += 1;
      continue;
    }
    const rows = Math.ceil(slot.length / cols);
    for (let r = 0; r < rows; r++) {
      const inRow = Math.min(cols, slot.length - r * cols);
      const x0 = slot.align === 'right' ? (cols - inRow) * cellWidthPx : 0;
      for (let c = 0; c < inRow; c++) {
        cellList.push({ position: slot.start + r * cols + c, index: index++, x: x0 + c * cellWidthPx, y: (row + r) * rulePx, w: cellWidthPx, h: rulePx, grainOnly: false, span: 1 });
      }
    }
    row += rows;
  }
  return { layout: 'letter', cellList, widthPx, heightPx: Math.max(1, row) * rulePx, cellWidthPx, cellHeightPx: rulePx };
}

export function letterSheetFor(paper: Pick<Paper, 'sheet' | 'hint' | 'payloadLength'>, widthPx: number): LetterSheet {
  const width = finite(widthPx);
  if (paper.sheet === 'single-line') {
    const cols = Math.max(4, Math.floor(width / TELEGRAM_CELL_PX));
    return build(cols, width, TELEGRAM_RULE_PX, [{ start: 2, length: Math.max(1, paper.payloadLength - 2), align: 'left' }]);
  }
  const cols = Math.max(8, Math.floor(width / LETTER_CELL_PX));
  const hint = paper.sheet === 'jcard' ? paper.hint : undefined;
  if (hint === undefined) return build(cols, width, LETTER_RULE_PX, [{ start: 0, length: Math.max(1, paper.payloadLength), align: 'left' }]);
  const o = hint.offsets;
  const slots: (Slot | 'blank')[] = [];
  if (hint.toLen > 0) slots.push({ start: o.to, length: hint.toLen, align: 'left' });
  if (hint.letterLen > 0) slots.push({ start: o.letter, length: hint.letterLen, align: 'left' });
  if (hint.fromLen > 0) {
    if (slots.length > 0) slots.push('blank');
    slots.push({ start: o.from, length: hint.fromLen, align: 'right' });
  }
  const songs: Slot[] = [];
  if (hint.titleLen > 0) songs.push({ start: o.title, length: hint.titleLen, align: 'left' });
  hint.trackLens.forEach((len, i) => {
    if (len > 0) songs.push({ start: o.tracks[i]!, length: len, align: 'left' });
  });
  if (songs.length > 0) {
    if (slots.length > 0) slots.push('blank');
    slots.push(...songs);
  }
  if (slots.length === 0) slots.push({ start: 0, length: 1, align: 'left' });
  return build(cols, width, LETTER_RULE_PX, slots);
}
