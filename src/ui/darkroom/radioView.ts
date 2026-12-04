// The radio (docs/design/ui-redesign.md, P0-4): the Darkroom's view for `/receive`. It replaces
// darkroomView.ts on that page and keeps everything the Darkroom decides: the reducer, glyph
// confidence, blur and flicker, the Fixing moment and the notices. Nothing here is simulated:
//
//   signal-detected  speakers pulse                       (noteEvents)
//   header           a hand drops a cassette in the window (noteEvents, first header of a reception)
//   progress         the paper prints out of the top of the radio, `fractionReceived` tall
//   pass-complete    the paper stays; the "still faint" notice comes from the state
//   complete         warm light, cream paper, sharp glyphs, then the radio slides out (render)
//
// The glyph canvas draws provisional bytes only. The final text is real DOM text, written once from
// the verified payload, so no provisional byte can reach it (R11.2, R11.3).
import type { DecoderEvent, Payload } from '../../modem/types';
import * as copy from '../copy';
import { ICONS, radioSvg } from '../look/art';
import { FIX_TOTAL_MS, REDESIGN, WARM_FULL_MS } from '../tokens';
import { clearCacheOnFontLoad, createGlyphCanvas, type GlyphCanvas } from './glyphCanvas';
import { letterSheetFor } from './letterSheet';
import type { Sheet } from './sheet';
import { NOTICE_COPY_KEY, type DarkroomState } from './state';
import { developedView } from './viewModel';
import type { DarkroomFrame } from './darkroomView';

/** Timing of the hand that loads the cassette, from the first `header`, in ms. */
export const HAND_IN_MS = 900;
export const HAND_OUT_AT_MS = 1250;
/** Time the radio takes to slide out after the letter is developed. */
export const RADIO_OUT_MS = 1400;
/** Ink on cream paper, and the typefaces of the two prints (the families come from tokens.css). */
const INK: string = REDESIGN['gt-ink'];
const FONT_LETTER: string = REDESIGN['font-hand'];
const FONT_TELEGRAM: string = REDESIGN['font-type'];
const FALLBACK_WIDTH_PX = 360;
const STYLE_STEPS = 50;
const clamp01 = (x: number): number => (Number.isNaN(x) ? 0 : Math.min(1, Math.max(0, x)));

export interface RadioCallbacks {
  /** The power button: start listening, or stop and start over. */
  readonly onPower: () => void;
  /** The small file icon on the radio: choose a sound file. */
  readonly onOpenFile: () => void;
  /** The save-as-image button, with the verified payload. */
  readonly onSaveImage: (payload: Payload) => void;
}

export interface RadioViewOptions {
  readonly doc: Document;
  readonly callbacks: RadioCallbacks;
  /** Width of the paper's writing area in CSS px. Default: the measured width, or 360 when it cannot be measured. */
  readonly getWidthPx?: () => number;
  readonly getDpr?: () => number;
  readonly reducedMotion?: () => boolean;
}

export interface RadioView {
  readonly element: HTMLElement;
  render(frame: DarkroomFrame): void;
  /** Events as they arrive: they drive the speakers, the hand and the height of the printed paper. */
  noteEvents(events: readonly DecoderEvent[]): void;
  setPower(on: boolean): void;
  setMessage(text: string): void;
  /** Back to the powered-off radio with no paper. */
  reset(): void;
  dispose(): void;
}

/** Room kept clear above the letter for the logo, and below it, when it is moved to the centre of the screen. */
export const CENTRE_CLEAR_TOP_PX = 80;
export const CENTRE_CLEAR_BOTTOM_PX = 24;

/**
 * How far to move the letter (and the save button under it) down so that the group is centred in the
 * viewport. 0 when the group does not fit between the header and the bottom edge: a tall letter stays
 * at the top and the page scrolls. Pure.
 */
export function centreShiftPx(viewportHeightPx: number, groupTopPx: number, groupHeightPx: number): number {
  if (!(viewportHeightPx > 0) || !(groupHeightPx > 0) || !Number.isFinite(groupTopPx)) return 0;
  const target = (viewportHeightPx - groupHeightPx) / 2;
  if (target < CENTRE_CLEAR_TOP_PX || target + groupHeightPx > viewportHeightPx - CENTRE_CLEAR_BOTTOM_PX) return 0;
  return Math.round(target - groupTopPx);
}

/** How far the paper has printed: the largest `fractionReceived` seen for this tape, kept across passes. */
export interface PrintProgress {
  tapeId: number | undefined;
  fraction: number;
}

