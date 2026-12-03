// @vitest-environment jsdom
// Redesign P0-1 and P0-2: the landing (headline, line, ENTER, torch) and the choice screen (flip, links).
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as copy from '../../../src/ui/copy';
import { createLandingPage, lineViewBox, torchRadius, wanderPoint } from '../../../src/ui/pages/landing';
import { composeHref, createStartPage, FLIP_PERIOD_MS } from '../../../src/ui/pages/start';

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('landing', () => {
  it('keeps the wandering light inside the viewport', () => {
    for (let t = 0; t < 120000; t += 997) {
      const p = wanderPoint(t, 1280, 800);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(1280);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(800);
    }
  });
  it('sizes the light and crops the line for phones', () => {
    expect(torchRadius(390, 844)).toBe(150);
    expect(torchRadius(1280, 800)).toBeCloseTo(224);
    expect(lineViewBox(390)).not.toBe(lineViewBox(1280));
  });
  it('mounts the headline, the line with three prints, ENTER to /start, and the torch; unmount removes the listeners', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const page = createLandingPage({ reducedMotion: () => true });
    page.mount(host);
    expect(host.querySelector('.headline')!.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelectorAll('.line .sway')).toHaveLength(3);
    const enter = host.querySelector<HTMLAnchorElement>('a.enter')!;
    expect(enter.textContent).toBe(copy.landing.enter);
    expect(enter.getAttribute('href')).toBe('/start');
    expect(host.querySelector('.torch')).not.toBeNull();
    expect(host.textContent).toContain(copy.landing.caption(1996));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 100, clientY: 120 }));
    expect(host.querySelector<HTMLElement>('.lk-land')!.style.getPropertyValue('--x')).toBe('100px');
    page.unmount();
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 300, clientY: 120 }));
    expect(host.querySelector<HTMLElement>('.lk-land')!.style.getPropertyValue('--x')).toBe('100px');
  });
});

describe('choice screen', () => {
  it('opens the Composer on the side showing, flipping every 2.8 s', () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.append(host);
    const page = createStartPage({ reducedMotion: () => false });
    page.mount(host);
    const make = host.querySelector<HTMLAnchorElement>('#goMake')!;
    expect(make.textContent).toContain(copy.start.makeTape);
    expect(make.getAttribute('href')).toBe(composeHref('A'));
    vi.advanceTimersByTime(FLIP_PERIOD_MS);
    expect(make.getAttribute('href')).toBe(composeHref('B'));
    expect(host.querySelector('.flip')!.classList.contains('b')).toBe(true);
    vi.advanceTimersByTime(FLIP_PERIOD_MS);
    expect(make.getAttribute('href')).toBe(composeHref('A'));
    expect(host.querySelector('#goPlay')!.getAttribute('href')).toBe('/receive');
    page.unmount();
    vi.advanceTimersByTime(FLIP_PERIOD_MS);
    expect(make.getAttribute('href')).toBe(composeHref('A'));
  });
  it('does not flip under reduced motion', () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.append(host);
    createStartPage({ reducedMotion: () => true }).mount(host);
    vi.advanceTimersByTime(FLIP_PERIOD_MS * 3);
    expect(host.querySelector<HTMLAnchorElement>('#goMake')!.getAttribute('href')).toBe(composeHref('A'));
  });
});
