// @vitest-environment jsdom
// Task 6.2: the Tape-player page in jsdom, against FakeAudioPort. The decoder batches for the
// "Open it here" run come from encodePayload pushed through the real createDecoder.
// Validates: Requirements 22.9, 23.1 to 23.10, 24.1, 24.2, 24.7
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDecoder, encodePayload, type EncodedTrack } from '../../../src/modem';
import type { DecoderEvent, Payload, Result } from '../../../src/modem/types';
import * as copy from '../../../src/ui/copy';
import { encodeFragment } from '../../../src/ui/fragment';
import { sharedPermission } from '../../../src/ui/micMessages';
import { createPlayerPage } from '../../../src/ui/pages/player';
import { receiveUrl } from '../../../src/ui/receiveUrl';
import type { RouteModule } from '../../../src/ui/routes';
import { stubCanvasContext, type CanvasStub } from '../../support/canvasStub';
import { FakeAudioPort } from '../../support/fakeAudioPort';

const RATE = 48000;
const tape: Payload = { kind: 'tape', ...copy.demoTape, tracks: [...copy.demoTape.tracks] };

const encodedFragment = encodeFragment(tape);
if (!encodedFragment.ok) throw new Error(encodedFragment.reason);
const fragment = encodedFragment.value;
let batches: DecoderEvent[][];

let stub: CanvasStub;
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
const buttonByLabel = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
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

beforeAll(() => {
  const encoded = encodePayload(tape, { profile: 'standard', sampleRate: RATE });
  if (!encoded.ok) throw new Error(encoded.reason);
  const decoder = createDecoder({ sampleRate: RATE });
  batches = [];
  for (let at = 0; at < encoded.value.samples.length; at += 4096) {
    const events = decoder.push(encoded.value.samples.subarray(at, at + 4096));
    if (events.length > 0) batches.push(events);
  }
  const rest = decoder.flush();
  if (rest.length > 0) batches.push(rest);
});
beforeEach(() => {
  stub = stubCanvasContext();
  replaceState = vi.spyOn(window.history, 'replaceState');
  sharedPermission.permissionConfirmed = true;
});
afterEach(() => {
  page?.unmount();
  replaceState.mockRestore();
  stub.restore();
  sharedPermission.permissionConfirmed = false;
});
afterAll(() => {
  document.body.innerHTML = '';
});

describe('a valid link (R23.1, R23.3, R23.4, R23.7, R23.10, R24.1, R24.2)', () => {
  it('shows a closed envelope with title and from only, never the letter or tracks', () => {
    mount(`#${fragment}`, true);
    expect(text()).toContain(copy.demoTape.title);
    expect(text()).toContain(copy.demoTape.from);
    expect(text()).toContain(copy.player.closedEnvelope);
    expect(text()).not.toContain(copy.demoTape.letter);
    for (const t of copy.demoTape.tracks) expect(text()).not.toContain(t);
    expect(text()).not.toContain(copy.player.damagedLink);
  });

  it('removes the fragment with history.replaceState once the payload is held', () => {
    mount(`#${fragment}`, true);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/play');
  });

  it('encodes locally with the link profile and the 10 s timeout; both controls wait for it', async () => {
    mount(`#${fragment}`, true);
    expect(port.encodeCalls).toHaveLength(1);
    expect(port.encodeCalls[0]!.timeoutMs).toBe(10_000);
    expect(port.encodeCalls[0]!.profile).toBe('standard');
    expect(port.encodeCalls[0]!.payload).toEqual(tape);
    expect(buttonByLabel(copy.player.play)?.disabled).toBe(true);
    expect(buttonByLabel(copy.player.openHere)?.disabled).toBe(true);
    port.encodeCalls[0]!.result.resolve(track());
    await until(() => buttonByLabel(copy.player.play)?.disabled === false);
    expect(buttonByLabel(copy.player.openHere)?.disabled).toBe(false);
  });

  it('shows a QR of the Receive URL only, with the hand-off line', async () => {
    mount(`#${fragment}`);
    expect(text()).toContain(copy.player.openElsewhere);
    await until(() => host.querySelector('canvas.gt-qr') !== null);
    const canvas = host.querySelector<HTMLCanvasElement>('canvas.gt-qr')!;
    expect(canvas.getAttribute('aria-label')).toBe(copy.qr.label);
    expect(canvas.width).toBe(canvas.height);
    expect(receiveUrl(window.location.origin)).toBe(`${window.location.origin}/receive`);
    expect(host.innerHTML).not.toContain(fragment); // no payload text anywhere on the page
  });

  it('"Play the tape" plays once through the speaker and never opens the microphone', async () => {
    mount(`#${fragment}`);
    await until(() => buttonByLabel(copy.player.play)?.disabled === false);
    buttonByLabel(copy.player.play)!.click();
    await until(() => port.playCalls.length === 1);
    expect(port.listenCalls).toHaveLength(0);
    expect(buttonByLabel(copy.player.play)?.disabled).toBe(true); // not twice at once
    expect(buttonByLabel(copy.player.openHere)?.disabled).toBe(true);
    port.playCalls[0]!.ended.resolve();
    await until(() => buttonByLabel(copy.player.play)?.disabled === false);
    expect(port.playCalls).toHaveLength(1);
  });

  it('stops playback when the page is left', async () => {
    mount(`#${fragment}`);
    await until(() => buttonByLabel(copy.player.play)?.disabled === false);
    buttonByLabel(copy.player.play)!.click();
    await until(() => port.playCalls.length === 1);
    page.unmount();
    expect(port.playCalls[0]!.stopCalls).toBe(1);
  });
});

