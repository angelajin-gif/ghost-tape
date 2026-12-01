// @vitest-environment jsdom
// Task 3.3: cell geometry, sprite keys and dirty cells of the Glyph layer (pure logic only).
// Validates: Requirements 4.3, 6.4, 7.1, 7.3, 13.1, 33.3
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blurLevel, cellsForSheet, createGlyphCanvas, opacityLevel, spriteKey } from '../../../src/ui/darkroom/glyphCanvas';
import { layoutFromPayload } from '../../../src/ui/darkroom/layoutHint';
import { reduceDarkroom } from '../../../src/ui/darkroom/reduce';
import { genericSheet, jcardSheet, singleLineSheet } from '../../../src/ui/darkroom/sheet';
import { initialDarkroom } from '../../../src/ui/darkroom/state';
import * as copy from '../../../src/ui/copy';
import { stubCanvasContext, type CanvasStub } from '../../support/canvasStub';
import { header, progress, synthTape } from '../../support/synthFeed';

const WIDTH = 328;
let stub: CanvasStub;
beforeEach(() => {
  stub = stubCanvasContext();
});
afterEach(() => stub.restore());

describe('cellsForSheet', () => {
  it('Generic: one cell per position, all inside the sheet', () => {
    const sheet = genericSheet(136, WIDTH);
    const cells = cellsForSheet(sheet);
    expect(cells.map((c) => c.position)).toEqual(Array.from({ length: 136 }, (_, i) => i));
    for (const c of cells) {
      expect(c.x + c.w).toBeLessThanOrEqual(sheet.widthPx + 1e-6);
      expect(c.y + c.h).toBeLessThanOrEqual(sheet.heightPx + 1e-6);
    }
  });

  it('Single-line: positions 2 to P-1, and one empty cell when P is under 2', () => {
    expect(cellsForSheet(singleLineSheet(30, WIDTH)).map((c) => c.position)).toEqual(Array.from({ length: 28 }, (_, i) => i + 2));
    expect(cellsForSheet(singleLineSheet(1, WIDTH))).toHaveLength(1);
  });

  it('J-card: text positions are unique, the date is grain only, and every cell is inside the sheet', () => {
    const hint = layoutFromPayload({ kind: 'tape', ...copy.demoTape, tracks: [...copy.demoTape.tracks] })!;
    const sheet = jcardSheet(hint, WIDTH);
    const cells = cellsForSheet(sheet);
    const text = cells.filter((c) => !c.grainOnly).map((c) => c.position);
    expect(new Set(text).size).toBe(text.length);
    const expected = hint.titleLen + hint.fromLen + hint.toLen + hint.trackLens.reduce((a, b) => a + b, 0) + hint.letterLen;
    expect(text).toHaveLength(expected);
    expect(cells.some((c) => c.grainOnly && c.span === 3)).toBe(true);
    for (const c of cells) {
      expect(c.x + c.w).toBeLessThanOrEqual(sheet.widthPx + 1e-6);
      expect(c.y + c.h).toBeLessThanOrEqual(sheet.heightPx + 1e-6);
    }
  });
});

describe('sprite keys and steps', () => {
  it('a sprite key depends on character, blur level, cell size and pixel ratio', () => {
    const base = spriteKey('a', 1, 10, 16, 1);
    expect(spriteKey('b', 1, 10, 16, 1)).not.toBe(base);
    expect(spriteKey('a', 2, 10, 16, 1)).not.toBe(base);
    expect(spriteKey('a', 1, 11, 16, 1)).not.toBe(base);
    expect(spriteKey('a', 1, 10, 16, 2)).not.toBe(base);
    expect(spriteKey('a', 1, 10, 16, 1)).toBe(base);
  });

  it('blur and opacity steps are bounded and sharp at the ends', () => {
    expect(blurLevel(0, 16)).toBe(0);
    expect(blurLevel(1000, 16)).toBeGreaterThan(0);
    expect(opacityLevel(-1)).toBe(0);
    expect(opacityLevel(2)).toBe(opacityLevel(1));
  });
});

describe('dirty cells', () => {
  it('a second draw of an unchanged paper redraws no cell and builds no sprite', () => {
    const tape = synthTape({ kind: 'ghost', message: 'Shelter open at the hall.' });
    const state = reduceDarkroom(initialDarkroom(), { type: 'batch', events: [header(tape), progress(tape, 1, 5)] }, 0);
    const paper = state.paper!;
    const canvas = document.createElement('canvas');
    const glyphs = createGlyphCanvas({ canvas, doc: document, getDpr: () => 1 });
    glyphs.setSheet(singleLineSheet(paper.payloadLength, WIDTH));
    // Reduced motion: no flicker, so an unchanged paper is an unchanged picture.
    glyphs.draw({ paper, nowMs: 0, reducedMotion: true, fixElapsedMs: undefined });
    const drawn = glyphs.stats.cellsDrawn;
    const sprites = glyphs.stats.sprites;
    expect(drawn).toBeGreaterThan(0);
    glyphs.draw({ paper, nowMs: 16, reducedMotion: true, fixElapsedMs: undefined });
    expect(glyphs.stats.cellsDrawn).toBe(drawn);
    expect(glyphs.stats.sprites).toBe(sprites);
    // New geometry redraws everything.
    glyphs.setSheet(singleLineSheet(paper.payloadLength, WIDTH / 2));
    glyphs.draw({ paper, nowMs: 32, reducedMotion: true, fixElapsedMs: undefined });
    expect(glyphs.stats.cellsDrawn).toBe(drawn * 2);
  });
});
