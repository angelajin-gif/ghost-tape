// Landing (`/`): the dark darkroom. A headline carved into the wall, a clothesline with three prints,
// ENTER, and a torch: the room is dark except for a light that follows the pointer or finger and
// wanders by itself when idle. The torch exists only on this page. Prototype: docs/design/prototype.html.
import * as copy from '../copy';
import { landingLine, TORCH_LAMP } from '../look/art';
import type { RouteModule } from '../routes';
import { createBrowserReducedMotionStore } from '../tokens';

/** Idle time before the light starts to wander, in ms. */
export const IDLE_BEFORE_WANDER_MS = 2500;

/** Slow Lissajous path of the idle light, as a point in a `width` x `height` viewport at time `tMs`. */
export function wanderPoint(tMs: number, width: number, height: number): { readonly x: number; readonly y: number } {
  return { x: width * (0.5 + 0.32 * Math.sin(tMs / 3100)), y: height * (0.42 + 0.22 * Math.sin(tMs / 2300 + 1)) };
}

/** Light radius in px for a viewport. */
export function torchRadius(width: number, height: number): number {
  return Math.max(150, Math.min(width, height) * 0.28);
}

/** On narrow screens the line is cropped to the three prints so they stay readable. */
export function lineViewBox(width: number): string {
  return width < 700 ? '96 14 852 336' : '0 0 1100 360';
}

export interface LandingDeps {
  readonly reducedMotion?: () => boolean;
}

export function createLandingPage(deps: LandingDeps = {}): RouteModule {
  let teardown: (() => void) | undefined;
  return {
    mount(host) {
      teardown?.();
      const doc = host.ownerDocument;
      const win = doc.defaultView as Window & typeof globalThis;
      const store = deps.reducedMotion ? undefined : createBrowserReducedMotionStore();
      const reduced = deps.reducedMotion ?? ((): boolean => store!.get());
      const page = doc.createElement('div');
      page.className = 'lk-land';
      const headline = doc.createElement('div');
      headline.className = 'headline';
      headline.setAttribute('aria-hidden', 'true'); // the h1 of the shell carries the text for screen readers
      headline.append(doc.createTextNode(copy.landing.headlineTop), doc.createElement('br'), doc.createTextNode(copy.landing.headlineBottom));
      const line = doc.createElement('div');
      line.className = 'line';
      line.innerHTML = landingLine({
        edgePrint: copy.landing.edgePrint(400, '12A'),
        caption: copy.landing.caption(1996),
        letterGreeting: copy.landing.letterGreeting,
        letterLines: copy.landing.letterLines,
        letterCaption: copy.landing.letterCaption(10, 31),
        ariaLabel: copy.landing.lineLabel,
      });
      const enter = doc.createElement('a');
      enter.classList.add('pill', 'enter');
      enter.href = '/start';
      enter.textContent = copy.landing.enter;
      const tint = doc.createElement('div');
      tint.className = 'tint';
      const torch = doc.createElement('div');
      torch.className = 'torch';
      const lampHolder = doc.createElement('div');
      lampHolder.innerHTML = TORCH_LAMP;
      const lamp = lampHolder.firstElementChild as SVGElement;
      page.append(headline, line, enter, tint, torch, lamp);
      host.replaceChildren(page);

      const svg = line.querySelector('svg')!;
      const fit = (): void => {
        svg.setAttribute('viewBox', lineViewBox(win.innerWidth));
        page.style.setProperty('--r', `${torchRadius(win.innerWidth, win.innerHeight)}px`);
      };
      fit();
      win.addEventListener('resize', fit);

      let px = win.innerWidth * 0.5;
      let py = win.innerHeight * 0.4;
      let tx = px;
      let ty = py;
      let lastMoveMs = -Infinity;
      let frame = 0;
      const place = (): void => {
        page.style.setProperty('--x', `${px}px`);
        page.style.setProperty('--y', `${py}px`);
      };
      const onMove = (e: PointerEvent): void => {
        tx = e.clientX;
        ty = e.clientY;
        lastMoveMs = win.performance.now();
        if (reduced()) {
          px = tx;
          py = ty;
          place();
        }
      };
      win.addEventListener('pointermove', onMove, { passive: true });
      win.addEventListener('pointerdown', onMove, { passive: true });
      const tick = (t: number): void => {
        if (t - lastMoveMs > IDLE_BEFORE_WANDER_MS) {
          const w = wanderPoint(t, win.innerWidth, win.innerHeight);
          tx = w.x;
          ty = w.y;
        }
        px += (tx - px) * 0.12;
        py += (ty - py) * 0.12;
        place();
        frame = win.requestAnimationFrame(tick);
      };
      place();
      // Reduced motion: the light stays where it is (it still follows a pointer) and nothing wanders or sways.
      if (!reduced()) frame = win.requestAnimationFrame(tick);

      teardown = (): void => {
        win.cancelAnimationFrame(frame);
        win.removeEventListener('resize', fit);
        win.removeEventListener('pointermove', onMove);
        win.removeEventListener('pointerdown', onMove);
        teardown = undefined;
      };
    },
    unmount() {
      teardown?.();
    },
  };
}

export const route: RouteModule = createLandingPage();
