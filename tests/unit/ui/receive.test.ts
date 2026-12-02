// @vitest-environment jsdom
// Task 3.5: the receive page in jsdom, against FakeAudioPort. Feeds are built here from encodePayload
// pushed through the real createDecoder (no channel simulator: deadline cut). Real timers.
// Validates: Requirements 12.1 to 12.10, 3.5 to 3.8, 30.7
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
const buttonByLabel = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const shown = (label: string): boolean => {
  const b = buttonByLabel(label);
  return b !== undefined && !b.hidden;
};
const text = (): string => host.textContent ?? '';
const click = (label: string): void => {
  const b = buttonByLabel(label);
  if (!b) throw new Error(`no button ${label}`);
  b.click();
};
const message = (): HTMLElement => host.querySelector<HTMLElement>('.gt-receive-message')!;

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

describe('the two ways in (R12.1)', () => {
  it('shows exactly Listen and Upload an audio file, and calls no audio yet', () => {
    mount();
    expect(shown(copy.actions.listen)).toBe(true);
    expect(shown(copy.actions.upload)).toBe(true);
    const visible = [...host.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent);
    expect(visible.filter((t) => t === copy.actions.listen || t === copy.actions.upload)).toHaveLength(2);
    expect(host.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(host.querySelector('section.gt-dr')).not.toBeNull();
    expect(port.listenCalls).toHaveLength(0);
  });
});

describe('Upload (R12.3 to R12.10)', () => {
  it('feeds the file through the real decoder, flushes once, and develops the letter', async () => {
    port.decoded = { samples: singlePass, sampleRate: RATE };
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => text().includes(copy.demoTape.letter));
    // The letter can develop before the feeder reaches its final flush, so wait for the flush itself.
    await until(() => port.flushes >= 1);
    expect(port.feedCalls).toHaveLength(1);
    expect(port.feedCalls[0]!.sampleRate).toBe(RATE);
    expect(port.flushes).toBe(1);
    expect(port.playCalls).toHaveLength(0); // uploads are silent
    expect(message().hidden).toBe(true);
    for (const chunk of port.feedCalls[0]!.pushed) expect(chunk.length).toBeLessThanOrEqual(RATE);
  });

  it('shows Skip while paced, and Skip finishes the file with the same result', async () => {
    port.decoded = { samples: singlePass, sampleRate: RATE };
    mount({ paceX: 1 });
    chooseFile();
    await until(() => shown(copy.actions.skip));
    expect(buttonByLabel(copy.actions.listen)?.disabled).toBe(true);
    click(copy.actions.skip);
    await until(() => text().includes(copy.demoTape.letter));
    await until(() => port.flushes >= 1 && !shown(copy.actions.skip));
    expect(port.flushes).toBe(1);
  });

  it('reports an unreadable file, creates no feed, and stays ready for another file', async () => {
    mount();
    chooseFile('notes.txt');
    await until(() => !message().hidden);
    expect(message().textContent).toBe(copy.receive.fileUnreadable);
    expect(message().textContent).toContain(copy.notices.fileUnreadable);
    expect(port.feedCalls).toHaveLength(0);
    expect(buttonByLabel(copy.actions.upload)?.disabled).toBe(false);
    expect(buttonByLabel(copy.actions.listen)?.disabled).toBe(false);
  });

  it('says no ghost track was found, after flush, when no header was seen', async () => {
    port.decoded = { samples: new Float32Array(RATE * 2), sampleRate: RATE };
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => !message().hidden);
    expect(message().textContent).toBe(copy.notices.noGhostTrack);
    expect(port.flushes).toBe(1);
    expect(text()).toContain(copy.darkroom.notYetDeveloped);
  });

  it('clears the message, Paper and history when the next file starts', async () => {
    mount({ paceX: Infinity });
    chooseFile('notes.txt');
    await until(() => !message().hidden);
    port.decoded = { samples: singlePass, sampleRate: RATE };
    chooseFile();
    await until(() => text().includes(copy.demoTape.letter));
    expect(message().hidden).toBe(true);
    // A different file after a developed tape starts from an empty tray.
    port.decoded = { samples: new Float32Array(RATE), sampleRate: RATE };
    chooseFile();
    await until(() => !message().hidden);
    expect(text()).not.toContain(copy.demoTape.letter);
    expect(text()).toContain(copy.darkroom.waiting);
  });

  it('delivers every decoder batch of a three-pass file, one pass-complete per pass the decoder reports', async () => {
    // Fixed pseudo-noise on the first two passes (9x the signal RMS, found by trying levels against the
    // real decoder) leaves a failed pass-complete before the one that completes the tape.
    const passLength = Math.floor((threePasses.length - 2 * RATE) / 3);
    let power = 0;
    for (let i = 0; i < passLength; i++) power += threePasses[i]! * threePasses[i]!;
    const amplitude = 9 * 3.46 * Math.sqrt(power / passLength);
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
    await until(() => text().includes(copy.demoTape.letter));
    const keys = announced.filter((k) => k.includes(':pass-complete:'));
    expect(keys).toHaveLength(expected); // one indication per pass the decoder reports
    expect(new Set(keys).size).toBe(expected);
  });
});

