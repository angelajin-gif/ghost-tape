// @vitest-environment jsdom
// Redesign P0-3: the Composer (tabs, ruled letter, telegram, Complete, cassette, send, save, ON AIR).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_DRAFT } from '../../../src/ui/composer/draft';
import { labelName, MIN_RULES, mountMake, RULE_PX, rulesFor, type MakeHandle, type Side } from '../../../src/ui/composer/makeView';
import * as copy from '../../../src/ui/copy';
import { sideFromSearch } from '../../../src/ui/pages/compose';
import { FakeAudioPort } from '../../support/fakeAudioPort';

let host: HTMLElement;
let port: FakeAudioPort;
let handle: MakeHandle | undefined;
let saved: { blob: Blob; name: string }[];
let copied: string[];
const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};
function open(side: Side = 'A', env: { share?: boolean } = {}): void {
  port = new FakeAudioPort();
  handle = mountMake({
    doc: document,
    host,
    port,
    announce: () => undefined,
    initial: { draft: EMPTY_DRAFT, message: '' },
    side,
    sendLinkEnv: {
      origin: 'https://example.org',
      writeText: (text) => {
        copied.push(text);
        return Promise.resolve();
      },
      ...(env.share ? { share: (data: { url: string }) => (copied.push(`shared ${data.url}`), Promise.resolve()) } : {}),
    },
    save: (blob, name) => void saved.push({ blob, name }),
    reducedMotion: () => true,
  });
}
beforeEach(() => {
  document.body.replaceChildren();
  host = document.createElement('div');
  document.body.append(host);
  saved = [];
  copied = [];
});
afterEach(() => {
  handle?.dispose();
  handle = undefined;
});
function type(selector: string, text: string): void {
  const node = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  node.value = text;
  node.dispatchEvent(new Event('input', { bubbles: true }));
}
const complete = (): void => host.querySelector<HTMLButtonElement>('.complete')!.click();
const mk = (): HTMLElement => host.querySelector<HTMLElement>('.mk')!;
const iconByLabel = (label: string): HTMLButtonElement => host.querySelector<HTMLButtonElement>(`.acts [aria-label="${label}"]`)!;

describe('pure helpers', () => {
  it('rounds the letter box to whole rules, between the minimum and the cap', () => {
    expect(rulesFor(0, 12)).toBe(MIN_RULES);
    expect(rulesFor(RULE_PX * 7 - 3, 12)).toBe(7);
    expect(rulesFor(RULE_PX * 40, 12)).toBe(12);
    expect(rulesFor(RULE_PX * 40, 2)).toBe(MIN_RULES);
  });
  it('turns the "to" line into a cassette name', () => {
    expect(labelName('Dear Sam,')).toBe('Sam');
    expect(labelName('dear')).toBe('');
    expect(labelName('A very long name that does not fit')).toHaveLength(16);
  });
  it('reads the side from the query', () => {
    expect(sideFromSearch('?side=B')).toBe('B');
    expect(sideFromSearch('?side=A')).toBe('A');
    expect(sideFromSearch('')).toBe('A');
  });
});

