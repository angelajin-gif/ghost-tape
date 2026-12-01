// Darkroom controller (ghost-tape-ui design, "Coalescing progress per animation frame"; R4.10, R9.1, R14.4, R32.4, R33.3).
//
// Port batches go into a queue. Once per animation frame the queue goes through one `reduceBatches`
// call, then the view draws once. A timer armed from `nextWakeMs` keeps ticks and the "still faint"
// notice on time when no frame comes (a hidden tab). Announcements are made here, from `copy.a11y`
// and `copy.notices`, and only from verified payload fields or numbers (R32.5).
//
// Time is injected (`clock`), so tests drive it without real timers.

import type { DecoderEvent, Payload } from '../../modem/types';
import * as copy from '../copy';
import { createBrowserReducedMotionStore, FRAME_FALLBACK_MS } from '../tokens';
import { createDarkroomView, type DarkroomCallbacks, type DarkroomView, type DarkroomViewOptions } from './darkroomView';
import { nextWakeMs, reduceBatches, reduceDarkroom } from './reduce';
import { initialDarkroom, NOTICE_COPY_KEY, type DarkroomState } from './state';

export interface Clock {
  now(): number;
  requestFrame(callback: () => void): number;
  cancelFrame(handle: number): void;
  setTimer(callback: () => void, delayMs: number): number;
  clearTimer(handle: number): void;
}

/** The real clock: `performance.now`, `requestAnimationFrame`, `setTimeout`. */
export function browserClock(win: Window & typeof globalThis = window): Clock {
  return {
    now: () => win.performance.now(),
    requestFrame: (callback) => win.requestAnimationFrame(callback),
    cancelFrame: (handle) => win.cancelAnimationFrame(handle),
    setTimer: (callback, delayMs) => win.setTimeout(callback, delayMs),
    clearTimer: (handle) => win.clearTimeout(handle),
  };
}

export interface FrameSink {
  render(frame: { readonly state: DarkroomState; readonly nowMs: number; readonly reducedMotion: boolean }): void;
}

export interface DarkroomControllerOptions {
  readonly view: FrameSink;
  readonly clock: Clock;
  /** Polite live-region announcer (`shell.announcer.announce`). */
  readonly announce: (key: string, text: string) => void;
  readonly reducedMotion: () => boolean;
  /** Called once per reception, when `complete` is processed: stop the microphone (R3.9). */
  readonly stop?: () => void | Promise<void>;
}

export interface DarkroomController {
  /** One `push()` or `flush()` result from the port. Applied at the next frame. */
  push(events: readonly DecoderEvent[]): void;
  /** Posts the "Listening" announcement (R32.4). */
  listening(): void;
  /** "Start over" or a new file: back to the empty tray. The caller also resets the decoder (R12.9). */
  reset(): void;
  readonly state: DarkroomState;
  dispose(): void;
}

let sessionCounter = 0;

/** Frames are needed while something on screen can change by itself. */
function needsFrames(state: DarkroomState): boolean {
  return state.phase === 'receiving' || state.phase === 'between' || state.phase === 'fixing' || state.safelight.flickerUntilMs !== undefined;
}

const clamp01 = (x: number): number => (Number.isNaN(x) ? 0 : Math.min(1, Math.max(0, x)));
const isFixed = (s: DarkroomState): boolean => s.phase === 'fixing' || s.phase === 'developed';

/** Final text of a verified payload for the live region (R32.4). */
export function developedAnnouncement(payload: Payload): string {
  return payload.kind === 'tape'
    ? copy.a11y.developedTape(payload.title, payload.from, payload.to, payload.tracks, payload.letter)
    : copy.a11y.developedGhost(payload.message);
}

