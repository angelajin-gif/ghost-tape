// Glyph layer renderer (ghost-tape-ui design, "Rendering, accessibility and announcements"; R7, R8.5, R11.1, R33.3).
//
// One <canvas> over the Paper. It draws provisional Glyphs and grain only, never DOM text, so the
// layer adds 0 characters to the document (R11.1). `draw` is called once per animation frame by the
// controller. Each cell remembers what it last showed and is redrawn only when that changes
// (dirty cells). Characters come from a sprite cache keyed by character, blur level, cell size
// and device pixel ratio; the cache is cleared when fonts finish loading.

import { COLORS, FONT_FAMILY, GLYPH_BLUR_LEVELS, GLYPH_BLUR_MAX_EM, GLYPH_OPACITY_LEVELS, JCARD_DATE_COLS, SAFELIGHT_DIM_MS } from '../tokens';
import { displayedByte, glyphBlurPx, glyphChar, glyphOpacity, mix32 } from './glyphs';
import type { Paper } from './state';
import type { Sheet } from './sheet';

/** One drawn cell of the sheet. */
export interface Cell {
  /** Payload position whose Glyph the cell shows. For a grain-only cell, the first of `span` positions. */
  readonly position: number;
  /** Index of the cell in the sheet, used to vary grain placement. */
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** True for the J-card date: grain only, opacity from the lowest confidence of its bytes (R6.1). */
  readonly grainOnly: boolean;
  /** Number of payload positions a grain-only cell stands for; 1 otherwise. */
  readonly span: number;
}

/** Cell rectangles of a sheet, in CSS px. Pure: the canvas needs no DOM measurement. */
export function cellsForSheet(sheet: Sheet): readonly Cell[] {
  const cells: Cell[] = [];
  if (sheet.layout === 'letter') return sheet.cellList;
  if (sheet.layout !== 'jcard') {
    for (let i = 0; i < sheet.cells; i++) {
      const col = i % sheet.cols;
      const row = Math.floor(i / sheet.cols);
      cells.push({
        position: sheet.firstPosition + i,
        index: i,
        x: col * sheet.cellWidthPx,
        y: row * sheet.cellHeightPx,
        w: sheet.cellWidthPx,
        h: sheet.cellHeightPx,
        grainOnly: false,
        span: 1,
      });
    }
    return cells;
  }
  let index = 0;
  for (const slot of sheet.slots) {
    const w = sheet.cellWidthPx * slot.scale;
    const h = sheet.cellHeightPx * slot.scale;
    if (slot.kind === 'date') {
      for (let j = 0; j < Math.min(slot.cols, JCARD_DATE_COLS); j++) {
        cells.push({ position: slot.start, index: index++, x: j * w, y: slot.yPx, w, h, grainOnly: true, span: slot.length });
      }
      continue;
    }
    for (let i = 0; i < slot.length; i++) {
      const col = slot.gutterCols + (i % slot.cols);
      const row = Math.floor(i / slot.cols);
      cells.push({ position: slot.start + i, index: index++, x: col * w, y: slot.yPx + row * h, w, h, grainOnly: false, span: 1 });
    }
  }
  return cells;
}

/** Blur step from 0 (sharp) to GLYPH_BLUR_LEVELS, so equal-looking Glyphs share one sprite. */
export function blurLevel(blurPx: number, fontPx: number): number {
  const max = GLYPH_BLUR_MAX_EM * fontPx;
  if (!(max > 0) || !(blurPx > 0)) return 0;
  return Math.min(GLYPH_BLUR_LEVELS, Math.round((blurPx / max) * GLYPH_BLUR_LEVELS));
}

/** Opacity step from 0 to GLYPH_OPACITY_LEVELS. */
export function opacityLevel(opacity: number): number {
  return Math.round(Math.min(1, Math.max(0, opacity)) * GLYPH_OPACITY_LEVELS);
}

/** Cache key of a sprite (design: character, blur level, cell size, device pixel ratio). */
export function spriteKey(char: string, level: number, cellWidthPx: number, cellHeightPx: number, dpr: number): string {
  return `${char}|${level}|${cellWidthPx.toFixed(2)}x${cellHeightPx.toFixed(2)}|${dpr}`;
}

/** A cell is 0.6 em wide and 0.96 em high (design "Sheet geometry"). */
const CELL_WIDTH_EM = 0.6;
const CELL_HEIGHT_EM = 0.96;
/** Grain mark size as a fraction of the cell width. */
const GRAIN_FRACTION = 0.22;
/** Sprites kept before the cache is emptied; a resize makes every old key unreachable. */
const SPRITE_CACHE_MAX = 1500;

