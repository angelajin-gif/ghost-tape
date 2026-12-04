// Redesign P0-4, the pure parts: how far the paper has printed, the ruled letter's geometry, and the
// layout of the saved image.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { foldPrintProgress, type PrintProgress } from '../../../src/ui/darkroom/radioView';
import { LETTER_RULE_PX, letterSheetFor } from '../../../src/ui/darkroom/letterSheet';
import { layoutFromPayload } from '../../../src/ui/darkroom/layoutHint';
import { serializePayload } from '../../../src/modem/tape';
import type { DecoderEvent, Payload } from '../../../src/modem/types';
import { printLines, wrapText } from '../../../src/ui/print/layout';

const progress = (tapeId: number, fractionReceived: number): DecoderEvent => ({ type: 'progress', tapeId, provisional: [], fractionReceived });
const header = (tapeId: number): DecoderEvent => ({ type: 'header', tapeId, profile: 'standard', payloadLength: 100, pass: 1, estimatedSecondsRemaining: 10 });
const start: PrintProgress = { tapeId: undefined, fraction: 0 };

describe('print progress', () => {
  it('follows fractionReceived and never goes back within a tape', () => {
    let p = foldPrintProgress(start, [header(7), progress(7, 0.4)]);
    expect(p).toEqual({ tapeId: 7, fraction: 0.4 });
    p = foldPrintProgress(p, [progress(7, 0.2)]);
    expect(p.fraction).toBe(0.4);
    // The second pass starts again from zero; the paper that is already printed stays.
    p = foldPrintProgress(p, [header(7), progress(7, 0.1)]);
    expect(p.fraction).toBe(0.4);
  });
  it('starts a new sheet for a new tape, and a finished pass prints the whole sheet', () => {
    let p = foldPrintProgress(start, [progress(7, 0.9)]);
    p = foldPrintProgress(p, [header(8)]);
    expect(p).toEqual({ tapeId: 8, fraction: 0 });
    p = foldPrintProgress(p, [{ type: 'pass-complete', tapeId: 8, pass: 1, blocksRecovered: 1, blocksTotal: 2, clarity: 0.5 }]);
    expect(p.fraction).toBe(1);
  });
  it('keeps the fraction between 0 and 1 for any input', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ noNaN: false }), { maxLength: 20 }), (values) => {
        const p = foldPrintProgress(start, values.map((v) => progress(1, v)));
        expect(p.fraction).toBeGreaterThanOrEqual(0);
        expect(p.fraction).toBeLessThanOrEqual(1);
      }),
    );
  });
});

describe('ruled letter geometry', () => {
  const payload: Payload = { kind: 'tape', title: 'Mix', from: 'Ann', to: 'Dear Bo,', date: '2026-10-31', tracks: ['One', 'Two'], letter: 'a'.repeat(150) };
  const hint = layoutFromPayload(payload)!;
  const serialized = serializePayload(payload);
  if (!serialized.ok) throw new Error('fixture');
  it('gives every letter byte one cell on a rule, inside the sheet', () => {
    const sheet = letterSheetFor({ sheet: 'jcard', hint, payloadLength: serialized.value.length }, 400);
    const positions = sheet.cellList.map((c) => c.position);
    expect(new Set(positions).size).toBe(positions.length);
    const wanted = hint.toLen + hint.letterLen + hint.fromLen + hint.titleLen + hint.trackLens.reduce((a, b) => a + b, 0);
    expect(positions).toHaveLength(wanted);
    for (const c of sheet.cellList) {
      expect(c.y % LETTER_RULE_PX).toBe(0);
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x + c.w).toBeLessThanOrEqual(400 + 1e-6);
      expect(c.y + c.h).toBeLessThanOrEqual(sheet.heightPx);
    }
  });
  it('puts the signature at the right edge', () => {
    const sheet = letterSheetFor({ sheet: 'jcard', hint, payloadLength: serialized.value.length }, 400);
    const from = sheet.cellList.filter((c) => c.position >= hint.offsets.from && c.position < hint.offsets.from + hint.fromLen);
    expect(Math.max(...from.map((c) => c.x + c.w))).toBeCloseTo(400, 3);
  });
  it('flows a plain grid before the hint is known, and the message of a ghost from position 2', () => {
    const plain = letterSheetFor({ sheet: 'generic', hint: undefined, payloadLength: 90 }, 390);
    expect(plain.cellList).toHaveLength(90);
    const ghost = letterSheetFor({ sheet: 'single-line', hint: undefined, payloadLength: 32 }, 390);
    expect(ghost.cellList.map((c) => c.position)).toEqual(Array.from({ length: 30 }, (_, i) => i + 2));
  });
  it('never throws and never makes an empty sheet, for any width and length', () => {
    fc.assert(
      fc.property(fc.double({ noNaN: false }), fc.integer({ min: 0, max: 400 }), fc.constantFrom('generic', 'single-line', 'jcard'), (width, length, kind) => {
        const sheet = letterSheetFor({ sheet: kind, hint: kind === 'jcard' ? hint : undefined, payloadLength: length }, width);
        expect(sheet.heightPx).toBeGreaterThan(0);
        expect(Number.isFinite(sheet.widthPx)).toBe(true);
      }),
    );
  });
});