describe('Listen (R3.5 to R3.8, R12.2)', () => {
  it('explains first, then starts the context and microphone inside the confirm click', async () => {
    mount();
    click(copy.actions.listen);
    expect(host.querySelector<HTMLElement>('.gt-receive-panel')!.hidden).toBe(false);
    expect(port.listenCalls).toHaveLength(0);
    click(copy.permission.dismiss);
    expect(port.listenCalls).toHaveLength(0);
    click(copy.actions.listen);
    click(copy.permission.confirm);
    expect(port.ensureContextCalls).toHaveLength(1);
    expect(port.listenCalls).toHaveLength(1);
    await until(() => shown(copy.actions.stop));
    expect(permission.permissionConfirmed).toBe(true);
  });

  it('develops the letter from microphone batches and stops the tracks at complete', async () => {
    permission.permissionConfirmed = true;
    mount();
    click(copy.actions.listen);
    await until(() => shown(copy.actions.stop));
    const decoder = createDecoder({ sampleRate: RATE });
    for (let at = 0; at < singlePass.length; at += 4096) {
      const events = decoder.push(singlePass.subarray(at, at + 4096));
      if (events.length > 0) port.pushBatch(events);
    }
    await until(() => text().includes(copy.demoTape.letter));
    await until(() => port.micStops === 1);
    expect(shown(copy.actions.stop)).toBe(false);
  });

  it('Stop ends the listening and stops the tracks', async () => {
    permission.permissionConfirmed = true;
    mount();
    click(copy.actions.listen);
    await until(() => shown(copy.actions.stop));
    click(copy.actions.stop);
    await until(() => port.micStops === 1);
    expect(buttonByLabel(copy.actions.listen)?.disabled).toBe(false);
  });

  it.each([
    ['denied', copy.micErrors.denied],
    ['no-microphone', copy.micErrors.noMicrophone],
    ['insecure-context', copy.micErrors.insecureContext],
  ] as const)('%s: shows the message and keeps Upload available', async (reason, expected) => {
    permission.permissionConfirmed = true;
    port.listenOutcome = { ok: false, reason };
    mount();
    click(copy.actions.listen);
    await until(() => text().includes(expected));
    expect(buttonByLabel(copy.actions.upload)?.disabled).toBe(false);
    expect(shown(copy.actions.tryAgain)).toBe(reason === 'denied');
  });

  it('Try again calls the microphone again without the explanation', async () => {
    permission.permissionConfirmed = true;
    port.listenOutcome = { ok: false, reason: 'denied' };
    mount();
    click(copy.actions.listen);
    await until(() => shown(copy.actions.tryAgain));
    port.listenOutcome = 'ok';
    click(copy.actions.tryAgain);
    expect(port.listenCalls).toHaveLength(2);
    expect(host.querySelector<HTMLElement>('.gt-receive-panel')!.hidden).toBe(true);
    await until(() => shown(copy.actions.stop));
    expect(text()).not.toContain(copy.micErrors.denied);
  });

  it('stops the microphone when the audio rate is outside 16000 to 48000 Hz', async () => {
    permission.permissionConfirmed = true;
    port.sessionRate = 96000;
    mount();
    click(copy.actions.listen);
    await until(() => text().includes(copy.micErrors.unsupportedRate));
    expect(port.micStops).toBe(1);
    expect(buttonByLabel(copy.actions.upload)?.disabled).toBe(false);
  });
});

describe('Start over and leaving (R12.9, R30.7)', () => {
  it('Start over brings back the empty tray and both ways in', async () => {
    port.decoded = { samples: singlePass, sampleRate: RATE };
    mount({ paceX: Infinity });
    chooseFile();
    await until(() => text().includes(copy.demoTape.letter));
    await until(() => buttonByLabel(copy.actions.startOver)?.disabled === false);
    click(copy.actions.startOver);
    expect(text()).toContain(copy.darkroom.waiting);
    expect(text()).not.toContain(copy.demoTape.letter);
    expect(message().hidden).toBe(true);
    expect(shown(copy.actions.listen) && shown(copy.actions.upload)).toBe(true);
  });

  it('stops the microphone at once on unmount', async () => {
    permission.permissionConfirmed = true;
    mount();
    click(copy.actions.listen);
    await until(() => shown(copy.actions.stop));
    const before = Date.now();
    page.unmount();
    expect(Date.now() - before).toBeLessThan(500);
    expect(port.micStops).toBe(1);
  });

  it('cancels a paced file feed on unmount and feeds nothing more', async () => {
    port.decoded = { samples: singlePass, sampleRate: RATE };
    mount({ paceX: 1 });
    chooseFile();
    await until(() => shown(copy.actions.skip));
    page.unmount();
    expect(port.feedCalls[0]!.cancelCalls).toBe(1);
    const pushed = port.feedCalls[0]!.pushed.length;
    await sleep(100);
    expect(port.feedCalls[0]!.pushed.length).toBe(pushed);
  });
});

describe('accessibility', () => {
  it('has no serious or critical axe violations on the landing state, the panel and an error', async () => {
    mount();
    const check = async (): Promise<string[]> => {
      const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
      return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    };
    expect(await check()).toEqual([]);
    click(copy.actions.listen);
    expect(await check()).toEqual([]);
    click(copy.permission.dismiss);
    chooseFile('notes.txt');
    await until(() => !message().hidden);
    expect(await check()).toEqual([]);
  });
});
