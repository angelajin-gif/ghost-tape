// @vitest-environment jsdom
// Redesign P0-3: the Composer (tabs, ruled letter, telegram, Complete, cassette, send, save, ON AIR).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_DRAFT, type Draft } from '../../../src/ui/composer/draft';
import { labelName, letterOnly, MIN_RULES, mountMake, RULE_PX, rulesFor, todayIso, type MakeHandle, type Side } from '../../../src/ui/composer/makeView';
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
/** A fixed local time, so the date written on the tape can be checked. */
const NOW = new Date(2026, 11, 3, 23, 59, 30);
function open(side: Side = 'A', env: { share?: boolean; draft?: Draft; now?: () => Date } = {}): void {
  port = new FakeAudioPort();
  handle = mountMake({
    doc: document,
    host,
    port,
    announce: () => undefined,
    initial: { draft: env.draft ?? EMPTY_DRAFT, message: '' },
    now: env.now ?? ((): Date => NOW),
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

describe('the tape of a letter', () => {
  it('formats today as YYYY-MM-DD in local time, with zero padding', () => {
    expect(todayIso(new Date(2026, 0, 5, 3, 4))).toBe('2026-01-05');
    expect(todayIso(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
  });
  it('keeps only to, the letter and the signature from a draft', () => {
    const old: Draft = { title: 'T', from: 'F', to: 'To', date: '2000-01-01', tracks: ['a', 'b'], letter: 'L' };
    expect(letterOnly(old, '2026-12-03')).toEqual({ title: '', from: 'F', to: 'To', date: '2026-12-03', tracks: [], letter: 'L' });
  });
});
describe('side A', () => {
  it('shows the letter first, with no songs link and no song fields, and every field labelled', () => {
    open();
    expect(host.querySelector<HTMLElement>('.sheet')!.hidden).toBe(false);
    expect(host.querySelector<HTMLElement>('.telegram')!.hidden).toBe(true);
    expect(host.querySelector('.songs-link')).toBeNull();
    expect(host.querySelector('.songs')).toBeNull();
    // The sheet has exactly three fields: "Dear …", the letter and the signature.
    expect([...host.querySelectorAll('.sheet input, .sheet textarea')].map((e) => e.className)).toEqual(['to', 'body', 'sign']);
    for (const label of [copy.make.toLabel, copy.make.letterLabel, copy.make.signLabel]) expect(host.querySelector(`[aria-label="${label}"]`)).not.toBeNull();
  });
  it('makes a tape with an empty title, no tracks and today\'s date', async () => {
    open();
    type('.to', 'Dear Sam,');
    type('.body', 'Hello from the static.');
    type('.sign', '— Angela');
    complete();
    await settle();
    expect(port.encodeCalls).toHaveLength(1);
    expect(port.encodeCalls[0]!.payload).toEqual({ kind: 'tape', title: '', from: '— Angela', to: 'Dear Sam,', date: '2026-12-03', tracks: [], letter: 'Hello from the static.' });
  });
  it('ignores a title, tracks and date left in an older draft', async () => {
    open('A', { draft: { title: 'Old mix', from: 'Ann', to: 'Dear Bo,', date: '2001-02-03', tracks: ['Secret song', 'Another'], letter: 'Hello' } });
    expect(handle!.getMemory().draft).toMatchObject({ title: '', tracks: [], date: '2026-12-03' });
    complete();
    await settle();
    expect(port.encodeCalls[0]!.payload).toMatchObject({ title: '', tracks: [], date: '2026-12-03', from: 'Ann', to: 'Dear Bo,' });
    // Nothing of the old songs reaches the link either.
    iconByLabel(copy.make.send).click();
    await settle();
    expect(copied[0]).toMatch(/^https:\/\/example\.org\/play#/);
  });
  it('writes the day the tape is made, also when the page was opened the day before', async () => {
    let clock = new Date(2026, 11, 3, 23, 59, 59);
    open('A', { now: () => clock });
    type('.to', 'Dear Sam,');
    type('.body', 'Hello');
    clock = new Date(2026, 11, 4, 0, 0, 5);
    complete();
    await settle();
    expect(port.encodeCalls[0]!.payload).toMatchObject({ date: '2026-12-04' });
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
