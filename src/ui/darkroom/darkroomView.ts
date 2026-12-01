// The Darkroom view (ghost-tape-ui design, "Rendering, accessibility and announcements"; R4 to R11, R13, R14, R32.8).
//
// Builds the DOM once and updates it from a frame (state, time, reduced motion). It reads Developed
// text only through `developedView`, whose `text` is a verified `Payload`, so no provisional byte can
// reach the DOM text (R11.2, R11.3). The Glyph layer is one `aria-hidden` canvas with no children.

import './darkroom.css';
import * as copy from '../copy';
import { createJCardView, type JCardView } from '../jcard/jcardView';
import { FIX_TOTAL_MS, WARM_FULL_MS } from '../tokens';
import type { Payload, Tape } from '../../modem/types';
import { clearCacheOnFontLoad, createGlyphCanvas, type GlyphCanvas } from './glyphCanvas';
import { sheetFor, type Sheet } from './sheet';
import { NOTICE_COPY_KEY, type DarkroomState, type NoticeKey, type Paper } from './state';
import { countdownSec, safelightView, warmLevel } from './timeline';
import { developedView } from './viewModel';

export interface DarkroomFrame {
  readonly state: DarkroomState;
  readonly nowMs: number;
  readonly reducedMotion: boolean;
}

export interface DarkroomCallbacks {
  readonly onStartOver: () => void;
  /** Called with the verified tape; the Composer opens with from and to swapped (R14.3, R16). */
  readonly onReply: (tape: Tape) => void;
  /** Called with the verified payload. Only wired when `loadPrint` exists. */
  readonly onSaveImage: (payload: Payload) => void;
  /** Offered with the guidance of R9.1, R9.3 to R9.5 in modes where the page can replay the sound (R9.10). */
  readonly onPlayAgain?: () => void;
}

export interface DarkroomViewOptions {
  readonly doc: Document;
  readonly callbacks: DarkroomCallbacks;
  /** "Save as image" renders only if this exists (task 9.3 is deferred, so pages leave it out for now). */
  readonly loadPrint?: () => Promise<unknown>;
  /** Width of the Paper in CSS px. Default: the Paper element's `clientWidth`. */
  readonly getWidthPx?: () => number;
  readonly getDpr?: () => number;
}

export interface DarkroomView {
  readonly element: HTMLElement;
  render(frame: DarkroomFrame): void;
  dispose(): void;
}

const REPLAYABLE_NOTICES: ReadonlySet<NoticeKey> = new Set<NoticeKey>(['faint', 'header-invalid', 'alignment-failed', 'signal-lost']);

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
/** Opacity is written in this many steps so the DOM style changes only when it visibly changes. */
const STYLE_STEPS = 50;