describe('"Open it here" (R23.8, R23.9)', () => {
  it('keeps the letter and tracks out of the DOM until complete, then shows them', async () => {
    mount(`#${fragment}`);
    await until(() => buttonByLabel(copy.player.openHere)?.disabled === false);
    buttonByLabel(copy.player.openHere)!.click();
    await until(() => port.listenCalls.length === 1);
    await until(() => port.playCalls.length === 1); // the same loop as the demo: it plays and listens
    const last = batches.findIndex((b) => b.some((e) => e.type === 'complete'));
    expect(last).toBeGreaterThan(0);
    for (const b of batches.slice(0, last)) port.pushBatch(b);
    await sleep(100);
    expect(text()).not.toContain(copy.demoTape.letter);
    for (const t of copy.demoTape.tracks) expect(text()).not.toContain(t);
    for (const b of batches.slice(last)) port.pushBatch(b);
    await until(() => text().includes(copy.demoTape.letter));
    for (const t of copy.demoTape.tracks) expect(text()).toContain(t);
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
    expect(copy.player.damagedLink).toContain('damaged or incomplete');
    expect(receiveLinks()).toHaveLength(1);
    expect(buttonByLabel(copy.player.play)).toBeUndefined();
    expect(buttonByLabel(copy.player.openHere)).toBeUndefined();
    expect(text()).not.toContain(copy.demoTape.title);
    expect(port.encodeCalls).toHaveLength(0);
    expect(port.playCalls).toHaveLength(0);
    expect(replaceState).not.toHaveBeenCalled();
  });

  it('a reload after replaceState finds no fragment and shows the damaged state', () => {
    mount('');
    expect(text()).toContain(copy.player.damagedLink);
  });
});

describe('the tape cannot be prepared (R23.5)', () => {
  it.each([
    ['an encode failure', (): void => port.encodeCalls[0]!.result.resolve({ ok: false, reason: 'failed' })],
    ['a timeout', (): void => port.encodeCalls[0]!.result.resolve({ ok: false, reason: 'timeout' })],
    ['a rejected call', (): void => port.encodeCalls[0]!.result.reject(new Error('worker died'))],
  ])('%s: message, both controls disabled, Receive link', async (_name, settle) => {
    mount(`#${fragment}`, true);
    settle();
    await until(() => text().includes(copy.player.couldNotPrepare));
    expect(buttonByLabel(copy.player.play)?.disabled).toBe(true);
    expect(buttonByLabel(copy.player.openHere)?.disabled).toBe(true);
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
    await until(() => buttonByLabel(copy.player.play)?.disabled === false);
    expect(await check()).toEqual([]);
    page.unmount();
    mount('');
    expect(await check()).toEqual([]);
  });
});