export function createDarkroomController(options: DarkroomControllerOptions): DarkroomController {
  const { view, clock, announce } = options;
  let state = initialDarkroom();
  let queue: (readonly DecoderEvent[])[] = [];
  let frameHandle: number | undefined;
  let timerHandle: number | undefined;
  let stopped = false; // `stop()` already called for this reception
  let disposed = false;
  let session = ++sessionCounter;
  let eventSeq = 0;

  const say = (name: string, text: string): void => announce(`${session}:${name}`, text);

  /** One announcement per accepted event (R32.4, R14.4). `before` is the state the batches were applied to. */
  const announceFrame = (before: DarkroomState, after: DarkroomState, batches: readonly (readonly DecoderEvent[])[]): void => {
    const wasFixed = isFixed(before);
    for (const events of batches) {
      for (const e of events) {
        if (wasFixed) break;
        switch (e.type) {
          case 'signal-detected':
            say(`signal:${e.atSample}`, copy.a11y.signalDetected);
            break;
          case 'header':
            say(`header:${e.tapeId}:${e.pass}`, copy.a11y.headerExpected(Math.ceil(Number.isFinite(e.estimatedSecondsRemaining) ? Math.max(0, e.estimatedSecondsRemaining) : 0)));
            break;
          case 'pass-complete':
            say(`pass-complete:${e.tapeId}:${e.pass}`, copy.a11y.passComplete(e.pass, Math.round(clamp01(e.clarity) * 100)));
            break;
          case 'pass-discarded': {
            const key = e.reason === 'header-invalid' ? 'header-invalid' : e.reason === 'alignment-failed' ? 'alignment-failed' : 'signal-lost';
            say(`discard:${eventSeq++}`, copy.notices[NOTICE_COPY_KEY[key]]);
            break;
          }
          default:
            break;
        }
      }
    }
    if (before.payload === undefined && after.payload !== undefined && after.paper) {
      say(`complete:${after.paper.tapeId}`, developedAnnouncement(after.payload));
    }
    if (after.notice !== before.notice && (after.notice === 'faint' || after.notice === 'already-received')) {
      say(`${after.notice}:${eventSeq++}`, copy.notices[NOTICE_COPY_KEY[after.notice]]);
    }
  };

  const armWake = (nowMs: number): void => {
    if (timerHandle !== undefined) clock.clearTimer(timerHandle);
    timerHandle = undefined;
    if (disposed) return;
    let delay = nextWakeMs(state, nowMs);
    if (queue.length > 0) delay = Math.min(delay ?? FRAME_FALLBACK_MS, FRAME_FALLBACK_MS);
    if (delay === undefined) return;
    timerHandle = clock.setTimer(step, delay);
  };

  /** Applies the queue and any due tick, announces, draws once, and schedules what comes next. */
  function step(): void {
    frameHandle = undefined;
    timerHandle = undefined;
    if (disposed) return;
    const nowMs = clock.now();
    const before = state;
    const batches = queue;
    queue = [];
    let next = batches.length > 0 ? reduceBatches(state, batches, nowMs) : state;
    next = reduceDarkroom(next, { type: 'tick' }, nowMs);
    state = next;
    announceFrame(before, next, batches);
    if (!stopped && next.payload !== undefined) {
      stopped = true;
      try {
        if (options.stop) void Promise.resolve(options.stop()).catch(() => undefined);
      } catch {
        // A failing stop() must not stop the picture from developing.
      }
    }
    view.render({ state, nowMs, reducedMotion: options.reducedMotion() });
    armWake(nowMs);
    if (needsFrames(state) && frameHandle === undefined) frameHandle = clock.requestFrame(step);
  }

  const schedule = (): void => {
    if (disposed) return;
    if (frameHandle === undefined) frameHandle = clock.requestFrame(step);
    armWake(clock.now());
  };

  return {
    push(events) {
      if (disposed || events.length === 0) return;
      queue.push(events);
      schedule();
    },
    listening() {
      say(`listening:${eventSeq++}`, copy.darkroom.listening);
    },
    reset() {
      if (frameHandle !== undefined) clock.cancelFrame(frameHandle);
      frameHandle = undefined;
      queue = [];
      state = reduceDarkroom(state, { type: 'reset' }, clock.now());
      stopped = false;
      session = ++sessionCounter; // a new reception may announce the same tape again
      view.render({ state, nowMs: clock.now(), reducedMotion: options.reducedMotion() });
      armWake(clock.now());
    },
    get state() {
      return state;
    },
    dispose() {
      disposed = true;
      if (frameHandle !== undefined) clock.cancelFrame(frameHandle);
      if (timerHandle !== undefined) clock.clearTimer(timerHandle);
      frameHandle = undefined;
      timerHandle = undefined;
      queue = [];
    },
  };
}

// ---- Mounting ---------------------------------------------------------------------------

export interface MountDarkroomOptions {
  readonly doc: Document;
  readonly host: HTMLElement;
  /** Polite live-region announcer (`shell.announcer.announce`). */
  readonly announce: (key: string, text: string) => void;
  readonly callbacks: DarkroomCallbacks;
  /** `stop()` of the microphone session; called once, when `complete` is processed (R3.9). */
  readonly stop?: () => void | Promise<void>;
  /** "Save as image" is offered only when this exists (R15 is deferred). */
  readonly loadPrint?: DarkroomViewOptions['loadPrint'];
  readonly clock?: Clock;
  readonly reducedMotion?: () => boolean;
  readonly getWidthPx?: () => number;
  readonly getDpr?: () => number;
}

export interface DarkroomHandle {
  readonly element: HTMLElement;
  /** Feed one decoder batch (`push()` or `flush()` result) from the port. */
  push(events: readonly DecoderEvent[]): void;
  listening(): void;
  /** Back to the empty tray. The page also resets or cancels the decoder or feed. */
  reset(): void;
  readonly state: DarkroomState;
  /** Removes the view and cancels timers. Safe to call twice. */
  dispose(): void;
}

/**
 * The entry point pages use: builds the view inside `host`, wires the controller, and returns a
 * handle. "Start over" resets the darkroom first, then calls `callbacks.onStartOver` so the page can
 * reset the decoder (R12.9).
 */
export function mountDarkroom(options: MountDarkroomOptions): DarkroomHandle {
  const store = options.reducedMotion ? undefined : createBrowserReducedMotionStore();
  const reducedMotion = options.reducedMotion ?? ((): boolean => store!.get());
  let controller: DarkroomController | undefined;
  const view: DarkroomView = createDarkroomView({
    doc: options.doc,
    callbacks: {
      ...options.callbacks,
      onStartOver: () => {
        controller?.reset();
        options.callbacks.onStartOver();
      },
    },
    ...(options.loadPrint ? { loadPrint: options.loadPrint } : {}),
    ...(options.getWidthPx ? { getWidthPx: options.getWidthPx } : {}),
    ...(options.getDpr ? { getDpr: options.getDpr } : {}),
  });
  options.host.append(view.element);
  const ctl = createDarkroomController({
    view,
    clock: options.clock ?? browserClock(),
    announce: options.announce,
    reducedMotion,
    ...(options.stop ? { stop: options.stop } : {}),
  });
  controller = ctl;
  ctl.reset(); // draws the empty tray (R4.1)
  return {
    element: view.element,
    push: (events) => ctl.push(events),
    listening: () => ctl.listening(),
    reset: () => ctl.reset(),
    get state() {
      return ctl.state;
    },
    dispose() {
      ctl.dispose();
      view.dispose();
    },
  };
}
