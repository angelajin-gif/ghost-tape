// @vitest-environment jsdom
// The receive page as a radio (redesign P0-4) in jsdom, against FakeAudioPort. Feeds are built here
// from encodePayload pushed through the real createDecoder (no channel simulator: deadline cut).
// Real timers. Validates: Requirements 12.1 to 12.10, 3.5 to 3.8, 30.7
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDecoder, encodePayload } from '../../../src/modem';
import type { DecoderEvent, Payload } from '../../../src/modem/types';
import type { FeedSession, ListenResult, ListenSession } from '../../../src/ui/audioPort';
import * as copy from '../../../src/ui/copy';
import type { PermissionSession } from '../../../src/ui/micMessages';
import { createReceivePage } from '../../../src/ui/pages/receive';
import type { RouteModule } from '../../../src/ui/routes';
import { stubCanvasContext, type CanvasStub } from '../../support/canvasStub';
import { FakeAudioPort } from '../../support/fakeAudioPort';
const RATE = 48000;
const tape: Payload = { kind: 'tape', ...copy.demoTape, tracks: [...copy.demoTape.tracks] };
let singlePass: Float32Array;
let threePasses: Float32Array;
/** A fake port whose file decode returns `decoded` and whose feeds run the real decoder. */
class ReceivePort extends FakeAudioPort {
  decoded: { samples: Float32Array; sampleRate: number } | undefined;
  listenOutcome: ListenResult | 'ok' = 'ok';
  sessionRate = RATE;
  micStops = 0;
  flushes = 0;
  override decodeFile(file: Blob): Promise<{ ok: true; value: { samples: Float32Array; sampleRate: number } } | { ok: false; reason: string }> {
    this.decodeFileCalls.push(file);
    return Promise.resolve(this.decoded ? { ok: true, value: this.decoded } : { ok: false, reason: 'not audio' });
  }
  override listen(onBatch: Parameters<FakeAudioPort['listen']>[0], onActivity?: Parameters<FakeAudioPort['listen']>[1]): Promise<ListenResult> {
    const real = super.listen(onBatch, onActivity);
    if (this.listenOutcome !== 'ok') return Promise.resolve(this.listenOutcome);
    const session: ListenSession = {
      sampleRate: this.sessionRate,
      stop: async () => {
        this.micStops += 1;
      },
    };
    return real.then(() => ({ ok: true as const, value: session }));
  }
  override openFeed(sampleRate: number, onBatch: (events: DecoderEvent[]) => void, onError?: (message: string) => void, onFlushed?: () => void): FeedSession {
    const recorded = super.openFeed(sampleRate, onBatch, onError); // onFlushed is called below, after the events
    const decoder = createDecoder({ sampleRate });
    const deliver = (events: DecoderEvent[]): void => {
      if (events.length > 0) onBatch(events);
    };
    return {
      push: (samples) => {
        recorded.push(samples);
        deliver(decoder.push(samples));
      },
      finish: () => {
        recorded.finish();
        this.flushes += 1;
        deliver(decoder.flush());
        onFlushed?.();
      },
      cancel: () => recorded.cancel(),
    };
  }
}
// ---- Harness ----------------------------------------------------------------------------------
let stub: CanvasStub;
let port: ReceivePort;
let page: RouteModule;
let host: HTMLElement;
let announced: string[];
let permission: PermissionSession;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`condition not met in time: ${host.textContent}`);
    await sleep(10);
  }
}
const power = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('.power')!;
const pw = (): HTMLElement => host.querySelector<HTMLElement>('.pw')!;
const final = (): string => host.querySelector('.final')?.textContent ?? '';
const message = (): HTMLElement => host.querySelector<HTMLElement>('.radio-msg')!;
const isOn = (): boolean => pw().classList.contains('on');
function mount(options: { paceX?: number } = {}): void {
  document.body.innerHTML = '<main><h1>Ghost Tape</h1><div id="host"></div></main>';
  host = document.querySelector<HTMLElement>('#host')!;
  page = createReceivePage({ getPort: () => port, session: permission, ...(options.paceX === undefined ? {} : { paceX: options.paceX }) });
  void page.mount(host, { announce: (key) => announced.push(key), navigate: () => undefined });
}
/** Chooses a file the way the browser does: the input's files, then a change event. */
function chooseFile(name = 'letter.wav'): void {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [new File([new Uint8Array(8)], name)], configurable: true });
  input.dispatchEvent(new Event('change'));
}
beforeAll(() => {
  const one = encodePayload(tape, { profile: 'standard', sampleRate: RATE });
  const three = encodePayload(tape, { profile: 'standard', sampleRate: RATE, passes: 3 });
  if (!one.ok) throw new Error(one.reason);
  if (!three.ok) throw new Error(three.reason);
  singlePass = one.value.samples;
  threePasses = three.value.samples;
});
beforeEach(() => {
  stub = stubCanvasContext();
  port = new ReceivePort();
  announced = [];
  permission = { permissionConfirmed: false };
});
afterEach(() => {
  page?.unmount();
  stub.restore();
});
afterAll(() => {
  document.body.innerHTML = '';
});
describe('the radio', () => {
  it('has one power button and an icon-only file opener, and calls no audio yet', () => {
    mount();
    const visible = [...host.querySelectorAll('button')].filter((b) => !b.hidden && b.closest('[hidden]') === null);
    expect(visible.map((b) => b.className).sort()).toEqual(['open-file', 'power']);
    for (const b of visible) expect(b.textContent).toBe(''); // icons only
    expect(power().getAttribute('aria-label')).toBe(copy.radio.powerOn);
    expect(host.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(port.listenCalls).toHaveLength(0);
    expect(port.playCalls).toHaveLength(0); // the radio never plays sound
  });
});
describe('Upload (R12.3 to R12.10)', () => {
  it('feeds the file through the real decoder, flushes once, and develops the letter', async () => {
    port.decoded = { samples: singlePass, sampleRate: RATE };
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => final().includes(copy.demoTape.letter));
    // The letter can develop before the feeder reaches its final flush, so wait for the flush itself.
    await until(() => port.flushes >= 1);
    expect(port.feedCalls).toHaveLength(1);
    expect(port.feedCalls[0]!.sampleRate).toBe(RATE);
    expect(port.flushes).toBe(1);
    expect(port.playCalls).toHaveLength(0); // uploads are silent
    expect(message().hidden).toBe(true);
    for (const chunk of port.feedCalls[0]!.pushed) expect(chunk.length).toBeLessThanOrEqual(RATE);
  });
  it('drives the radio from the events: speakers pulse, the hand loads the cassette, the paper prints in full', async () => {
    port.decoded = { samples: singlePass, sampleRate: RATE };
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => pw().classList.contains('signal'));
    await until(() => pw().classList.contains('handin') || pw().classList.contains('loaded'));
    await until(() => pw().classList.contains('loaded') && pw().classList.contains('handout'));
    await until(() => host.querySelector<HTMLElement>('.letter')!.dataset.fraction === '1.00');
    await until(() => pw().classList.contains('fixed'));
    expect(final()).toContain(copy.demoTape.to);
    expect(final()).toContain(copy.radio.signature(copy.demoTape.from));
    expect(host.closest('body')!.querySelector('.glyphs')).not.toBeNull();
  });
  it('prints a tape with no title and no tracks as Dear, the letter and the signature only', async () => {
    const plain: Payload = { kind: 'tape', title: '', from: '— Ann', to: 'Dear Bo,', date: '2026-12-03', tracks: [], letter: 'Hello there, this is a short letter.' };
    const encoded = encodePayload(plain, { profile: 'standard', sampleRate: RATE });
    if (!encoded.ok) throw new Error(encoded.reason);
    port.decoded = { samples: encoded.value.samples, sampleRate: RATE };
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => final().includes(plain.letter));
    const parts = [...host.querySelectorAll('.final p')].map((p) => [p.className, p.textContent]);
    expect(parts).toEqual([
      ['to', 'Dear Bo,'],
      ['l', plain.letter],
      ['fr', '— Ann'],
    ]);
    expect(host.querySelector('.final .sg')).toBeNull();
  });
  it('shows only "Developing" while the paper prints, also when the pass ends incomplete, never "not developed"', async () => {
    // About 60 percent of one pass: the header and some progress arrive, but never complete.
    port.decoded = { samples: singlePass.subarray(0, Math.floor(singlePass.length * 0.6)), sampleRate: RATE };
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => pw().classList.contains('printing'));
    await until(() => port.flushes >= 1);
    const status = (): string => host.querySelector('.status')!.textContent ?? '';
    expect(status()).toBe(copy.darkroom.developing);
    expect(pw().classList.contains('fixed')).toBe(false);
    expect(final()).toBe('');
    expect(host.textContent).not.toMatch(/not\s+(yet\s+)?developed/i);
    for (const value of Object.values(copy.darkroom)) if (typeof value === 'string') expect(value).not.toMatch(/not\s+(yet\s+)?developed/i);
  });
  it('prints an urgent message on the yellow telegram slip with the stamp', async () => {
    const ghost: Payload = { kind: 'ghost', message: 'Shelter open at Sayles Hall.' };
    const encoded = encodePayload(ghost, { profile: 'robust', sampleRate: RATE });
    if (!encoded.ok) throw new Error(encoded.reason);
    port.decoded = { samples: encoded.value.samples, sampleRate: RATE };
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => final().includes(ghost.message));
    expect(host.querySelector('.lin')!.classList.contains('telegram')).toBe(true);
    expect(host.querySelector('.print-stamp')!.textContent).toBe(copy.make.stamp);
  });
  it('reports an unreadable file, creates no feed, and stays ready for another file', async () => {
    mount();
    chooseFile('notes.txt');
    await until(() => !message().hidden);
    expect(message().textContent).toBe(copy.receive.fileUnreadable);
    expect(port.feedCalls).toHaveLength(0);
    expect(host.querySelector<HTMLButtonElement>('.open-file')!.disabled).toBe(false);
    expect(isOn()).toBe(false);
  });
  it('says no ghost track was found, after flush, when no header was seen', async () => {
    port.decoded = { samples: new Float32Array(RATE * 2), sampleRate: RATE };
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => !message().hidden);
    expect(message().textContent).toBe(copy.notices.noGhostTrack);
    expect(port.flushes).toBe(1);
    expect(final()).toBe('');
  });
  it('clears the message, paper and history when the next file starts', async () => {
    mount({ paceX: Infinity });
    chooseFile('notes.txt');
    await until(() => !message().hidden);
    port.decoded = { samples: singlePass, sampleRate: RATE };
    chooseFile();
    await until(() => final().includes(copy.demoTape.letter));
    expect(message().hidden).toBe(true);
    // A different file after a developed tape starts from an empty radio.
    port.decoded = { samples: new Float32Array(RATE), sampleRate: RATE };
    chooseFile();
    await until(() => !message().hidden);
    expect(final()).toBe('');
    expect(pw().classList.contains('fixed')).toBe(false);
  });
  it('delivers every decoder batch of a three-pass file, one pass-complete per pass the decoder reports', async () => {
    // Fixed pseudo-noise on the first two passes (9x the signal RMS, found by trying levels against the
    // real decoder) leaves a failed pass-complete before the one that completes the tape.
    const passLength = Math.floor((threePasses.length - 2 * RATE) / 3);
    let powerSum = 0;
    for (let i = 0; i < passLength; i++) powerSum += threePasses[i]! * threePasses[i]!;
    const amplitude = 9 * 3.46 * Math.sqrt(powerSum / passLength);
    const damaged = Float32Array.from(threePasses);
    let seed = 12345;
    for (let i = 0; i < 2 * passLength + 2 * RATE - RATE / 2; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      damaged[i] = damaged[i]! + (seed / 4294967296 - 0.5) * amplitude;
    }
    port.decoded = { samples: damaged, sampleRate: RATE };
    const reference = createDecoder({ sampleRate: RATE });
    const expected = [...reference.push(damaged), ...reference.flush()].filter((e) => e.type === 'pass-complete').length;
    expect(expected).toBeGreaterThanOrEqual(2);
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => final().includes(copy.demoTape.letter));
    const keys = announced.filter((k) => k.includes(':pass-complete:'));
    expect(keys).toHaveLength(expected); // one indication per pass the decoder reports
    expect(new Set(keys).size).toBe(expected);
  });
});
describe('Power (R3.5 to R3.8, R12.2)', () => {
  it('starts the context and microphone inside the press, with no panel of its own', async () => {
    mount();
    power().click();
    expect(port.ensureContextCalls).toHaveLength(1);
    expect(port.listenCalls).toHaveLength(1);
    await until(() => isOn());
    expect(permission.permissionConfirmed).toBe(true);
    expect(power().getAttribute('aria-pressed')).toBe('true');
    expect(power().getAttribute('aria-label')).toBe(copy.radio.powerOff);
    expect(port.playCalls).toHaveLength(0); // silent: the sound comes from another device
  });
  it('develops the letter from microphone batches and stops the tracks at complete', async () => {
    mount();
    power().click();
    await until(() => isOn());
    const decoder = createDecoder({ sampleRate: RATE });
    for (let at = 0; at < singlePass.length; at += 4096) {
      const events = decoder.push(singlePass.subarray(at, at + 4096));
      if (events.length > 0) port.pushBatch(events);
    }
    await until(() => final().includes(copy.demoTape.letter));
    await until(() => port.micStops === 1);
    expect(isOn()).toBe(false);
  });
  it('pressing again stops the listening, stops the tracks and clears the radio', async () => {
    mount();
    power().click();
    await until(() => isOn());
    power().click();
    await until(() => port.micStops === 1);
    expect(isOn()).toBe(false);
    expect(pw().classList.contains('signal')).toBe(false);
  });
  it.each([
    ['denied', copy.micErrors.denied],
    ['no-microphone', copy.micErrors.noMicrophone],
    ['insecure-context', copy.micErrors.insecureContext],
  ] as const)('%s: shows the message and keeps the file icon available', async (reason, expected) => {
    port.listenOutcome = { ok: false, reason };
    mount();
    power().click();
    await until(() => !message().hidden);
    expect(message().textContent).toContain(expected);
    expect(isOn()).toBe(false);
    expect(host.querySelector<HTMLButtonElement>('.open-file')!.disabled).toBe(false);
  });
  it('pressing again after a denial asks for the microphone again', async () => {
    port.listenOutcome = { ok: false, reason: 'denied' };
    mount();
    power().click();
    await until(() => !message().hidden);
    port.listenOutcome = 'ok';
    power().click();
    expect(port.listenCalls).toHaveLength(2);
    await until(() => isOn());
    expect(message().hidden).toBe(true);
  });
  it('stops the microphone when the audio rate is outside 16000 to 48000 Hz', async () => {
    port.sessionRate = 96000;
    mount();
    power().click();
    await until(() => !message().hidden);
    expect(message().textContent).toBe(copy.micErrors.unsupportedRate);
    expect(port.micStops).toBe(1);
  });
});
describe('Leaving (R12.9, R30.7)', () => {
  it('stops the microphone at once on unmount', async () => {
    mount();
    power().click();
    await until(() => isOn());
    const before = Date.now();
    page.unmount();
    expect(Date.now() - before).toBeLessThan(500);
    expect(port.micStops).toBe(1);
  });
  it('cancels a paced file feed on unmount and feeds nothing more', async () => {
    port.decoded = { samples: singlePass, sampleRate: RATE };
    mount({ paceX: 1 });
    chooseFile();
    await until(() => port.feedCalls.length === 1);
    page.unmount();
    expect(port.feedCalls[0]!.cancelCalls).toBe(1);
    const pushed = port.feedCalls[0]!.pushed.length;
    await sleep(100);
    expect(port.feedCalls[0]!.pushed.length).toBe(pushed);
  });
});
describe('accessibility', () => {
  it('has no serious or critical axe violations on the idle radio and with an error', async () => {
    mount();
    const check = async (): Promise<string[]> => {
      const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
      return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    };
    expect(await check()).toEqual([]);
    chooseFile('notes.txt');
    await until(() => !message().hidden);
    expect(await check()).toEqual([]);
  });
});
