// @vitest-environment jsdom
// Task 5.3: the Composer page in jsdom against FakeAudioPort, a manual timer and a fake storage.
// Validates: Requirements 16.1, 16.5, 18.2, 18.5 to 18.7, 18.9, 18.10, 18.11, 18.13, 19.3, 19.5, 19.11 to 19.13,
// 20.2, 20.5, 20.6, 32.6, 34.6, 34.7
import axe from 'axe-core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONSENT_KEY, DRAFT_KEY, type StorageLike } from '../../../src/ui/composer/draftStore';
import { setPrefill } from '../../../src/ui/composer/prefill';
import type { TimerApi } from '../../../src/ui/composer/timer';
import * as copy from '../../../src/ui/copy';
import { createComposePage } from '../../../src/ui/pages/compose';
import type { RouteModule } from '../../../src/ui/routes';
import { TOKENS } from '../../../src/ui/tokens';
import { FakeAudioPort } from '../../support/fakeAudioPort';

class ManualTimer implements TimerApi {
  private next = 1;
  readonly pending = new Map<number, () => void>();
  set(callback: () => void): unknown {
    const id = this.next++;
    this.pending.set(id, callback);
    return id;
  }
  clear(handle: unknown): void {
    this.pending.delete(handle as number);
  }
  fire(): void {
    const due = [...this.pending.values()];
    this.pending.clear();
    for (const callback of due) callback();
  }
}

class FakeStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failWrites = false;
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('blocked');
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

let host: HTMLElement;
let port: FakeAudioPort;
let timer: ManualTimer;
let storage: FakeStorage;
let announced: { key: string; text: string }[];
let page: RouteModule;

function mount(options: { storage?: StorageLike | null } = {}): void {
  page = createComposePage({
    getPort: () => port,
    getStorage: () => (options.storage === undefined ? storage : options.storage),
    timer,
  });
  page.mount(host, {
    announce: (key, text) => announced.push({ key, text }),
    navigate: () => undefined,
  });
}

beforeEach(() => {
  document.body.replaceChildren();
  host = document.createElement('div');
  document.body.append(host);
  port = new FakeAudioPort();
  timer = new ManualTimer();
  storage = new FakeStorage();
  announced = [];
  mount();
});
afterEach(() => page.unmount());

const field = (name: string): HTMLInputElement | HTMLTextAreaElement => {
  const node = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
  if (!node) throw new Error(`no field ${name}`);
  return node;
};
function type(name: string, text: string): void {
  const node = field(name);
  node.value = text;
  node.dispatchEvent(new Event('input', { bubbles: true }));
}
const buttonByLabel = (label: string): HTMLButtonElement => {
  const b = [...host.querySelectorAll('button')].find((x) => x.textContent === label);
  if (!b) throw new Error(`no button ${label}`);
  return b;
};
const rec = (): HTMLButtonElement => buttonByLabel(copy.rec.key);
const consent = (): HTMLInputElement => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};
function fillValid(): void {
  type('title', 'A tape');
  type('from', 'Ann');
  type('to', 'Bo');
  type('letter', 'Dear Bo,\nhello');
}
const tabbable = (): Element[] =>
  [...host.querySelectorAll('input, textarea, button')].filter((e) => !(e as HTMLButtonElement).disabled && !e.closest('[hidden]'));

