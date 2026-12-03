// @vitest-environment jsdom
// Task 1.4: the shell on all five paths, the nav, the not-found notice, the error state.
// Validates: Requirements 30.1, 30.4, 30.5, 30.6, 32.7
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boot, type App } from '../../../src/ui/app';
import * as copy from '../../../src/ui/copy';
import { ROUTES } from '../../../src/ui/routes';

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
let app: App | undefined;
let root: HTMLElement;

async function open(path: string): Promise<void> {
  window.history.replaceState(null, '', path);
  app = await boot(root, window);
  await tick();
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  root = document.querySelector<HTMLElement>('#app')!;
});

afterEach(() => {
  app?.router.dispose();
  app = undefined;
});

describe('shell on every route', () => {
  it.each(ROUTES.map((r) => [r.path, r.heading] as const))('%s renders one h1, one main and the nav', async (path, heading) => {
    await open(path);
    const h1s = root.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]!.textContent).toBe(heading);
    expect(root.querySelectorAll('main')).toHaveLength(1);
    // No navigation beyond the logo and "← back" (redesign): the back link is hidden on the landing.
    const nav = root.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe(copy.nav.label);
    expect(root.querySelector<HTMLAnchorElement>('.lk-logo')!.getAttribute('href')).toBe('/');
    const back = root.querySelector<HTMLAnchorElement>('.lk-back')!;
    expect(back.hidden).toBe(path === '/');
    expect(back.getAttribute('href')).toBe(path === '/start' ? '/' : '/start');
    expect(root.firstElementChild!.classList.contains('lit')).toBe(path !== '/');
    expect(root.querySelector('.gt-notice')!.hasAttribute('hidden')).toBe(true);
    expect(window.location.pathname).toBe(path);
  });

  it('shows the back link only on inner screens and lights the room there', async () => {
    await open('/receive');
    expect(root.querySelector<HTMLElement>('.lk-back')!.hidden).toBe(false);
    expect(root.firstElementChild!.classList.contains('is-home')).toBe(false);
  });

  it('exposes one polite live region and the offline and update slots', async () => {
    await open('/');
    expect(root.querySelectorAll('[role="status"][aria-live="polite"]')).toHaveLength(1);
    const chip = root.querySelector<HTMLElement>('.gt-chip')!;
    expect(chip.hidden).toBe(true);
    app!.shell.setOfflineReady(true);
    expect(chip.hidden).toBe(false);
    expect(chip.textContent).toBe(copy.nav.offlineReady);
    let reloads = 0;
    app!.shell.showUpdate(() => (reloads += 1));
    root.querySelector<HTMLButtonElement>('.gt-update button')!.click();
    expect(reloads).toBe(1);
  });
});

describe('not-found notice', () => {
  it('shows home, the notice and the nav, replaces the URL and announces once', async () => {
    await open('/nowhere');
    expect(root.querySelector('h1')!.textContent).toBe(copy.landing.heading);
    const notice = root.querySelector<HTMLElement>('.gt-notice')!;
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toBe(copy.nav.notFound);
    expect(root.querySelector('nav')).not.toBeNull();
    expect(window.location.pathname).toBe('/');
    expect(Array.from(root.querySelectorAll('[role="status"] p'), (p) => p.textContent)).toEqual([copy.nav.notFound]);
  });
});

describe('error state', () => {
  it('offers a retry control and keeps the nav (R30.6)', async () => {
    await open('/');
    app!.shell.showError(() => undefined);
    const button = root.querySelector<HTMLButtonElement>('.gt-route button')!;
    expect(button.textContent).toBe(copy.actions.tryAgain);
    expect(root.querySelector('nav a')).not.toBeNull();
  });
});
