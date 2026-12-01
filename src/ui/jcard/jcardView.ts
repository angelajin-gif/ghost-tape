// The J-card component (ghost-tape-ui design, "One component for both worlds"; R6.4, R14.1, R14.2, R18.12).
//
// `develop` mode is the Darkroom's: empty slot containers sized from the shared `jcardLayout`
// rectangles, and real DOM text written into them only from a verified tape. The Composer's `edit`
// mode (real inputs in the same slots) arrives with the composer task and reuses these classes.
// Slots may grow past their minimum height, so nothing is clipped when the serif text wraps
// differently from the fixed grain cells.

import * as copy from '../copy';
import type { Tape } from '../../modem/types';
import type { JCardLayout, JCardSlot } from './jcardLayout';

export type JCardMode = 'develop';

export interface JCardView {
  readonly mode: JCardMode;
  readonly element: HTMLElement;
  /** (Re)builds the empty slot containers for a layout. Developed text, if any, is kept and re-attached. */
  layout(layout: JCardLayout): void;
  /** Writes the Developed text from a verified tape into the slots. Written once per tape object. */
  setDeveloped(tape: Tape): void;
  /** Removes the Developed text (Start over). */
  clearDeveloped(): void;
}

export function createJCardView(doc: Document, mode: JCardMode = 'develop'): JCardView {
  const root = doc.createElement('div');
  root.className = 'gt-jcard';
  root.dataset.mode = mode;

  const slotEls: HTMLElement[] = [];
  let currentSlots: readonly JCardSlot[] = [];
  let developed: Tape | undefined;

  /** `dev` marks Developed text: the Darkroom hides it until the Fixing moment ends. */
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string, dev = false): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    if (dev) node.classList.add('gt-dev');
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const labelled = (label: string, value: string, className: string): HTMLElement => {
    const line = el('p', className, undefined, true);
    line.append(el('span', 'gt-jcard-label', label), doc.createTextNode(' '), el('span', 'gt-jcard-value', value));
    return line;
  };

  /** Developed content of one slot, or undefined when the slot has none (for example a tape without a date). */
  const contentFor = (slot: JCardSlot, tape: Tape): HTMLElement | undefined => {
    switch (slot.kind) {
      case 'title':
        return tape.title === '' ? undefined : el('h2', 'gt-jcard-title', tape.title, true);
      case 'from':
        return tape.from === '' ? undefined : labelled(copy.compose.from, tape.from, 'gt-jcard-from');
      case 'to':
        return tape.to === '' ? undefined : labelled(copy.compose.to, tape.to, 'gt-jcard-to');
      case 'date':
        return tape.date === undefined ? undefined : labelled(copy.compose.date, tape.date, 'gt-jcard-date');
      case 'track': {
        const name = tape.tracks[slot.index];
        // `white-space: pre-wrap` in the CSS keeps each line break (R14.1).
        return name === undefined ? undefined : labelled(copy.compose.track(slot.index + 1), name, 'gt-jcard-track');
      }
      case 'letter':
        return tape.letter === '' ? undefined : el('p', 'gt-jcard-letter', tape.letter, true);
    }
  };

  const fill = (): void => {
    if (!developed) return;
    currentSlots.forEach((slot, i) => {
      const content = contentFor(slot, developed!);
      const container = slotEls[i];
      if (container && content) container.replaceChildren(content);
    });
  };

  return {
    mode,
    element: root,
    layout(layout) {
      currentSlots = layout.slots;
      slotEls.length = 0;
      const nodes: HTMLElement[] = [];
      for (const slot of layout.slots) {
        const container = el('div', 'gt-jcard-slot');
        container.dataset.slot = slot.kind;
        container.style.setProperty('min-height', `${slot.heightPx}px`);
        slotEls.push(container);
        nodes.push(container);
      }
      root.replaceChildren(...nodes);
      fill();
    },
    setDeveloped(tape) {
      if (developed === tape) return;
      developed = tape;
      fill();
    },
    clearDeveloped() {
      developed = undefined;
      for (const container of slotEls) container.replaceChildren();
    },
  };
}