describe('labels and structure (R18.2, R32.6)', () => {
  it('gives every input and textarea an associated label, and hides the card art from assistive technology', () => {
    const controls = [...host.querySelectorAll('input, textarea')];
    expect(controls.length).toBeGreaterThanOrEqual(6);
    for (const control of controls) {
      const label = host.querySelector(`label[for="${control.id}"]`);
      expect(label, control.id).not.toBeNull();
      expect(label!.textContent).not.toBe('');
    }
    for (const mirror of host.querySelectorAll('.gt-mirror')) expect(mirror.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('svg.gt-cassette')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('points each field at its counter and message through aria-describedby', () => {
    const title = field('title');
    for (const id of title.getAttribute('aria-describedby')!.split(' ')) expect(host.querySelector(`#${id}`)).not.toBeNull();
  });

  it('keeps tab order the same as the card order', () => {
    const order = tabbable().map((e) => (e as HTMLInputElement).name || e.textContent || e.id);
    expect(order).toEqual(['title', 'from', 'to', 'date', copy.compose.addTrack, copy.compose.flipToBack, 'gt-draft-consent']);
  });

  it('declares 44 px targets in the tokens and uses them for fields, buttons and the checkbox row', () => {
    expect(TOKENS['tap-min']).toBe('44px');
    const css = readFileSync(join(process.cwd(), 'src/ui/pages/compose.css'), 'utf8');
    expect(css).toMatch(/\.gt-input,[\s\S]*?min-block-size: var\(--tap-min\)/);
    expect(css).toMatch(/\.gt-check \{[^}]*min-block-size: var\(--tap-min\)/);
    expect(css).toMatch(/\.gt-rec \{[^}]*min-block-size: var\(--rec-min\)/);
  });
});

describe('validation on the card (R19)', () => {
  it('keeps REC disabled until the tape is valid, then enables it', () => {
    expect(rec().disabled).toBe(true);
    expect(host.textContent).toContain(copy.validation.trioEmpty);
    fillValid();
    expect(rec().disabled).toBe(false);
    expect(host.textContent).not.toContain(copy.validation.trioEmpty);
  });

  it('highlights an unsupported character, keeps it, quotes it and disables REC', () => {
    fillValid();
    const smile = String.fromCodePoint(0x1f600);
    type('title', `Hi${smile}`);
    expect(field('title').value).toBe(`Hi${smile}`);
    const mark = field('title').closest('.gt-field')!.querySelector('.gt-mirror mark');
    expect(mark?.textContent).toBe(smile);
    expect(host.textContent).toContain(copy.validation.unsupportedCharQuoted(copy.compose.title, smile, 1));
    expect(rec().disabled).toBe(true);
    type('title', 'Hi');
    expect(rec().disabled).toBe(false);
    expect(field('title').closest('.gt-field')!.querySelector('mark')).toBeNull();
  });

  it('converts a close equivalent, shows a notice until the field changes, and does not block REC', () => {
    fillValid();
    type('title', `a${String.fromCharCode(0xa0)}b`);
    expect(field('title').value).toBe('a b');
    expect(host.textContent).toContain(copy.compose.converted(1));
    expect(rec().disabled).toBe(false);
    type('title', 'a b c');
    expect(host.textContent).not.toContain(copy.compose.converted(1));
  });

  it('shows "N of limit" and a too-long message beside the field', () => {
    type('title', 'x'.repeat(43));
    expect(field('title').closest('.gt-field')!.querySelector('.gt-counter')!.textContent).toBe(copy.compose.counter(43, 40));
    expect(host.textContent).toContain(copy.validation.tooLong(copy.compose.title, 40, 43));
    expect(rec().disabled).toBe(true);
  });

  it('announces a message once and not again when it is unchanged after another edit', () => {
    type('title', 'x'.repeat(43));
    const count = (text: string): number => announced.filter((a) => a.text === text).length;
    const text = copy.validation.tooLong(copy.compose.title, 40, 43);
    expect(count(text)).toBe(1);
    type('from', 'Ann'); // another field changes; the title message is unchanged
    expect(count(text)).toBe(1);
    type('title', 'x'.repeat(44));
    expect(count(copy.validation.tooLong(copy.compose.title, 40, 44))).toBe(1);
  });
});

describe('tracks (R18.5 to R18.7)', () => {
  const addButton = (): HTMLButtonElement => buttonByLabel(copy.compose.addTrack);

  it('adds a track and focuses it', () => {
    addButton().click();
    expect(document.activeElement).toBe(field('tracks[0]'));
    expect(host.querySelector(`label[for="${field('tracks[0]').id}"]`)!.textContent).toBe(copy.compose.track(1));
  });

  it('disables "Add track" at 10 and says so', () => {
    for (let i = 0; i < 10; i++) addButton().click();
    expect(addButton().disabled).toBe(true);
    expect(host.textContent).toContain(copy.compose.maxTracks);
    addButton().click();
    expect(host.querySelectorAll('[name^="tracks["]')).toHaveLength(10);
  });

  it('removes a track, keeps the order, and moves focus to the next track, or to "Add track" at the end', () => {
    for (let i = 0; i < 3; i++) addButton().click();
    type('tracks[0]', 'one');
    type('tracks[1]', 'two');
    type('tracks[2]', 'three');
    buttonByLabel(copy.compose.remove).click(); // the first Remove is track 1's
    expect(field('tracks[0]').value).toBe('two');
    expect(field('tracks[1]').value).toBe('three');
    expect(host.querySelectorAll('[name^="tracks["]')).toHaveLength(2);
    expect(document.activeElement).toBe(field('tracks[0]'));
    const removes = [...host.querySelectorAll<HTMLButtonElement>('button.gt-remove')];
    removes[1]!.click();
    expect(document.activeElement).toBe(addButton());
    expect(field('tracks[0]').value).toBe('two');
  });
});

describe('flip (R18.3, R18.4)', () => {
  it('swaps faces at once, keeps every value, and keeps all fields mounted', () => {
    type('title', 'Front');
    type('letter', 'Back');
    const letterSlot = field('letter').closest<HTMLElement>('.gt-jcard-slot')!;
    const titleSlot = field('title').closest<HTMLElement>('.gt-jcard-slot')!;
    expect(letterSlot.hidden).toBe(true);
    buttonByLabel(copy.compose.flipToBack).click();
    expect(letterSlot.hidden).toBe(false);
    expect(titleSlot.hidden).toBe(true);
    expect(field('title').value).toBe('Front');
    expect(field('letter').value).toBe('Back');
    buttonByLabel(copy.compose.flipToFront).click();
    expect(letterSlot.hidden).toBe(true);
    expect(titleSlot.hidden).toBe(false);
  });
});

describe('live duration (R20)', () => {
  const durationText = (): string => host.querySelector('.gt-duration')!.textContent ?? '';

  it('shows nothing until a valid tape has been encoded, then "this tape is N seconds long"', async () => {
    expect(host.querySelector<HTMLElement>('.gt-duration')!.hidden).toBe(true);
    fillValid();
    expect(port.encodeCalls).toHaveLength(0); // debounced
    timer.fire();
    expect(port.encodeCalls).toHaveLength(1);
    expect(port.encodeCalls[0]!.profile).toBe('standard');
    await flush();
    expect(durationText()).toBe(copy.compose.tapeLength(1));
  });

  it('marks the last duration outdated while the content is invalid, and unmarks it when valid again', async () => {
    fillValid();
    timer.fire();
    await flush();
    type('title', 'x'.repeat(43));
    expect(durationText()).toBe(copy.compose.tapeLengthOutdated(1));
    type('title', 'ok');
    timer.fire();
    await flush();
    expect(durationText()).toBe(copy.compose.tapeLength(1));
  });
});

describe('draft storage (R18.9, R18.10, R18.13, R34.6, R34.7)', () => {
  it('writes nothing to storage without consent', () => {
    fillValid();
    timer.fire();
    expect(storage.data.size).toBe(0);
    expect(consent().checked).toBe(false);
  });

  it('stores the draft after consent, restores it on the next visit, and deletes it on withdrawal with a confirmation', () => {
    fillValid();
    consent().checked = true;
    consent().dispatchEvent(new Event('change', { bubbles: true }));
    expect(storage.data.get(CONSENT_KEY)).toBe('1');
    type('title', 'Kept');
    timer.fire();
    expect(JSON.parse(storage.data.get(DRAFT_KEY)!).title).toBe('Kept');

    page.unmount();
    mount();
    expect(field('title').value).toBe('Kept');
    expect(consent().checked).toBe(true);

    consent().checked = false;
    consent().dispatchEvent(new Event('change', { bubbles: true }));
    expect(storage.data.size).toBe(0);
    expect(host.textContent).toContain(copy.compose.draftDeleted);
    expect(announced.some((a) => a.text === copy.compose.draftDeleted)).toBe(true);
  });

  it('keeps working in memory and says so when storage is blocked', () => {
    page.unmount();
    storage.failWrites = true;
    mount();
    consent().checked = true;
    consent().dispatchEvent(new Event('change', { bubbles: true }));
    expect(consent().checked).toBe(false);
    expect(host.textContent).toContain(copy.compose.draftNotSaved);
    fillValid();
    expect(rec().disabled).toBe(false);
  });

  it('works when storage does not exist at all', () => {
    page.unmount();
    mount({ storage: null });
    consent().checked = true;
    consent().dispatchEvent(new Event('change', { bubbles: true }));
    expect(host.textContent).toContain(copy.compose.draftNotSaved);
    type('title', 'still typing');
    expect(field('title').value).toBe('still typing');
  });

  it('keeps the draft in memory when the page is left and opened again (R26.6)', () => {
    type('title', 'Back soon');
    page.unmount();
    page.mount(host, { announce: () => undefined, navigate: () => undefined });
    expect(field('title').value).toBe('Back soon');
  });
});

describe('reply prefill (R16.1 to R16.5)', () => {
  it('opens with from and to swapped and everything else empty, once', () => {
    page.unmount();
    storage.setItem(CONSENT_KEY, '1');
    storage.setItem(DRAFT_KEY, JSON.stringify({ title: 'Old', from: 'x', to: 'y', date: '', tracks: ['t'], letter: 'old' }));
    setPrefill({ from: 'Ann', to: 'Bo' });
    mount();
    expect(field('from').value).toBe('Bo');
    expect(field('to').value).toBe('Ann');
    expect(field('title').value).toBe('');
    expect(field('letter').value).toBe('');
    expect(host.querySelectorAll('[name^="tracks["]')).toHaveLength(0);
    page.unmount();
    mount(); // a fresh page object, no prefill pending any more: the stored draft shows
    expect(field('title').value).toBe('Old');
  });

  it('keeps an over-long swapped name and shows the validation message beside it', () => {
    page.unmount();
    setPrefill({ from: 'x'.repeat(30), to: 'Bo' });
    mount();
    expect(field('to').value).toBe('x'.repeat(30));
    expect(host.textContent).toContain(copy.validation.tooLong(copy.compose.to, 24, 30));
  });
});

describe('accessibility scan', () => {
  it('has no serious or critical axe violations (colour contrast checked by the token tests)', async () => {
    fillValid();
    type('title', `Hi${String.fromCodePoint(0x1f600)}`);
    buttonByLabel(copy.compose.addTrack).click();
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    const bad = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`)).toEqual([]);
  });
});