const smooth = (t: number): number => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

export interface GlyphDrawInput {
  readonly paper: Paper;
  readonly nowMs: number;
  readonly reducedMotion: boolean;
  /**
   * Milliseconds since `complete`, or undefined before it. While set, every cell shows its final
   * character (no flicker, R8.5) and eases to opacity 1 and blur 0 together (R8.1).
   */
  readonly fixElapsedMs: number | undefined;
}

export interface GlyphCanvas {
  /** New geometry: resizes the canvas and redraws every cell on the next `draw`. */
  setSheet(sheet: Sheet): void;
  draw(input: GlyphDrawInput): void;
  /** Drops cached sprites and redraws everything (fonts loaded, pixel ratio changed). */
  clearCache(): void;
  /** Typeface and ink colour of the glyphs (default: the Darkroom's own). The cache is dropped when either changes. */
  setStyle(style: { readonly fontFamily?: string; readonly ink?: string }): void;
  dispose(): void;
  readonly stats: { readonly sprites: number; readonly cellsDrawn: number; readonly frames: number };
}

export interface GlyphCanvasOptions {
  readonly canvas: HTMLCanvasElement;
  readonly doc: Document;
  readonly getDpr?: () => number;
}

interface SpriteSurface {
  readonly canvas: HTMLCanvasElement;
}