describe('side A', () => {
  it('shows the letter first, with songs hidden, and every field labelled', () => {
    open();
    expect(host.querySelector<HTMLElement>('.sheet')!.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>('.telegram')!.hidden).toBe(true);
    expect(host.querySelector<HTMLElement>('.songs')!.hidden).toBe(true);
    for (const label of [copy.make.toLabel, copy.make.letterLabel, copy.make.signLabel]) expect(host.querySelector(`[aria-label="${label}"]`)).not.toBeNull();
    host.querySelector<HTMLButtonElement>('.songs-link')!.click();
    expect(host.querySelector<HTMLElement>('.songs')!.hidden).toBe(false);
  });
  it('does not complete an empty letter and says why, inline', async () => {
    open();
    complete();
    await settle();
    expect(port.encodeCalls).toHaveLength(0);
    expect(mk().classList.contains('folded')).toBe(false);
    expect(host.querySelector('.errors .gt-msg')).not.toBeNull();
  });
  it('folds the paper into a red A cassette and makes the real ghost track', async () => {
    open();
    type('.to', 'Dear Sam,');
    type('.body', 'Hello from the static.');
    type('.sign', '— Angela');
    complete();
    await settle();
    expect(port.encodeCalls).toHaveLength(1);
    expect(port.encodeCalls[0]!.payload).toMatchObject({ kind: 'tape', to: 'Dear Sam,', from: '— Angela', letter: 'Hello from the static.' });
    expect(port.encodeCalls[0]!.profile).toBe('standard');
    expect(mk().classList.contains('done')).toBe(true);
    expect(host.querySelector('.cassBig')!.textContent).toContain(copy.make.labelA('Sam'));
    expect(host.querySelector('.cassBig')!.textContent).not.toContain(copy.make.stamp);
    expect(host.querySelector<HTMLElement>('.onair')!.hidden).toBe(true);
    expect(port.playCalls).toHaveLength(1);
  });
  it('sends a link and saves the audio from two icon buttons', async () => {
    open();
    type('.to', 'Dear Sam,');
    type('.body', 'Hello from the static.');
    complete();
    await settle();
    expect(host.querySelectorAll('.acts button')).toHaveLength(2);
    iconByLabel(copy.make.send).click();
    await settle();
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatch(/^https:\/\/example\.org\/play#/);
    iconByLabel(copy.make.save).click();
    await settle();
    expect(saved).toHaveLength(1);
    expect(saved[0]!.name.endsWith('.wav')).toBe(true);
  });
  it('shares instead of copying where the browser can', async () => {
    open('A', { share: true });
    type('.to', 'Dear Sam,');
    type('.body', 'Hello');
    complete();
    await settle();
    iconByLabel(copy.make.send).click();
    await settle();
    expect(copied[0]).toMatch(/^shared https:\/\/example\.org\/play#/);
  });
  it('keeps the work in memory for the page', () => {
    open();
    type('.to', 'Dear Sam,');
    expect(handle!.getMemory().draft.to).toBe('Dear Sam,');
  });
});

describe('side B', () => {
  it('shows the telegram and uses the broadcast carrier for a ghost payload', async () => {
    open('B');
    expect(host.querySelector<HTMLElement>('.telegram')!.hidden).toBe(false);
    expect(host.querySelector<HTMLTextAreaElement>('.msg')!.maxLength).toBe(140);
    type('.msg', 'Shelter open at Sayles Hall.');
    complete();
    await settle();
    expect(port.encodeCalls[0]!.payload).toEqual({ kind: 'ghost', message: 'Shelter open at Sayles Hall.' });
    expect(port.encodeCalls[0]!.profile).toBe('robust');
    expect(host.querySelector('.cassBig')!.textContent).toContain(copy.make.stamp);
    expect(host.querySelector<HTMLElement>('.onair')!.hidden).toBe(false);
  });
  it('ON AIR starts the looping broadcast with rings, and pressing again stops it', async () => {
    open('B');
    type('.msg', 'Shelter open at Sayles Hall.');
    complete();
    await settle();
    const onAir = host.querySelector<HTMLButtonElement>('.onair')!;
    onAir.click();
    await settle();
    expect(mk().classList.contains('airing')).toBe(true);
    expect(onAir.getAttribute('aria-pressed')).toBe('true');
    expect(port.scheduleCalls.length).toBeGreaterThanOrEqual(2);
    onAir.click();
    expect(mk().classList.contains('airing')).toBe(false);
    expect(onAir.getAttribute('aria-pressed')).toBe('false');
  });
  it('switching tabs drops the cassette and returns to the sheet', async () => {
    open('B');
    type('.msg', 'Hello there');
    complete();
    await settle();
    host.querySelector<HTMLButtonElement>('.tabs button')!.click();
    expect(mk().classList.contains('done')).toBe(false);
    expect(handle!.getSide()).toBe('A');
  });
});