export function createDarkroomView(options: DarkroomViewOptions): DarkroomView {
  const { doc, callbacks } = options;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    return node;
  };
  const button = (label: string, onClick: () => void): HTMLButtonElement => {
    const b = el('button', 'gt-button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };

  // ---- Static structure ----
  const root = el('section', 'gt-dr');
  root.setAttribute('aria-label', copy.darkroom.heading);

  const info = el('div', 'gt-dr-info');
  const safelight = el('p', 'gt-dr-safelight');
  const lamp = el('span', 'gt-dr-lamp');
  lamp.setAttribute('aria-hidden', 'true');
  const safelightLabel = el('span', 'gt-dr-safelight-label');
  safelight.append(lamp, safelightLabel);
  const passEl = el('p', 'gt-dr-pass');
  const countdownEl = el('p', 'gt-dr-countdown');
  const clarityEl = el('p', 'gt-dr-clarity');
  const clarityValue = el('span', 'gt-dr-clarity-value');
  const clarityNote = el('span', 'gt-dr-clarity-note');
  clarityEl.append(clarityValue, doc.createTextNode(' '), clarityNote);
  const partsEl = el('p', 'gt-dr-parts');
  const playedEl = el('p', 'gt-dr-played');
  info.append(safelight, passEl, countdownEl, clarityEl, partsEl, playedEl);

  const tray = el('div', 'gt-dr-tray');
  tray.setAttribute('aria-label', copy.darkroom.trayLabel);
  tray.setAttribute('role', 'group');
  const trayEmpty = el('p', 'gt-dr-tray-empty');
  trayEmpty.textContent = copy.darkroom.waiting;
  const paper = el('div', 'gt-dr-paper');
  paper.dataset.revealed = 'false';
  const warm = el('div', 'gt-dr-warm');
  warm.setAttribute('aria-hidden', 'true');
  const sheetEl = el('div', 'gt-dr-sheet');
  const lineEl = el('p', 'gt-dr-line');
  lineEl.classList.add('gt-dev');
  const canvas = el('canvas', 'gt-dr-glyphs');
  canvas.setAttribute('aria-hidden', 'true'); // R11.1: the Glyph layer has no text and is not read
  paper.append(warm, sheetEl, canvas);
  const status = el('p', 'gt-dr-status');
  tray.append(trayEmpty, paper, status);

  const noticeEl = el('p', 'gt-dr-notice');
  const actions = el('div', 'gt-dr-actions');

  let current: Payload | undefined; // latest verified payload; what the buttons act on
  const saveButton = options.loadPrint
    ? button(copy.actions.saveAsImage, () => {
        if (current) callbacks.onSaveImage(current);
      })
    : undefined;
  const replyButton = button(copy.actions.replyWithTape, () => {
    if (current?.kind === 'tape') callbacks.onReply(current);
  });
  const startOverButton = button(copy.actions.startOver, () => callbacks.onStartOver());
  const playAgainButton = callbacks.onPlayAgain ? button(copy.actions.playAgain, () => callbacks.onPlayAgain?.()) : undefined;
  for (const b of [saveButton, replyButton, startOverButton, playAgainButton]) if (b) actions.append(b);
  root.append(info, tray, noticeEl, actions);

  const glyphs: GlyphCanvas = createGlyphCanvas({ canvas, doc, ...(options.getDpr ? { getDpr: options.getDpr } : {}) });
  const stopFontWatch = clearCacheOnFontLoad(doc, glyphs);
  const jcard: JCardView = createJCardView(doc);
  const widthPx = options.getWidthPx ?? ((): number => paper.clientWidth);

  // ---- Cached values: write to the DOM only on change ----
  const last = new Map<string, string>();
  const setText = (key: string, node: HTMLElement, text: string): void => {
    if (last.get(key) === text) return;
    last.set(key, text);
    node.textContent = text;
  };
  const setHidden = (node: HTMLElement, hidden: boolean): void => {
    if (node.hidden !== hidden) node.hidden = hidden;
  };
  const setStyle = (key: string, node: HTMLElement, property: string, value: string): void => {
    if (last.get(key) === value) return;
    last.set(key, value);
    node.style.setProperty(property, value);
  };

  // ---- Sheet layout, rebuilt only when its inputs change ----
  let laidOut: { sheet: Paper['sheet']; hint: Paper['hint']; length: number; width: number } | undefined;
  let sheet: Sheet | undefined;
  let paperTapeId: number | undefined;
  let writtenText: Payload | undefined;

  const layoutSheet = (p: Paper): Sheet => {
    const w = widthPx();
    if (laidOut && sheet && laidOut.sheet === p.sheet && laidOut.hint === p.hint && laidOut.length === p.payloadLength && laidOut.width === w) return sheet;
    laidOut = { sheet: p.sheet, hint: p.hint, length: p.payloadLength, width: w };
    sheet = sheetFor(p, w);
    glyphs.setSheet(sheet);
    sheetEl.style.setProperty('min-height', `${sheet.heightPx}px`);
    if (sheet.layout === 'jcard') {
      jcard.layout(sheet);
      sheetEl.replaceChildren(jcard.element);
    } else if (sheet.layout === 'single-line') {
      sheetEl.replaceChildren(lineEl);
    } else {
      sheetEl.replaceChildren();
    }
    return sheet;
  };

  const resetPaper = (): void => {
    laidOut = undefined;
    sheet = undefined;
    paperTapeId = undefined;
    writtenText = undefined;
    jcard.clearDeveloped();
    lineEl.textContent = '';
    sheetEl.replaceChildren();
    paper.dataset.revealed = 'false';
    last.delete('canvas-opacity');
    last.delete('warm');
  };

  const writeDevelopedText = (text: Payload): void => {
    if (writtenText === text) return;
    writtenText = text;
    // Written once, hidden by CSS until `data-revealed` flips (R8.2); a repeated `complete` never rewrites it (R8.6).
    if (text.kind === 'tape') jcard.setDeveloped(text);
    else lineEl.textContent = text.message;
  };

  const safelightText = (mode: ReturnType<typeof safelightView>['mode']): string =>
    mode === 'off' || mode === 'dimming' ? copy.darkroom.safelightOff : mode === 'flicker' ? copy.darkroom.safelightFlickering : copy.darkroom.safelightOn;

  return {
    element: root,
    render({ state, nowMs, reducedMotion }) {
      const dev = developedView(state, { reducedMotion });
      current = dev.text;
      const fixed = dev.text !== undefined;

      // Safelight and its text label (R4.1, R4.2, R32.8)
      const light = safelightView(state, nowMs, reducedMotion);
      setText('safelight', safelightLabel, safelightText(light.mode));
      setStyle('lamp', lamp, 'opacity', String(Math.round(light.level * STYLE_STEPS) / STYLE_STEPS));

      // Pass information (R10)
      setText('pass', passEl, !fixed && state.pass !== undefined ? copy.darkroom.passLabel(state.pass) : '');
      const showCountdown = !fixed && state.countdown !== undefined && (state.phase === 'receiving' || !state.countdown.running);
      const seconds = showCountdown ? countdownSec(state, nowMs) : undefined;
      setText('countdown', countdownEl, seconds === undefined ? '' : copy.darkroom.countdownSeconds(seconds));
      const showClarity = !fixed && state.clarityPct !== undefined;
      setText('clarity', clarityValue, showClarity ? copy.darkroom.clarity(state.clarityPct!) : '');
      setText('clarity-note', clarityNote, showClarity && state.clarityIsPrevious ? copy.darkroom.previousPass : '');
      setText('parts', partsEl, !fixed && state.parts ? copy.darkroom.partsRecovered(state.parts.recovered, state.parts.total) : '');
      setText('played', playedEl, fixed && state.passesUsed !== undefined ? copy.darkroom.playedTimes(state.passesUsed) : '');
      for (const [node, key] of [[passEl, 'pass'], [countdownEl, 'countdown'], [clarityEl, 'clarity'], [partsEl, 'parts'], [playedEl, 'played']] as const) {
        setHidden(node, (last.get(key) ?? '') === '');
      }

      // Tray and Paper
      const p = state.paper;
      setHidden(trayEmpty, p !== undefined);
      setHidden(paper, p === undefined);
      setHidden(status, p === undefined);
      if (p === undefined) {
        if (laidOut) resetPaper();
      } else {
        if (paperTapeId !== p.tapeId) {
          if (paperTapeId !== undefined) resetPaper();
          paperTapeId = p.tapeId;
          // Restart the slide-in (a CSS animation on this class; its duration is a motion token).
          paper.classList.remove('gt-dr-paper-enter');
          void paper.offsetWidth;
          paper.classList.add('gt-dr-paper-enter');
        }
        layoutSheet(p);
        if (dev.text) writeDevelopedText(dev.text);

        // The Glyph layer: one draw per frame, none once the Developed text replaces it (R8.2)
        const fixElapsedMs = state.fixStartMs !== undefined && fixed ? Math.max(0, nowMs - state.fixStartMs) : undefined;
        if (!dev.revealed) glyphs.draw({ paper: p, nowMs, reducedMotion, fixElapsedMs });
        const fade = fixElapsedMs === undefined || reducedMotion ? 1 : 1 - clamp01((fixElapsedMs - WARM_FULL_MS) / (FIX_TOTAL_MS - WARM_FULL_MS));
        setStyle('canvas-opacity', canvas, 'opacity', String(Math.round(fade * STYLE_STEPS) / STYLE_STEPS));
        setHidden(canvas, dev.revealed);
        setStyle('warm', warm, 'opacity', String(Math.round(warmLevel(state, nowMs, reducedMotion) * STYLE_STEPS) / STYLE_STEPS));
        paper.dataset.revealed = String(dev.revealed);
      }

      // Status line (R4.1, R11.4, R11.6)
      setText('status', status, dev.label === 'not-yet' ? copy.darkroom.notYetDeveloped : dev.revealed ? copy.darkroom.developed : copy.darkroom.developing);

      // Notice (R9)
      const noticeText = state.notice === undefined ? '' : copy.notices[NOTICE_COPY_KEY[state.notice]];
      setText('notice', noticeEl, noticeText);
      setHidden(noticeEl, noticeText === '');

      // Controls (R11.5, R11.6, R13.7, R13.8, R14.6, R14.7)
      const singleLine = p?.sheet === 'single-line' || dev.text?.kind === 'ghost';
      if (saveButton) saveButton.disabled = !dev.controlsEnabled;
      replyButton.disabled = !dev.controlsEnabled;
      setHidden(replyButton, singleLine);
      setHidden(startOverButton, !dev.controlsEnabled);
      if (playAgainButton) setHidden(playAgainButton, fixed || state.notice === undefined || !REPLAYABLE_NOTICES.has(state.notice));
    },
    dispose() {
      stopFontWatch();
      glyphs.dispose();
      root.remove();
    },
  };
}
