// Saves the developed letter as a PNG (minimal version of task 9.3): the same ruled cream paper as the
// screen, drawn on a canvas at twice the size. Only a verified payload is ever drawn (the caller gets
// it from the radio's developed state).
import type { Payload } from '../../modem/types';
import { saveBlobInDocument } from '../composer/saveBlob';
import * as copy from '../copy';
import { REDESIGN } from '../tokens';
import { PNG_NAME, printLines } from './layout';

/** Scale of the image against the screen: 2 gives a sharp image for a phone. */
const SCALE = 2;
const WIDTH = 360;
const PAD_X = 30;
const PAD_Y = 34;
const RULE = 34;
const FONT_SIZE = 22;
const RULE_ALPHA = 0.3;

export type SaveImage = (blob: Blob, fileName: string) => void;

/** Draws the print and resolves to its PNG, or undefined when the browser cannot make one. */
export async function renderLetterImage(doc: Document, payload: Payload): Promise<Blob | undefined> {
  const ghost = payload.kind === 'ghost';
  const family = ghost ? REDESIGN['font-type'] : REDESIGN['font-hand'];
  const font = `${ghost ? 'bold ' : ''}${FONT_SIZE}px ${family}`;
  try {
    await (doc as Document & { fonts?: FontFaceSet }).fonts?.load(font);
  } catch {
    // The page's fonts are already in use; a failed load only means a fallback face.
  }
  const canvas = doc.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.font = font;
  const measure = (s: string): number => ctx.measureText(ghost ? s.toUpperCase() : s).width;
  const lines = printLines(payload, measure, WIDTH - 2 * PAD_X);
  const height = PAD_Y * 2 + Math.max(lines.length, 3) * RULE;
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = ghost ? REDESIGN['gt-paper2'] : REDESIGN['gt-paper'];
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  // Each row's baseline sits one pixel above its rule, as on the screen (RULE_PX in makeView.ts).
  const baselineInRow = 25;
  if (!ghost) {
    ctx.globalAlpha = RULE_ALPHA;
    ctx.fillStyle = REDESIGN['gt-ink'];
    for (let i = 0; i < Math.max(lines.length, 3); i++) ctx.fillRect(0, PAD_Y + i * RULE + baselineInRow + 1, WIDTH, 1);
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = REDESIGN['gt-ink'];
  lines.forEach((line, i) => {
    if (line.role === 'blank') return;
    const text = ghost ? line.text.toUpperCase() : line.text;
    const x = line.role === 'from' ? WIDTH - PAD_X - ctx.measureText(text).width : PAD_X;
    ctx.fillText(text, x, PAD_Y + i * RULE + baselineInRow);
  });
  if (ghost) {
    ctx.fillStyle = REDESIGN['gt-red'];
    ctx.font = `${FONT_SIZE}px ${REDESIGN['font-display']}`;
    ctx.fillText(copy.make.stamp, WIDTH - PAD_X - ctx.measureText(copy.make.stamp).width, PAD_Y - 8);
  }
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob ?? undefined), 'image/png'));
}

/** Renders and saves the letter. Resolves true when a file was handed to the browser. */
export async function saveLetterImage(doc: Document, payload: Payload, save: SaveImage = (blob, name) => saveBlobInDocument(doc, blob, name)): Promise<boolean> {
  const blob = await renderLetterImage(doc, payload);
  if (blob === undefined) return false;
  try {
    save(blob, PNG_NAME);
    return true;
  } catch {
    return false;
  }
}
