// Mounts the radio: the Darkroom controller (reducer, per-frame batching, announcements, microphone
// stop on `complete`) with the radio view in place of the Darkroom view. Same shape as
// `mountDarkroom`, so a page swaps one for the other. Events also go straight to the view, which
// needs them for the speakers, the hand and the print height.
import type { DecoderEvent } from '../../modem/types';
import { createBrowserReducedMotionStore } from '../tokens';
import { browserClock, createDarkroomController, type Clock, type DarkroomHandle } from './controller';
import { createRadioView, type RadioCallbacks, type RadioView } from './radioView';

export interface MountRadioOptions {
  readonly doc: Document;
  readonly host: HTMLElement;
  /** Polite live-region announcer (`shell.announcer.announce`). */
  readonly announce: (key: string, text: string) => void;
  readonly callbacks: RadioCallbacks;
  /** `stop()` of the microphone session; called once, when `complete` is processed (R3.9). */
  readonly stop?: () => void | Promise<void>;
  readonly clock?: Clock;
  readonly reducedMotion?: () => boolean;
  readonly getWidthPx?: () => number;
  readonly getDpr?: () => number;
}

export interface RadioHandle extends DarkroomHandle {
  readonly view: RadioView;
}

export function mountRadio(options: MountRadioOptions): RadioHandle {
  const store = options.reducedMotion ? undefined : createBrowserReducedMotionStore();
  const reducedMotion = options.reducedMotion ?? ((): boolean => store!.get());
  const view = createRadioView({
    doc: options.doc,
    callbacks: options.callbacks,
    reducedMotion,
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
  ctl.reset(); // draws the empty state
  return {
    element: view.element,
    view,
    push(events: readonly DecoderEvent[]) {
      view.noteEvents(events);
      ctl.push(events);
    },
    listening: () => ctl.listening(),
    reset() {
      view.reset();
      ctl.reset();
    },
    get state() {
      return ctl.state;
    },
    dispose() {
      ctl.dispose();
      view.dispose();
    },
  };
}
