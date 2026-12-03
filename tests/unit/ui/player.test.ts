// @vitest-environment jsdom
// Redesign P1: the tape-player page (`/play#…`) in jsdom, against FakeAudioPort: the finished cassette
// with a single play button. Validates: Requirements 22.9, 23.1 to 23.10
import axe from 'axe-core';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EncodedTrack } from '../../../src/modem';
import type { Payload, Result } from '../../../src/modem/types';
import * as copy from '../../../src/ui/copy';
import { encodeFragment } from '../../../src/ui/fragment';
import { cassetteFor, createPlayerPage } from '../../../src/ui/pages/player';
import type { RouteModule } from '../../../src/ui/routes';
import { FakeAudioPort } from '../../support/fakeAudioPort';
const RATE = 48000;
const tape: Payload = { kind: 'tape', ...copy.demoTape, tracks: [...copy.demoTape.tracks] };
const ghost: Payload = { kind: 'ghost', message: 'Shelter open at Sayles Hall.' };
const fragmentOf = (payload: Payload): string => {
  const f = encodeFragment(payload);
  if (!f.ok) throw new Error(f.reason);
  return f.value;
};
const fragment = fragmentOf(tape);
let port: FakeAudioPort;
let page: RouteModule;
let host: HTMLElement;
let replaceState: ReturnType<typeof vi.spyOn>;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`condition not met in time: ${host.textContent}`);
    await sleep(10);
  }
}
const play = (): HTMLButtonElement | null => host.querySelector<HTMLButtonElement>('.player-play');
const text = (): string => host.textContent ?? '';
const receiveLinks = (): HTMLAnchorElement[] => [...host.querySelectorAll<HTMLAnchorElement>('a')].filter((a) => a.getAttribute('href') === '/receive');
function mount(hash: string, manual = false): void {
  port = new FakeAudioPort({ manual });
  document.body.innerHTML = '<main><h1>Ghost Tape</h1><div id="host"></div></main>';
  host = document.querySelector<HTMLElement>('#host')!;
  page = createPlayerPage({ getPort: () => port, getFragment: () => hash });
  void page.mount(host, { announce: () => undefined, navigate: () => undefined });
}
const track = (): Result<EncodedTrack> => ({ ok: true, value: { samples: new Float32Array(RATE), durationSec: 1 } });
beforeEach(() => {
  replaceState = vi.spyOn(window.history, 'replaceState');
});
afterEach(() => {
  page?.unmount();
  replaceState.mockRestore();
});
afterAll(() => {
  document.body.innerHTML = '';
});
describe('the cassette', () => {
  it('labels a letter "to {name}" and an urgent message with the stamp', () => {
    expect(cassetteFor({ ...tape, to: 'Dear Sam,' })).toEqual({ side: 'A', label: copy.make.labelA('Sam') });
    expect(cassetteFor({ ...tape, to: '' })).toEqual({ side: 'A', label: copy.make.labelFallback });
    expect(cassetteFor(ghost)).toEqual({ side: 'B', label: copy.make.stamp });
  });
});
describe('a valid link (R23.1, R23.3, R23.4, R23.7, R23.10)', () => {
  it('shows the finished cassette and one play button, never the letter or tracks', () => {
    mount(`#${fragment}`, true);
    expect(host.querySelector('.cassBig')).not.toBeNull();
    expect(text()).toContain(copy.make.labelA(copy.demoTape.to));
    expect(host.querySelectorAll('button')).toHaveLength(1);
    expect(text()).not.toContain(copy.demoTape.letter);
    for (const t of copy.demoTape.tracks) expect(text()).not.toContain(t);
    expect(text()).not.toContain(copy.player.damagedLink);
  });
  it('shows the black B cassette for an urgent link', () => {
    mount(`#${fragmentOf(ghost)}`, true);
    expect(text()).toContain(copy.make.stamp);
    expect(text()).not.toContain(ghost.message);
  });
  it('removes the fragment with history.replaceState once the payload is held', () => {
    mount(`#${fragment}`, true);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/play');
  });
  it('encodes locally with the link profile and the 10 s timeout; the button waits for it', async () => {
    mount(`#${fragment}`, true);
    expect(port.encodeCalls).toHaveLength(1);
    expect(port.encodeCalls[0]!.timeoutMs).toBe(10_000);
    expect(port.encodeCalls[0]!.profile).toBe('standard');
    expect(port.encodeCalls[0]!.payload).toEqual(tape);
    expect(play()!.disabled).toBe(true);
    port.encodeCalls[0]!.result.resolve(track());
    await until(() => play()!.disabled === false);
  });
  it('plays once through the speaker, spins the reels meanwhile, and never opens the microphone', async () => {
    mount(`#${fragment}`);
    await until(() => play()!.disabled === false);
    play()!.click();
    await until(() => port.playCalls.length === 1);
    expect(port.listenCalls).toHaveLength(0);
    expect(play()!.disabled).toBe(true); // not twice at once
    expect(host.querySelector('.gt-player')!.classList.contains('spinning')).toBe(true);
    port.playCalls[0]!.ended.resolve();
    await until(() => play()!.disabled === false);
    expect(host.querySelector('.gt-player')!.classList.contains('spinning')).toBe(false);
    expect(port.playCalls).toHaveLength(1);
  });
  it('stops playback when the page is left', async () => {
    mount(`#${fragment}`);
    await until(() => play()!.disabled === false);
    play()!.click();
    await until(() => port.playCalls.length === 1);
    page.unmount();
    expect(port.playCalls[0]!.stopCalls).toBe(1);
  });
});
describe('links that cannot be opened (R22.9, R23.2)', () => {
  const bad: [string, string][] = [
    ['empty', ''],
    ['only a hash', '#'],
    ['unknown version', `#2${fragment.slice(1)}`],
    ['bad characters', `#${fragment.slice(0, 20)}+/=${fragment.slice(23)}`],
    ['truncated', `#${fragment.slice(0, fragment.length - 7)}`],
  ];
  it.each(bad)('%s: damaged message, Receive link, no controls, no audio, address left alone', (_name, hash) => {
    mount(hash);
    expect(text()).toContain(copy.player.damagedLink);
    expect(receiveLinks()).toHaveLength(1);
    expect(play()).toBeNull();
    expect(host.querySelector('.cassBig')).toBeNull();
    expect(port.encodeCalls).toHaveLength(0);
    expect(port.playCalls).toHaveLength(0);
    expect(replaceState).not.toHaveBeenCalled();
  });
});
describe('the tape cannot be prepared (R23.5)', () => {
  it.each([
    ['an encode failure', (): void => port.encodeCalls[0]!.result.resolve({ ok: false, reason: 'failed' })],
    ['a timeout', (): void => port.encodeCalls[0]!.result.resolve({ ok: false, reason: 'timeout' })],
    ['a rejected call', (): void => port.encodeCalls[0]!.result.reject(new Error('worker died'))],
  ])('%s: message, button disabled, Receive link', async (_name, settle) => {
    mount(`#${fragment}`, true);
    settle();
    await until(() => text().includes(copy.player.couldNotPrepare));
    expect(play()!.disabled).toBe(true);
    expect(receiveLinks().filter((a) => !a.closest('[hidden]'))).toHaveLength(1);
    expect(port.playCalls).toHaveLength(0);
  });
});
describe('accessibility', () => {
  it('has no serious or critical axe violations (valid and damaged)', async () => {
    const check = async (): Promise<string[]> => {
      const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
      return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    };
    mount(`#${fragment}`);
    await until(() => play()!.disabled === false);
    expect(await check()).toEqual([]);
    page.unmount();
    mount('');
    expect(await check()).toEqual([]);
  });
});