/** Folds one batch of events into the print progress. Pure apart from the object it updates. */
export function foldPrintProgress(progress: PrintProgress, events: readonly DecoderEvent[]): PrintProgress {
  let { tapeId, fraction } = progress;
  for (const e of events) {
    if (e.type === 'header' || e.type === 'progress') {
      if (e.tapeId !== tapeId) {
        tapeId = e.tapeId;
        fraction = 0;
      }
    }
    if (e.type === 'progress') fraction = Math.max(fraction, clamp01(e.fractionReceived));
    // A finished pass has received everything, whatever the last progress said.
    if (e.type === 'pass-complete' || e.type === 'complete') fraction = 1;
  }
  return { tapeId, fraction };
}

export function createRadioView(options: RadioViewOptions): RadioView {
  const { doc, callbacks } = options;
  const reducedNow = options.reducedMotion ?? ((): boolean => false);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, ...classes: string[]): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (classes.length > 0) node.classList.add(...classes);
    return node;
  };

  // ---- Structure ----
  const pw = el('div', 'pw');
  const letter = el('div', 'letter');
  const lin = el('div', 'lin');
  const stamp = el('div', 'print-stamp');
  stamp.textContent = copy.make.stamp;
  stamp.setAttribute('aria-hidden', 'true');
  const inner = el('div', 'inner');
  const canvas = el('canvas', 'glyphs');
  canvas.setAttribute('aria-hidden', 'true'); // R11.1: the glyph layer has no text and is not read
  const finalText = el('div', 'final');
  finalText.hidden = true;
  inner.append(canvas, finalText);
  lin.append(stamp, inner);
  letter.append(lin);
  const status = el('p', 'status');
  const notice = el('p', 'notice');
  notice.hidden = true;
  const save = el('button', 'save');
  save.type = 'button';
  save.hidden = true;
  save.setAttribute('aria-label', copy.actions.saveAsImage);
  save.innerHTML = ICONS.save;
  const radioBox = el('div', 'radio');
  const power = el('button', 'power');
  power.type = 'button';
  power.setAttribute('aria-pressed', 'false');
  power.setAttribute('aria-label', copy.radio.powerOn);
  power.innerHTML = ICONS.power;
  const openFile = el('button', 'open-file');
  openFile.type = 'button';
  openFile.setAttribute('aria-label', copy.radio.openFile);
  openFile.innerHTML = ICONS.file;
  const message = el('p', 'radio-msg');
  message.setAttribute('role', 'alert');
  message.hidden = true;
  const boxHost = el('div', 'box-host');
  boxHost.innerHTML = radioSvg(copy.radio.brand(1), copy.radio.label);
  radioBox.append(power, boxHost, openFile);
  pw.append(letter, status, notice, radioBox, message, save);

  const glyphs: GlyphCanvas = createGlyphCanvas({ canvas, doc, ...(options.getDpr ? { getDpr: options.getDpr } : {}) });
  glyphs.setStyle({ fontFamily: FONT_LETTER, ink: INK });
  const stopFontWatch = clearCacheOnFontLoad(doc, glyphs);
  power.addEventListener('click', () => callbacks.onPower());
  openFile.addEventListener('click', () => callbacks.onOpenFile());
  let current: Payload | undefined;
  save.addEventListener('click', () => {
    if (current) callbacks.onSaveImage(current);
  });

  // ---- State of the choreography ----
  let progress: PrintProgress = { tapeId: undefined, fraction: 0 };
  let handStarted = false;
  let slidOut = false;
  let slideTimer: ReturnType<typeof setTimeout> | undefined;
  const timers: ReturnType<typeof setTimeout>[] = [];
  let disposed = false;
  const after = (ms: number, fn: () => void): void => {
    timers.push(
      setTimeout(() => {
        if (!disposed) fn();
      }, ms),
    );
  };
  const shell = (): Element | null => pw.closest('.gt-shell');

  // ---- Cached writes ----
  const last = new Map<string, string>();
  const setText = (key: string, node: HTMLElement, text: string): void => {
    if (last.get(key) === text) return;
    last.set(key, text);
    node.textContent = text;
  };
  const setStyle = (key: string, node: HTMLElement, property: string, value: string): void => {
    if (last.get(key) === value) return;
    last.set(key, value);
    node.style.setProperty(property, value);
  };

  // ---- Sheet layout, rebuilt only when its inputs change ----
  let laidOut: { sheet: string; hint: unknown; length: number; width: number } | undefined;
  let sheet: Sheet | undefined;
  let paperTapeId: number | undefined;
  let writtenText: Payload | undefined;
  const widthPx = (): number => {
    if (options.getWidthPx) return options.getWidthPx();
    const w = inner.clientWidth;
    return w > 0 ? w : FALLBACK_WIDTH_PX;
  };
  const layoutSheet = (p: NonNullable<DarkroomState['paper']>): Sheet => {
    const w = widthPx();
    if (laidOut && sheet && laidOut.sheet === p.sheet && laidOut.hint === p.hint && laidOut.length === p.payloadLength && laidOut.width === w) return sheet;
    laidOut = { sheet: p.sheet, hint: p.hint, length: p.payloadLength, width: w };
    sheet = letterSheetFor(p, w);
    glyphs.setSheet(sheet);
    const telegram = p.sheet === 'single-line';
    glyphs.setStyle({ fontFamily: telegram ? FONT_TELEGRAM : FONT_LETTER });
    lin.classList.toggle('telegram', telegram);
    return sheet;
  };
  const resetPaper = (): void => {
    laidOut = undefined;
    sheet = undefined;
    paperTapeId = undefined;
    writtenText = undefined;
    finalText.replaceChildren();
    finalText.hidden = true;
    lin.classList.remove('is-fixed', 'telegram');
    letter.style.removeProperty('max-height');
    last.delete('max-height');
    last.delete('canvas-opacity');
    last.delete('inner-min');
  };
  /** Written once from the verified payload; shown when the Fixing moment starts. */
  const writeFinal = (payload: Payload): void => {
    if (writtenText === payload) return;
    writtenText = payload;
    const line = (cls: string, text: string, ...more: string[]): HTMLParagraphElement => {
      const p = el('p', cls, ...more);
      p.textContent = text;
      return p;
    };
    const nodes: HTMLElement[] = [];
    if (payload.kind === 'tape') {
      if (payload.to !== '') nodes.push(line('to', payload.to));
      if (payload.letter !== '') nodes.push(line('l', payload.letter));
      if (payload.from !== '') nodes.push(line('fr', copy.radio.signature(payload.from)));
      const songs = [payload.title, ...payload.tracks].filter((s) => s !== '');
      songs.forEach((s, i) => nodes.push(i === 0 ? line('sg', s, 'first') : line('sg', s)));
    } else {
      nodes.push(line('l', payload.message));
    }
    finalText.replaceChildren(...nodes);
  };

  const noteEvents = (events: readonly DecoderEvent[]): void => {
    progress = foldPrintProgress(progress, events);
    for (const e of events) {
      if (e.type === 'signal-detected') pw.classList.add('signal');
      if (e.type === 'header' && !handStarted) {
        handStarted = true;
        if (reducedNow()) {
          pw.classList.add('loaded', 'handout');
        } else {
          pw.classList.add('handin');
          after(HAND_IN_MS, () => pw.classList.add('loaded'));
          after(HAND_OUT_AT_MS, () => {
            pw.classList.remove('handin');
            pw.classList.add('handout');
          });
        }
      }
    }
  };

  /** Shift now applied to the letter group, in px; the layout position is the measured one minus this. */
  let lift = 0;
  const centreLetter = (): void => {
    const win = doc.defaultView;
    if (win === null) return;
    const letterRect = letter.getBoundingClientRect();
    const saveRect = save.getBoundingClientRect();
    if (letterRect.height <= 0) return; // not laid out (a test without layout)
    const top = letterRect.top - lift;
    // The radio sits between the letter and the save button until it has left; the final group has no radio.
    const radioH = radioBox.hidden ? 0 : radioBox.getBoundingClientRect().height;
    const height = saveRect.bottom - lift - top - radioH;
    lift = centreShiftPx(win.innerHeight, top, height);
    pw.style.setProperty('--lift', `${lift}px`);
  };
  const onResize = (): void => {
    if (slidOut && !disposed) centreLetter();
  };
  doc.defaultView?.addEventListener('resize', onResize);
  const slideOut = (): void => {
    if (slidOut) return;
    slidOut = true;
    pw.classList.add('gone');
    // The save button joins the group now (it fades in after the letter lands), so the group is measured whole.
    save.hidden = false;
    centreLetter();
    pw.classList.add('settled');
    // The radio is taken out of the layout once it has left the screen, so the letter owns the room.
    const finish = (): void => {
      radioBox.hidden = true;
    };
    if (reducedNow()) finish();
    else slideTimer = setTimeout(finish, RADIO_OUT_MS);
  };

  return {
    element: pw,
    noteEvents,
    setPower(on) {
      pw.classList.toggle('on', on);
      power.setAttribute('aria-pressed', String(on));
      power.setAttribute('aria-label', on ? copy.radio.powerOff : copy.radio.powerOn);
    },
    setMessage(text) {
      message.hidden = text === '';
      message.textContent = text;
    },
    reset() {
      for (const t of timers.splice(0)) clearTimeout(t);
      if (slideTimer !== undefined) clearTimeout(slideTimer);
      slideTimer = undefined;
      progress = { tapeId: undefined, fraction: 0 };
      handStarted = false;
      slidOut = false;
      lift = 0;
      pw.style.removeProperty('--lift');
      pw.classList.remove('signal', 'handin', 'handout', 'loaded', 'printing', 'fixed', 'gone', 'settled', 'on');
      shell()?.classList.remove('fixed');
      radioBox.hidden = false;
      save.hidden = true;
      notice.hidden = true;
      status.textContent = '';
      last.clear();
      resetPaper();
      power.setAttribute('aria-pressed', 'false');
      power.setAttribute('aria-label', copy.radio.powerOn);
      current = undefined;
    },
    render({ state, nowMs, reducedMotion }) {
      const dev = developedView(state, { reducedMotion });
      current = dev.text;
      const fixed = dev.text !== undefined;
      const p = state.paper;
      if (p === undefined) {
        if (laidOut) resetPaper();
        pw.classList.remove('printing');
        setText('status', status, '');
        status.hidden = true;
      } else {
        if (paperTapeId !== p.tapeId) {
          if (paperTapeId !== undefined) resetPaper();
          paperTapeId = p.tapeId;
        }
        const s = layoutSheet(p);
        if (dev.text) writeFinal(dev.text);
        // The paper's visible height follows what has been received; the finished letter shows whole.
        const fraction = fixed ? 1 : clamp01(progress.fraction);
        pw.classList.toggle('printing', fraction > 0);
        const natural = lin.offsetHeight > 0 ? lin.offsetHeight : s.heightPx;
        if (fixed) {
          letter.style.removeProperty('max-height');
          last.delete('max-height');
        } else {
          setStyle('max-height', letter, 'max-height', `${Math.round(fraction * natural)}px`);
        }
        letter.dataset.fraction = fraction.toFixed(2);
        // The Fixing moment: warm light, cream paper, glyphs sharp everywhere at once, then the DOM text.
        const fixElapsedMs = state.fixStartMs !== undefined && fixed ? Math.max(0, nowMs - state.fixStartMs) : undefined;
        if (!dev.revealed) glyphs.draw({ paper: p, nowMs, reducedMotion, fixElapsedMs });
        const fade = fixElapsedMs === undefined || reducedMotion ? 1 : 1 - clamp01((fixElapsedMs - WARM_FULL_MS) / (FIX_TOTAL_MS - WARM_FULL_MS));
        setStyle('canvas-opacity', canvas, 'opacity', String(Math.round(fade * STYLE_STEPS) / STYLE_STEPS));
        canvas.hidden = dev.revealed;
        // Once the real text shows, the paper is as tall as the text, not as the glyph grid.
        setStyle('inner-min', inner, 'min-height', `${dev.revealed ? 0 : s.heightPx}px`);
        finalText.hidden = !dev.revealed;
        lin.classList.toggle('is-fixed', fixed);
        status.hidden = false;
        // Only "Developing" until the letter is fixed, also when a pass ended and the tape is still incomplete.
        setText('status', status, dev.revealed ? copy.darkroom.developed : copy.darkroom.developing);
        status.classList.toggle('done', dev.revealed);
      }
      pw.classList.toggle('fixed', fixed);
      shell()?.classList.toggle('fixed', fixed);
      if (dev.revealed) slideOut();
      save.disabled = !dev.controlsEnabled;
      // Notice ("still faint" and the others): shown with its own fade-out, restarted when it changes.
      const noticeText = state.notice === undefined ? '' : copy.notices[NOTICE_COPY_KEY[state.notice]];
      if (last.get('notice') !== noticeText) {
        last.set('notice', noticeText);
        notice.textContent = noticeText;
        notice.hidden = noticeText === '';
        notice.classList.remove('show');
        void notice.offsetWidth;
        if (noticeText !== '') notice.classList.add('show');
      }
    },
    dispose() {
      disposed = true;
      for (const t of timers.splice(0)) clearTimeout(t);
      if (slideTimer !== undefined) clearTimeout(slideTimer);
      doc.defaultView?.removeEventListener('resize', onResize);
      stopFontWatch();
      glyphs.dispose();
      shell()?.classList.remove('fixed');
      pw.remove();
    },
  };
}
