// Choice (`/start`): the room lights up. A cassette that flips between side A and side B every
// 2.8 s ("Make a tape", opens the Composer on the side showing) and a tape player ("Play a tape",
// opens the receiver). Prototype: docs/design/prototype.html.
import * as copy from '../copy';
import { boomboxObject, flippingCassette } from '../look/art';
import type { RouteModule } from '../routes';
import { createBrowserReducedMotionStore } from '../tokens';

/** Time one side of the cassette stays up before it flips. */
export const FLIP_PERIOD_MS = 2800;

export type Side = 'A' | 'B';

/** The Composer address for a side. Side A is the default and needs no query. */
export function composeHref(side: Side): string {
  return side === 'A' ? '/compose' : '/compose?side=B';
}

export interface StartDeps {
  readonly reducedMotion?: () => boolean;
}

export function createStartPage(deps: StartDeps = {}): RouteModule {
  let teardown: (() => void) | undefined;
  return {
    mount(host) {
      teardown?.();
      const doc = host.ownerDocument;
      const win = doc.defaultView as Window & typeof globalThis;
      const store = deps.reducedMotion ? undefined : createBrowserReducedMotionStore();
      const reduced = deps.reducedMotion ?? ((): boolean => store!.get());
      const labels = { sideA: copy.start.sideA, labelA: copy.start.labelA, sideB: copy.start.sideB, stamp: copy.start.stamp };
      const make = doc.createElement('a');
      make.className = 'pick';
      make.id = 'goMake';
      make.href = composeHref('A');
      make.innerHTML = flippingCassette(labels);
      const makeCaption = doc.createElement('b');
      makeCaption.textContent = copy.start.makeTape;
      make.append(makeCaption);
      const play = doc.createElement('a');
      play.className = 'pick';
      play.id = 'goPlay';
      play.href = '/receive';
      play.innerHTML = boomboxObject();
      const playCaption = doc.createElement('b');
      playCaption.textContent = copy.start.playTape;
      play.append(playCaption);
      const pair = doc.createElement('div');
      pair.className = 'pair';
      pair.append(make, play);
      host.replaceChildren(pair);

      const flip = make.querySelector('.flip')!;
      let side: Side = 'A';
      const show = (next: Side): void => {
        side = next;
        flip.classList.toggle('b', side === 'B');
        make.href = composeHref(side);
      };
      // Reduced motion: no flipping, so the link always means side A.
      const timer = reduced() ? undefined : win.setInterval(() => show(side === 'A' ? 'B' : 'A'), FLIP_PERIOD_MS);
      teardown = (): void => {
        if (timer !== undefined) win.clearInterval(timer);
        teardown = undefined;
      };
    },
    unmount() {
      teardown?.();
    },
  };
}

export const route: RouteModule = createStartPage();
