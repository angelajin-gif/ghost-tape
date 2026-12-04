// @vitest-environment jsdom
// Task 6.3: the Side B Broadcaster in jsdom, against FakeAudioPort and its injected clock.
// Validates: Requirements 13.1, 26.1 to 26.6, 28.1 to 28.13, 29.1, 29.2
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { suggestBroadcast } from '../../../src/ui/composer/broadcastSuggest';
import { setBroadcastSeed, takeBroadcastSeed } from '../../../src/ui/composer/prefill';
import { createComposePage } from '../../../src/ui/pages/compose';
import * as copy from '../../../src/ui/copy';
import { createBroadcastPage } from '../../../src/ui/pages/broadcast';
import type { RouteModule } from '../../../src/ui/routes';
import { stubCanvasContext, type CanvasStub } from '../../support/canvasStub';
import { FakeAudioPort } from '../../support/fakeAudioPort';

let port: FakeAudioPort;
let page: RouteModule;
let host: HTMLElement;
let stub: CanvasStub;

const field = (): HTMLInputElement => host.querySelector<HTMLInputElement>('input[name="message"]')!;
const button = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
/** True when an element showing exactly this text is not hidden (textContent alone includes hidden nodes). */
const shown = (s: string): boolean =>
  [...host.querySelectorAll('p, button, label, h2')].some((e) => e.textContent === s && e.closest('[hidden]') === null);
const light = (): HTMLElement => host.querySelector<HTMLElement>('.gt-air-light')!;
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
function type(value: string): void {
  field().value = value;
  field().dispatchEvent(new Event('input', { bubbles: true }));
}
function mount(): void {
  port = new FakeAudioPort();
  document.body.innerHTML = '<main><h1>Ghost Tape</h1><div id="host"></div></main>';
  host = document.querySelector<HTMLElement>('#host')!;
  page = createBroadcastPage({ getPort: () => port });
  void page.mount(host, { announce: () => undefined, navigate: () => undefined });
}
/** Advance the audio clock and the page's interval together, as a running context would. */
function run(seconds: number): void {
  for (let i = 0; i < seconds * 4; i++) {
    port.advance(0.25);
    vi.advanceTimersByTime(250);
  }
}
async function goOnAir(message: string): Promise<void> {
  type(message);
  button(copy.broadcast.onAir)!.click();
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  stub = stubCanvasContext();
  mount();
});
afterEach(() => {
  page.unmount();
  stub.restore();
  vi.useRealTimers();
});

describe('the field and ON AIR (R28.1, R28.2)', () => {
  it('disables ON AIR with a plain message when empty, too long, or not sendable, and keeps the text', () => {
    expect(button(copy.broadcast.onAir)!.disabled).toBe(true);
    type('x'.repeat(141));
    expect(button(copy.broadcast.onAir)!.disabled).toBe(true);
    expect(shown(copy.validation.tooLong(copy.broadcast.messageLabel, 140, 141))).toBe(true);
    expect(field().value).toHaveLength(141);
    type('smile \u{1F600}');
    expect(button(copy.broadcast.onAir)!.disabled).toBe(true);
    expect(field().value).toBe('smile \u{1F600}');
    type('hello');
    expect(button(copy.broadcast.onAir)!.disabled).toBe(false);
    expect(shown(copy.broadcast.counter(5, 140))).toBe(true);
  });
});

describe('examples (R29.1, R29.2)', () => {
  it('fill the field and do not start the broadcast', () => {
    for (const e of [copy.examples.partySecret, copy.examples.exhibitionLabel, copy.examples.publicNotice]) {
      button(e.label)!.click();
      expect(field().value).toBe(e.text);
    }
    expect(port.encodeCalls).toHaveLength(0);
    expect(port.scheduleCalls).toHaveLength(0);
  });

  it('replace existing text, update the counter and leave ON AIR available but not started', () => {
    type('something typed before');
    const e = copy.examples.publicNotice;
    button(e.label)!.click();
    expect(field().value).toBe(e.text);
    expect(shown(copy.broadcast.counter([...e.text].length, 140))).toBe(true);
    expect(button(copy.broadcast.onAir)!.disabled).toBe(false);
    expect(light().dataset.on).toBe('false');
  });

  it('a failing example leaves the field unchanged and shows the could-not-be-loaded error', () => {
    page.unmount();
    page = createBroadcastPage({
      getPort: () => port,
      examples: [{ label: 'bad example', text: 'smile \u{1F600}' }, { label: 'too long', text: 'x'.repeat(141) }],
    });
    void page.mount(host, { announce: () => undefined, navigate: () => undefined });
    type('keep me');
    for (const label of ['bad example', 'too long']) {
      button(label)!.click();
      expect(field().value).toBe('keep me');
      expect(shown(copy.broadcast.exampleLoadFailed)).toBe(true);
    }
    expect(port.encodeCalls).toHaveLength(0);
    // Typing clears the stale error.
    type('keep me!');
    expect(shown(copy.broadcast.exampleLoadFailed)).toBe(false);
  });
});