describe('a tape with no title and no tracks (the letter-only Composer)', () => {
  const plain: Payload = { kind: 'tape', title: '', from: '— Ann', to: 'Dear Bo,', date: '2026-12-03', tracks: [], letter: 'Hello there, this is a short letter.' };
  const hint = layoutFromPayload(plain)!;
  const bytes = serializePayload(plain);
  if (!bytes.ok) throw new Error('fixture');
  it('lays out only Dear, the letter and the signature, and ends on the signature row', () => {
    const sheet = letterSheetFor({ sheet: 'jcard', hint, payloadLength: bytes.value.length }, 400);
    const inRange = (c: { position: number }, start: number, length: number): boolean => c.position >= start && c.position < start + length;
    const o = hint.offsets;
    expect(hint.titleLen).toBe(0);
    expect(hint.trackLens).toEqual([]);
    // Every cell is one of the three text parts: no title, track or date byte has a cell.
    for (const c of sheet.cellList) expect(inRange(c, o.to, hint.toLen) || inRange(c, o.letter, hint.letterLen) || inRange(c, o.from, hint.fromLen)).toBe(true);
    // Rows: to, the letter, one blank rule, the signature. Nothing below.
    const letterRows = Math.ceil(hint.letterLen / Math.floor(400 / 13));
    const rows = 1 + letterRows + 1 + 1;
    expect(sheet.heightPx).toBe(rows * LETTER_RULE_PX);
    const lastRowY = Math.max(...sheet.cellList.map((c) => c.y));
    expect(lastRowY).toBe((rows - 1) * LETTER_RULE_PX);
    expect(sheet.cellList.filter((c) => c.y === lastRowY).every((c) => inRange(c, o.from, hint.fromLen))).toBe(true);
  });
  it('prints the same three parts in the saved image, with no trailing blank line', () => {
    const lines = printLines(plain, (s) => s.length * 10, 300);
    expect(lines.map((l) => l.role)).toEqual(['to', 'body', 'body', 'blank', 'from']);
    expect(lines.some((l) => l.role === 'song')).toBe(false);
    expect(lines.at(-1)!.role).toBe('from');
  });
});

describe('saved image layout', () => {
  const measure = (s: string): number => s.length * 10;
  it('wraps without losing a character', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), fc.integer({ min: 20, max: 200 }), (text, width) => {
        const lines = wrapText(text, measure, width);
        expect(lines.length).toBeGreaterThanOrEqual(1);
        expect(lines.join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''));
        for (const line of lines) expect(measure(line)).toBeLessThanOrEqual(Math.max(width, 10));
      }),
    );
  });
  it('lists to, letter, a blank rule, the signature and the songs in order', () => {
    const lines = printLines({ kind: 'tape', title: 'Mix', from: 'Ann', to: 'Dear Bo,', date: '', tracks: ['One'], letter: 'Hello\nthere' }, measure, 300);
    expect(lines.map((l) => l.role)).toEqual(['to', 'body', 'body', 'blank', 'from', 'blank', 'song', 'song']);
    expect(lines.find((l) => l.role === 'from')!.text).toBe('— Ann');
  });
  it('prints a ghost message as plain lines', () => {
    expect(printLines({ kind: 'ghost', message: 'Shelter open' }, measure, 300)).toEqual([{ role: 'body', text: 'Shelter open' }]);
  });
});
