// The page frame, the same on every route: the room (dark wall, lit wall, warm light, grain), the
// header with the logo and a "← back" link (no other navigation), one h1, the main landmark, the
// not-found notice [R30.5], an error state with a next action [R30.6], and slots for the offline-ready
// chip and the update notice (filled by the service worker task).
//
// The room is dark on the landing and lit on every other route; pages never touch these layers
// except through the classes on the shell root: `lit`, `is-home`, and `fixed` (the warm light of
// the Fixing moment, set by the receive page).
import { createAnnouncer, type Announcer } from './announcer';
import * as copy from './copy';
import { SHARED_DEFS } from './look/art';
import type { RouterView } from './router';
import { type RouteDef } from './routes';
export interface Shell extends RouterView {
  readonly root: HTMLElement;
  readonly announcer: Announcer;
  setOfflineReady(ready: boolean): void;
  /** Shows the update notice with a Reload control; applying is the caller's job [R31.5]. */
  showUpdate(onReload: () => void): void;
}
export function createShell(doc: Document, mountPoint: HTMLElement): Shell {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    return node;
  };
  const root = el('div', 'gt-shell');
  const layers = ['lk-wall', 'lk-wall2', 'lk-warm'].map((name) => {
    const layer = el('div', name);
    layer.setAttribute('aria-hidden', 'true');
    return layer;
  });
  const defs = el('div', 'lk-defs');
  defs.setAttribute('aria-hidden', 'true');
  defs.innerHTML = SHARED_DEFS;
  const header = el('header', 'gt-header');
  const logo = el('a', 'lk-logo');
  logo.href = '/';
  logo.setAttribute('aria-label', copy.nav.logoLabel);
  const slash = el('i', '');
  slash.textContent = copy.nav.logoSlash;
  logo.append(doc.createTextNode(copy.nav.logoLeft), slash, doc.createTextNode(copy.nav.logoRight));
  const nav = el('nav', 'gt-nav');
  nav.setAttribute('aria-label', copy.nav.label);
  const back = el('a', 'lk-back');
  back.textContent = copy.nav.back;
  back.href = '/start';
  back.hidden = true;
  nav.append(back);
  const chip = el('span', 'gt-chip');
  chip.textContent = copy.nav.offlineReady;
  chip.hidden = true;
  header.append(logo, nav, chip);
  const update = el('div', 'gt-update');
  update.hidden = true;
  const main = el('main', 'gt-main');
  main.id = 'main';
  const heading = el('h1', 'gt-heading');
  heading.tabIndex = -1; // focus target after a navigation, not a tab stop
  const notice = el('p', 'gt-notice');
  notice.hidden = true;
  const content = el('div', 'gt-route');
  main.append(heading, notice, content);
  const announcer = createAnnouncer(doc);
  const grain = el('div', 'lk-grain');
  grain.setAttribute('aria-hidden', 'true');
  root.append(...layers, defs, header, update, main, announcer.element, grain);
  mountPoint.replaceChildren(root);
  let notFoundCount = 0;
  return {
    root,
    announcer,
    show(route: RouteDef, options): HTMLElement {
      heading.textContent = route.heading;
      doc.title = copy.app.documentTitle(route.heading);
      const home = route.id === 'home';
      root.classList.toggle('lit', !home);
      root.classList.toggle('is-home', home);
      root.classList.remove('fixed');
      back.hidden = home;
      back.href = route.id === 'start' ? '/' : '/start';
      notice.hidden = !options.notFound;
      notice.textContent = options.notFound ? copy.nav.notFound : '';
      if (options.notFound) {
        notFoundCount += 1;
        const key = `not-found:${notFoundCount}`; // a new key each time, so a second miss is announced too
        announcer.announce(key, copy.nav.notFound);
      }
      content.replaceChildren();
      // Restart the fade-in of the new screen.
      content.style.animation = 'none';
      void content.offsetWidth;
      content.style.removeProperty('animation');
      if (options.moveFocus) heading.focus();
      return content;
    },
    announce: (key, text) => announcer.announce(key, text),
    showError(retry: () => void): void {
      const message = el('p', 'gt-error');
      message.textContent = copy.nav.routeFailed;
      const again = el('button', 'gt-button');
      again.type = 'button';
      again.textContent = copy.actions.tryAgain;
      again.addEventListener('click', retry);
      content.replaceChildren(message, again);
    },
    setOfflineReady(ready: boolean): void {
      chip.hidden = !ready;
    },
    showUpdate(onReload: () => void): void {
      const message = el('span', 'gt-update-text');
      message.textContent = copy.nav.updateAvailable;
      const reload = el('button', 'gt-button');
      reload.type = 'button';
      reload.textContent = copy.nav.updateAction;
      reload.addEventListener('click', onReload);
      update.replaceChildren(message, reload);
      update.hidden = false;
    },
  };
}