export function createGlyphCanvas(options: GlyphCanvasOptions): GlyphCanvas {
  const { canvas, doc } = options;
  const getDpr = options.getDpr ?? ((): number => globalThis.devicePixelRatio || 1);
  const ctx = canvas.getContext('2d');
  const sprites = new Map<string, SpriteSurface | null>();
  let cells: readonly Cell[] = [];
  let shown = new Int32Array(0); // signature per cell; -1 = nothing drawn yet
  let shownConf = new Float32Array(0); // confidence drawn for each payload position before the Fixing moment
  let fromConf: Float32Array | undefined; // snapshot taken when the Fixing moment starts
  let dpr = getDpr();
  let fontFamily: string = FONT_FAMILY;
  let ink: string = COLORS['dr-ink'];
  let allDirty = true;
  const stats = { sprites: 0, cellsDrawn: 0, frames: 0 };

  const sizeCanvas = (sheet: Sheet): void => {
    dpr = getDpr();
    canvas.width = Math.max(1, Math.ceil(sheet.widthPx * dpr));
    canvas.height = Math.max(1, Math.ceil(sheet.heightPx * dpr));
    canvas.style.setProperty('width', `${sheet.widthPx}px`);
    canvas.style.setProperty('height', `${sheet.heightPx}px`);
  };

  const spriteFor = (char: string, level: number, w: number, h: number): SpriteSurface | null => {
    const key = spriteKey(char, level, w, h, dpr);
    const hit = sprites.get(key);
    if (hit !== undefined) return hit;
    if (sprites.size >= SPRITE_CACHE_MAX) sprites.clear();
    const surface = doc.createElement('canvas');
    surface.width = Math.max(1, Math.round(w * dpr));
    surface.height = Math.max(1, Math.round(h * dpr));
    const sctx = surface.getContext('2d');
    let sprite: SpriteSurface | null = null;
    if (sctx) {
      const fontPx = Math.min(w / CELL_WIDTH_EM, h / CELL_HEIGHT_EM);
      sctx.scale(surface.width / w, surface.height / h);
      sctx.font = `${fontPx}px ${fontFamily}`;
      sctx.textAlign = 'center';
      sctx.textBaseline = 'middle';
      sctx.fillStyle = ink;
      // Not every browser supports a canvas filter; without it the Glyph is drawn sharp and the
      // opacity step still carries confidence.
      if (level > 0 && 'filter' in sctx) {
        const blurPx = (level / GLYPH_BLUR_LEVELS) * GLYPH_BLUR_MAX_EM * fontPx;
        (sctx as CanvasRenderingContext2D).filter = `blur(${blurPx}px)`;
      }
      sctx.fillText(char, w / 2, h / 2);
      sprite = { canvas: surface };
    }
    sprites.set(key, sprite);
    stats.sprites += 1;
    return sprite;
  };

  const drawGrain = (cell: Cell, opacity: number): void => {
    if (!ctx) return;
    const size = cell.w * GRAIN_FRACTION;
    const hash = mix32(cell.index * 0x9e3779b1 + cell.position);
    const x = cell.x + ((hash & 0xffff) / 0xffff) * (cell.w - size);
    const y = cell.y + (((hash >>> 16) & 0xffff) / 0xffff) * (cell.h - size);
    ctx.globalAlpha = opacity;
    ctx.fillStyle = ink;
    ctx.fillRect(x, y, size, size);
  };

  const confidenceOf = (paper: Paper, cell: Cell, fixing: number | undefined): number => {
    const g = paper.glyphs;
    let conf = 1;
    if (cell.grainOnly) {
      for (let i = 0; i < cell.span; i++) {
        const p = cell.position + i;
        conf = Math.min(conf, g.has[p] ? g.conf[p]! : 0);
      }
    } else {
      conf = g.has[cell.position] ? g.conf[cell.position]! : 0;
    }
    if (fixing === undefined) return conf;
    // Ease from what was on screen to sharp, everywhere at once (R8.1).
    const from = fromConf && cell.position < fromConf.length ? fromConf[cell.position]! : 0;
    return from + (conf - from) * fixing;
  };

  return {
    stats,
    setSheet(sheet) {
      sizeCanvas(sheet);
      cells = cellsForSheet(sheet);
      shown = new Int32Array(cells.length).fill(-1);
      allDirty = true;
    },
    clearCache() {
      sprites.clear();
      allDirty = true;
    },
    setStyle(style) {
      const nextFont = style.fontFamily ?? fontFamily;
      const nextInk = style.ink ?? ink;
      if (nextFont === fontFamily && nextInk === ink) return;
      fontFamily = nextFont;
      ink = nextInk;
      sprites.clear();
      allDirty = true;
    },
    dispose() {
      sprites.clear();
      cells = [];
    },
    draw({ paper, nowMs, reducedMotion, fixElapsedMs }) {
      stats.frames += 1;
      if (getDpr() !== dpr) {
        dpr = getDpr();
        sprites.clear();
        allDirty = true;
      }
      const fixing = fixElapsedMs === undefined ? undefined : reducedMotion ? 1 : smooth(fixElapsedMs / SAFELIGHT_DIM_MS);
      if (fixing !== undefined && fromConf === undefined) fromConf = shownConf.slice();
      if (fixing === undefined && fromConf !== undefined) fromConf = undefined;
      if (shownConf.length !== paper.payloadLength) shownConf = new Float32Array(paper.payloadLength);
      if (allDirty && ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        shown.fill(-1);
        allDirty = false;
      }
      const g = paper.glyphs;
      for (let c = 0; c < cells.length; c++) {
        const cell = cells[c]!;
        const conf = confidenceOf(paper, cell, fixing);
        const opacityStep = opacityLevel(glyphOpacity(conf));
        let byte: number | undefined;
        if (cell.grainOnly) byte = undefined;
        else if (fixing !== undefined) byte = g.has[cell.position] ? g.byte[cell.position] : undefined;
        else byte = displayedByte(g, paper.history, cell.position, nowMs, reducedMotion);
        const char = byte === undefined ? '' : glyphChar(byte);
        const fontPx = Math.min(cell.w / CELL_WIDTH_EM, cell.h / CELL_HEIGHT_EM);
        const blur = blurLevel(glyphBlurPx(conf, fontPx), fontPx);
        // Signature: any change in byte, opacity step or blur step redraws the cell.
        const signature = ((byte === undefined ? 0 : byte + 1) * (GLYPH_OPACITY_LEVELS + 1) + opacityStep) * (GLYPH_BLUR_LEVELS + 1) + blur;
        if (signature === shown[c]) continue;
        shown[c] = signature;
        if (cell.position < shownConf.length && !cell.grainOnly && fixing === undefined) shownConf[cell.position] = conf;
        stats.cellsDrawn += 1;
        if (!ctx) continue;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(cell.x, cell.y, cell.w, cell.h);
        const opacity = opacityStep / GLYPH_OPACITY_LEVELS;
        if (cell.grainOnly || byte === undefined) {
          drawGrain(cell, opacity);
        } else if (char !== '') {
          const sprite = spriteFor(char, blur, cell.w, cell.h);
          if (sprite) {
            ctx.globalAlpha = opacity;
            ctx.drawImage(sprite.canvas, cell.x, cell.y, cell.w, cell.h);
          }
        }
        ctx.globalAlpha = 1;
      }
    },
  };
}

/** Clears the sprite cache when web fonts finish loading, so glyphs drawn in a fallback face are redrawn. */
export function clearCacheOnFontLoad(doc: Document, target: Pick<GlyphCanvas, 'clearCache'>): () => void {
  const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
  if (!fonts) return () => undefined;
  const handler = (): void => target.clearCache();
  fonts.addEventListener?.('loadingdone', handler);
  void fonts.ready?.then(handler);
  return () => fonts.removeEventListener?.('loadingdone', handler);
}