describe('on air (R28.3 to R28.6, R28.10, R28.13)', () => {
  it('encodes one pass with the broadcast carrier, schedules passes 1 s apart, counts from the clock, and stops', async () => {
    await goOnAir('hello');
    expect(port.encodeCalls).toHaveLength(1);
    expect(port.encodeCalls[0]!.profile).toBe('robust');
    expect(port.encodeCalls[0]!.payload).toEqual({ kind: 'ghost', message: 'hello' });
    expect(light().dataset.on).toBe('true');
    expect(port.scheduleCalls).toHaveLength(2);
    // The fake pass is 1 s long, so the period is 2 s.
    expect(port.scheduleCalls[1]!.atSec - port.scheduleCalls[0]!.atSec).toBeCloseTo(2, 6);
    expect(shown(copy.broadcast.passCount(1))).toBe(true);
    run(2.5);
    expect(shown(copy.broadcast.passCount(2))).toBe(true);
    run(2);
    expect(shown(copy.broadcast.passCount(3))).toBe(true);
    expect(port.scheduleCalls.length).toBeGreaterThanOrEqual(4);
    expect(port.keepAwakeCalls).toBe(1);

    button(copy.broadcast.stop)!.click();
    expect(light().dataset.on).toBe('false');
    // Every pass that has not finished playing was cancelled.
    expect(port.scheduleCalls.filter((c) => !c.cancelled && c.atSec + 2 > port.nowSec)).toEqual([]);
    expect(port.keepAwakeReleases).toBe(1);
    const before = port.scheduleCalls.length;
    run(5);
    expect(port.scheduleCalls).toHaveLength(before);
  });

  it('turns the light dark and shows an error when the audio clock stops, keeping the text', async () => {
    await goOnAir('hello');
    vi.advanceTimersByTime(250 * 10);
    expect(light().dataset.on).toBe('false');
    expect(shown(copy.broadcast.playbackFailed)).toBe(true);
    expect(field().value).toBe('hello');
  });

  it('shows the playback-failed state when the context cannot start', async () => {
    port = new FakeAudioPort({ manual: true });
    page.unmount();
    page = createBroadcastPage({ getPort: () => port });
    void page.mount(host, { announce: () => undefined, navigate: () => undefined });
    type('hello');
    button(copy.broadcast.onAir)!.click();
    port.ensureContextCalls[0]!.resolve({ ok: false, reason: 'blocked' });
    await flush();
    expect(shown(copy.broadcast.playbackFailed)).toBe(true);
    expect(light().dataset.on).toBe('false');
    expect(field().value).toBe('hello');
  });
});

describe('edit while on air (R28.8, R28.9)', () => {
  it('starts a valid new message at the next boundary and resets the counter to 1', async () => {
    await goOnAir('hello');
    run(2.5); // pass 2 playing
    type('hello again');
    await flush();
    expect(shown(copy.broadcast.changeAtNextPass)).toBe(true);
    const fresh = port.scheduleCalls.filter((c) => !c.cancelled);
    expect(port.encodeCalls).toHaveLength(2);
    // The new message starts exactly on a period boundary after now.
    const boundary = fresh.map((c) => c.atSec).sort((a, b) => a - b).find((t) => t > port.nowSec)!;
    expect(boundary).toBeGreaterThan(port.nowSec);
    expect(shown(copy.broadcast.passCount(2))).toBe(true);
    run(2);
    expect(shown(copy.broadcast.passCount(1))).toBe(true);
    expect(shown(copy.broadcast.changeAtNextPass)).toBe(false);
  });

  it('keeps looping and shows the error for an invalid edit', async () => {
    await goOnAir('hello');
    type('');
    await flush();
    expect(light().dataset.on).toBe('true');
    expect(port.encodeCalls).toHaveLength(1);
    expect(shown(copy.validation.ghostEmpty)).toBe(true);
    run(3);
    expect(light().dataset.on).toBe('true');
  });
});

describe('make it a broadcast (R26.1 to R26.5)', () => {
  it('opens prefilled from the in-memory seed and shows the cut notice, once', () => {
    page.unmount();
    const letter = `${'word '.repeat(40)}end`;
    setBroadcastSeed(suggestBroadcast(letter, 'T'));
    mount();
    expect(field().value.length).toBeLessThanOrEqual(140);
    expect(field().value.length).toBeGreaterThan(100);
    expect(shown(copy.send.onlyBeginningFits)).toBe(true);
    expect(button(copy.broadcast.onAir)!.disabled).toBe(false);
    page.unmount();
    mount();
    expect(field().value).toBe('');
  });

  it('the Composer control hands over the suggestion in memory and opens /broadcast', () => {
    page.unmount();
    const navigate = vi.fn();
    const composeHost = document.createElement('div');
    document.body.append(composeHost);
    const compose = createComposePage({ getPort: () => port, getStorage: () => null });
    compose.mount(composeHost, { announce: () => undefined, navigate });
    const letter = composeHost.querySelector<HTMLTextAreaElement>('textarea[name="letter"]')!;
    letter.value = 'Meet at the old pier at noon.';
    letter.dispatchEvent(new Event('input', { bubbles: true }));
    const handoff = [...composeHost.querySelectorAll('button')].find((b) => b.textContent === copy.send.broadcastHandoff)!;
    handoff.click();
    expect(navigate).toHaveBeenCalledWith('/broadcast');
    expect(takeBroadcastSeed()).toEqual({ text: 'Meet at the old pier at noon.', truncated: false });
    compose.unmount();
    composeHost.remove();
    mount();
  });

  it('opens empty with the hint when nothing usable can be suggested', () => {
    page.unmount();
    setBroadcastSeed(suggestBroadcast('', ''));
    mount();
    expect(field().value).toBe('');
    expect(shown(copy.validation.ghostEmpty)).toBe(true);
  });
});

describe('page basics', () => {
  it('shows a QR of the Receive URL', async () => {
    vi.useRealTimers();
    for (let i = 0; i < 50 && host.querySelector('canvas.gt-qr') === null; i++) await new Promise((r) => setTimeout(r, 10));
    expect(host.querySelector('canvas.gt-qr')).not.toBeNull();
  });

  it('has no axe violations (colour contrast not checked in jsdom)', async () => {
    vi.useRealTimers();
    const results = await axe.run(host, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
