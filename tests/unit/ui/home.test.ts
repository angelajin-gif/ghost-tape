// @vitest-environment jsdom
// Task 3.4: the home page in jsdom, against FakeAudioPort. Feeds are built here from encodePayload
// pushed through the real createDecoder (no channel simulator: deadline cut). Real timers.
// Validates: Requirements 1.1 to 1.11, 3.1 to 3.9, 30.7
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MIC_CONSTRAINTS } from '../../../src/audio/mic';
import { createDecoder, encodePayload } from '../../../src/modem';
import type { DecoderEvent, Payload } from '../../../src/modem/types';
import type { FeedSession, ListenResult, ListenSession } from '../../../src/ui/audioPort';
import * as copy from '../../../src/ui/copy';
import { takePrefill } from '../../../src/ui/composer/prefill';
import { createHomePage, type HomeSession } from '../../../src/ui/pages/home';
import type { RouteModule } from '../../../src/ui/routes';
import { stubCanvasContext, type CanvasStub } from '../../support/canvasStub';
import { FakeAudioPort } from '../../support/fakeAudioPort';

const RATE = 48000;
const CHUNK = 4096;
const DEMO_URL = '/assets/demo.wav';
const tape: Payload = { kind: 'tape', ...copy.demoTape, tracks: [...copy.demoTape.tracks] };

let demoSamples: Float32Array;
let demoBatches: DecoderEvent[][];

/** One array per non-empty push(), plus the flush() batch, like the real worker core. */
function record(samples: Float32Array): DecoderEvent[][] {
  const decoder = createDecoder({ sampleRate: RATE });
  const batches: DecoderEvent[][] = [];
  for (let at = 0; at < samples.length; at += CHUNK) {
    const events = decoder.push(samples.subarray(at, Math.min(samples.length, at + CHUNK)));
    if (events.length > 0) batches.push(events);
  }
  const rest = decoder.flush();
  if (rest.length > 0) batches.push(rest);
  return batches;
}

/** A fake port whose demo asset is the real demo track and whose feeds run the real decoder. */
class HomePort extends FakeAudioPort {
  assetOk = true;
  listenOutcome: ListenResult | 'ok' = 'ok';
  sessionRate = RATE;
  micStops = 0;

  override fetchAsset(url: string): Promise<{ ok: true; value: ArrayBuffer } | { ok: false; reason: string }> {
    this.fetchAssetCalls.push(url);
    return Promise.resolve(this.assetOk ? { ok: true, value: new ArrayBuffer(8) } : { ok: false, reason: 'offline' });
  }

  override decodeFile(): Promise<{ ok: true; value: { samples: Float32Array; sampleRate: number } }> {
    return Promise.resolve({ ok: true, value: { samples: demoSamples, sampleRate: RATE } });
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

  override openFeed(sampleRate: number, onBatch: (events: DecoderEvent[]) => void, onError?: (message: string) => void): FeedSession {
    const recorded = super.openFeed(sampleRate, onBatch, onError);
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
        deliver(decoder.flush());
      },
      cancel: () => recorded.cancel(),
    };
  }
}

// ---- Harness ----------------------------------------------------------------------------------
let stub: CanvasStub;
let port: HomePort;
let page: RouteModule;
let host: HTMLElement;
let announced: string[];
let navigations: string[];
let session: HomeSession;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(condition: () => boolean, timeoutMs = 3000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > end) {
      const buttons = [...host.querySelectorAll('button')].map((b) => `${b.textContent}${b.hidden ? ' (hidden)' : ''}${b.disabled ? ' (disabled)' : ''}`);
      throw new Error(`condition not met in time: ${buttons.join(' | ')} :: ${host.querySelector('.gt-home-message')?.textContent ?? ''}`);
    }
    await sleep(10);
  }
}
const buttonByLabel = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const shown = (label: string): boolean => {
  const b = buttonByLabel(label);
  return b !== undefined && !b.hidden;
};
const enabled = (label: string): boolean => shown(label) && buttonByLabel(label)?.disabled === false;
const text = (): string => host.textContent ?? '';
const click = (label: string): void => {
  const b = buttonByLabel(label);
  if (!b) throw new Error(`no button ${label}`);
  b.click();
};
const cta = (): HTMLElement => host.querySelector<HTMLElement>('.gt-home-cta')!;
const panel = (): HTMLElement => host.querySelector<HTMLElement>('.gt-home-panel')!;

function mount(options: { paceX?: number } = {}): void {
  document.body.innerHTML = '<main><h1>Ghost Tape</h1><div id="host"></div></main>';
  host = document.querySelector<HTMLElement>('#host')!;
  page = createHomePage({ getPort: () => port, demoUrl: DEMO_URL, session, ...(options.paceX === undefined ? {} : { paceX: options.paceX }) });
  void page.mount(host, { announce: (_key, t) => announced.push(t), navigate: (href) => navigations.push(href) });
}

/** The demo track as the microphone would deliver it, split so a test can stop before `complete`. */
const completeAt = (): number => demoBatches.findIndex((b) => b.some((e) => e.type === 'complete'));

beforeAll(() => {
  const encoded = encodePayload(tape, { profile: 'standard', sampleRate: RATE });
  if (!encoded.ok) throw new Error(encoded.reason);
  demoSamples = encoded.value.samples;
  demoBatches = record(demoSamples);
});
beforeEach(() => {
  stub = stubCanvasContext();
  port = new HomePort();
  announced = [];
  navigations = [];
  session = { permissionConfirmed: false };
});
afterEach(() => {
  page?.unmount();
  stub.restore();
});
afterAll(() => {
  document.body.innerHTML = '';
});

/** Confirms the explanation and waits until the demo is playing through the speaker. */
async function startListening(): Promise<void> {
  click(copy.home.demoPrompt);
  click(copy.permission.confirm);
  await until(() => port.playCalls.length === 1);
}

describe('landing (R1.1, R1.8)', () => {
  it('shows the Darkroom, an empty tray and the demo card as soon as it mounts', () => {
    mount();
    expect(host.querySelector('section.gt-dr')).not.toBeNull();
    expect(text()).toContain(copy.darkroom.waiting);
    expect(text()).toContain(copy.darkroom.safelightOn);
    expect(host.querySelector('.gt-home-card-title')?.textContent).toBe(copy.demoTape.title);
    expect(shown(copy.home.demoPrompt)).toBe(true);
    expect(port.listenCalls).toHaveLength(0);
  });

  it('offers "Decode the demo file instead" from first load as a secondary link, and promotes it after a denial', async () => {
    mount({ paceX: Infinity });
    const file = (): HTMLButtonElement => buttonByLabel(copy.actions.decodeDemoFile)!;
    expect(enabled(copy.actions.decodeDemoFile)).toBe(true);
    expect(file().classList.contains('gt-home-secondary')).toBe(true);
    click(copy.actions.decodeDemoFile); // no microphone request, no explanation panel
    expect(port.listenCalls).toHaveLength(0);
    expect(panel().hidden).toBe(true);
    expect(file().disabled).toBe(true); // a run is active [R1.10]
    await until(() => text().includes(copy.demoTape.letter));
    expect(shown(copy.actions.decodeDemoFile)).toBe(false);
  });

  it('promotes the file link to the primary action when the microphone is denied', async () => {
    port.listenOutcome = { ok: false, reason: 'denied' };
    mount();
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    await until(() => text().includes(copy.micErrors.denied));
    expect(buttonByLabel(copy.actions.decodeDemoFile)?.classList.contains('gt-home-secondary')).toBe(false);
  });
});

describe('permission flow (R3.1 to R3.3)', () => {
  it('explains first, calls nothing before confirm, and asks again after a dismissal', () => {
    mount();
    click(copy.home.demoPrompt);
    expect(panel().hidden).toBe(false);
    expect(panel().textContent).toContain(copy.permission.explanation);
    expect(port.listenCalls).toHaveLength(0);
    expect(port.ensureContextCalls).toHaveLength(0);
    click(copy.permission.dismiss);
    expect(panel().hidden).toBe(true);
    expect(shown(copy.home.demoPrompt)).toBe(true);
    click(copy.home.demoPrompt);
    expect(panel().hidden).toBe(false);
    expect(port.listenCalls).toHaveLength(0);
  });

  it('starts the context and the microphone inside the confirm click, then fetches and plays the demo', async () => {
    mount();
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    expect(port.ensureContextCalls).toHaveLength(1);
    expect(port.listenCalls).toHaveLength(1);
    await until(() => port.playCalls.length === 1);
    expect(port.fetchAssetCalls).toEqual([DEMO_URL]);
    expect(port.playCalls[0]!.samples).toBe(demoSamples);
  });

  it('does not show the explanation again after it was confirmed in the session', async () => {
    mount();
    await startListening();
    page.unmount();
    mount();
    click(copy.home.demoPrompt);
    expect(panel().hidden).toBe(true);
    expect(port.listenCalls).toHaveLength(2);
  });

  it('requests the microphone with every processing flag off (R3.2)', () => {
    const audio = MIC_CONSTRAINTS.audio as MediaTrackConstraints;
    expect(audio.echoCancellation).toBe(false);
    expect(audio.noiseSuppression).toBe(false);
    expect(audio.autoGainControl).toBe(false);
  });
});

describe('same-device demo (R1.2 to R1.6, R1.10, R1.11, R3.9)', () => {
  it('disables the controls during the run, develops the letter, stops the microphone and offers the call to action', async () => {
    mount();
    await startListening();
    expect(buttonByLabel(copy.home.demoPrompt)?.disabled).toBe(true);
    for (const batch of demoBatches) port.pushBatch(batch);
    await until(() => text().includes(copy.demoTape.letter));
    const completedAt = Date.now();
    await until(() => port.micStops === 1, 1000);
    expect(Date.now() - completedAt).toBeLessThan(1000);
    port.playCalls[0]!.ended.resolve();
    await until(() => !cta().hidden);
    expect(cta().textContent).toContain(copy.home.callToAction);
    expect(cta().querySelector('a')?.getAttribute('href')).toBe('/compose');
    // No replay control of any kind after `complete` (R1.11).
    for (const label of [copy.home.demoPrompt, copy.actions.playAgain, copy.actions.decodeDemoFile, copy.actions.skip]) expect(shown(label)).toBe(false);
  });

  it('offers Play it again and the file path when playback ends first, and replays into the same decoder without reset', async () => {
    mount();
    await startListening();
    const cut = completeAt();
    for (const batch of demoBatches.slice(0, cut)) port.pushBatch(batch);
    port.playCalls[0]!.ended.resolve();
    await until(() => shown(copy.actions.playAgain));
    expect(shown(copy.actions.decodeDemoFile)).toBe(true);
    expect(text()).toContain(copy.darkroom.notYetDeveloped);
    expect(host.querySelector<HTMLElement>('.gt-home-hint')?.hidden).toBe(true); // a signal was heard
    click(copy.actions.playAgain);
    expect(buttonByLabel(copy.actions.playAgain)?.disabled).toBe(true);
    await until(() => port.playCalls.length === 2);
    expect(port.listenCalls).toHaveLength(1); // the same Decoder and the same microphone session
    for (const batch of demoBatches.slice(cut)) port.pushBatch(batch);
    await until(() => text().includes(copy.demoTape.letter));
  });

  it('adds the no-signal hint when nothing was heard', async () => {
    mount();
    await startListening();
    port.playCalls[0]!.ended.resolve();
    await until(() => shown(copy.actions.playAgain));
    expect(host.querySelector<HTMLElement>('.gt-home-hint')?.hidden).toBe(false);
  });

  it('shows the file-read error, keeps the other action enabled and stops the microphone', async () => {
    port.assetOk = false;
    mount();
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    await until(() => text().includes(copy.notices.demoFileUnreadable));
    expect(port.playCalls).toHaveLength(0);
    expect(buttonByLabel(copy.actions.decodeDemoFile)?.disabled).toBe(false);
    expect(buttonByLabel(copy.home.demoPrompt)?.disabled).toBe(false);
    expect(port.micStops).toBe(1);
  });
});

describe('microphone errors (R1.8, R3.5 to R3.8)', () => {
  const fileOffered = (): boolean => shown(copy.actions.decodeDemoFile) && buttonByLabel(copy.actions.decodeDemoFile)?.disabled === false;

  it('denied: explains, offers Try again that skips the explanation, and the file path as the primary action', async () => {
    port.listenOutcome = { ok: false, reason: 'denied' };
    mount();
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    await until(() => text().includes(copy.micErrors.denied));
    expect(shown(copy.home.demoPrompt)).toBe(false);
    expect(fileOffered()).toBe(true);
    expect(shown(copy.actions.tryAgain)).toBe(true);
    expect(host.querySelector('section.gt-dr')).not.toBeNull();
    port.listenOutcome = 'ok';
    click(copy.actions.tryAgain);
    expect(panel().hidden).toBe(true);
    expect(port.listenCalls).toHaveLength(2);
    await until(() => port.playCalls.length === 1);
    expect(text()).not.toContain(copy.micErrors.denied);
  });

  it.each([
    ['no-microphone', copy.micErrors.noMicrophone],
    ['insecure-context', copy.micErrors.insecureContext],
  ] as const)('%s: names the condition and offers the file path, with no Try again', async (reason, message) => {
    port.listenOutcome = { ok: false, reason };
    mount();
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    await until(() => text().includes(message));
    expect(fileOffered()).toBe(true);
    expect(shown(copy.actions.tryAgain)).toBe(false);
    expect(port.playCalls).toHaveLength(0);
  });

  it('stops the microphone and offers the file path when the audio rate is outside 16000 to 48000 Hz', async () => {
    port.sessionRate = 96000;
    mount();
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    await until(() => text().includes(copy.micErrors.unsupportedRate));
    expect(port.micStops).toBe(1);
    expect(fileOffered()).toBe(true);
    expect(port.playCalls).toHaveLength(0);
  });
});

describe('demo file path (R1.7, R1.10, R12.10)', () => {
  it('decodes the file through the real decoder, plays it aloud, and develops the letter', async () => {
    mount({ paceX: Infinity });
    port.listenOutcome = { ok: false, reason: 'no-microphone' };
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    await until(() => enabled(copy.actions.decodeDemoFile));
    click(copy.actions.decodeDemoFile);
    await until(() => text().includes(copy.demoTape.letter));
    expect(port.playCalls).toHaveLength(1);
    expect(port.feedCalls).toHaveLength(1);
    await until(() => port.feedCalls[0]!.finishCalls >= 1); // the letter can develop before the feeder's final call
    expect(port.feedCalls[0]!.finishCalls).toBe(1);
    expect(port.feedCalls[0]!.sampleRate).toBe(RATE);
    await until(() => !cta().hidden);
  });

  it('shows Skip while paced, disables the other controls, and Skip also stops the speaker', async () => {
    mount({ paceX: 1 }); // the fake audio clock does not advance, so the run waits
    port.listenOutcome = { ok: false, reason: 'no-microphone' };
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    await until(() => enabled(copy.actions.decodeDemoFile));
    click(copy.actions.decodeDemoFile);
    await until(() => shown(copy.actions.skip));
    expect(buttonByLabel(copy.actions.decodeDemoFile)?.disabled).toBe(true);
    expect(port.playCalls[0]!.stopCalls).toBe(0);
    click(copy.actions.skip);
    expect(port.playCalls[0]!.stopCalls).toBe(1);
    await until(() => text().includes(copy.demoTape.letter));
    expect(shown(copy.actions.skip)).toBe(false);
  });

  it('reports an unreadable demo file and leaves the Paper alone', async () => {
    port.assetOk = false;
    mount();
    port.listenOutcome = { ok: false, reason: 'no-microphone' };
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    await until(() => enabled(copy.actions.decodeDemoFile));
    click(copy.actions.decodeDemoFile);
    await until(() => text().includes(copy.notices.demoFileUnreadable));
    expect(port.feedCalls).toHaveLength(0);
    expect(buttonByLabel(copy.actions.decodeDemoFile)?.disabled).toBe(false);
  });
});

describe('leaving the page (R30.7)', () => {
  it('stops the microphone and the speaker at once on unmount', async () => {
    mount();
    await startListening();
    const before = Date.now();
    page.unmount();
    expect(Date.now() - before).toBeLessThan(500);
    expect(port.micStops).toBe(1);
    expect(port.playCalls[0]!.stopCalls).toBe(1);
  });

  it('cancels a file decode on unmount and feeds nothing more', async () => {
    mount({ paceX: 1 });
    port.listenOutcome = { ok: false, reason: 'no-microphone' };
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    await until(() => enabled(copy.actions.decodeDemoFile));
    click(copy.actions.decodeDemoFile);
    await until(() => shown(copy.actions.skip));
    page.unmount();
    expect(port.playCalls[0]!.stopCalls).toBeGreaterThanOrEqual(1);
    expect(port.feedCalls[0]!.cancelCalls).toBe(1);
    const pushed = port.feedCalls[0]!.pushed.length;
    await sleep(100);
    expect(port.feedCalls[0]!.pushed.length).toBe(pushed);
  });

  it('stops a microphone that was granted after the visitor left', async () => {
    const slow = new HomePort({ manual: true });
    port = slow;
    mount();
    click(copy.home.demoPrompt);
    click(copy.permission.confirm);
    page.unmount();
    slow.ensureContextCalls[0]!.resolve({ ok: true, value: { sampleRate: RATE } });
    slow.listenCalls[0]!.result.resolve({ ok: true, value: { sampleRate: RATE, stop: async () => void (slow.micStops += 1) } });
    await until(() => slow.micStops === 1);
  });
});

describe('Reply and Start over', () => {
  it('Reply opens the composer; Start over brings the demo control back', async () => {
    mount();
    await startListening();
    for (const batch of demoBatches) port.pushBatch(batch);
    await until(() => !buttonByLabel(copy.actions.startOver)?.hidden && buttonByLabel(copy.actions.startOver)?.disabled === false);
    click(copy.actions.replyWithTape);
    expect(navigations).toEqual(['/compose']);
    expect(takePrefill()).toEqual({ from: copy.demoTape.to, to: copy.demoTape.from }); // R16.1: names swapped, nothing else
    click(copy.actions.startOver);
    expect(shown(copy.home.demoPrompt)).toBe(true);
    expect(cta().hidden).toBe(true);
    expect(text()).toContain(copy.darkroom.waiting);
  });
});

describe('accessibility', () => {
  it('has no serious or critical axe violations on the landing state, the panel and the error state', async () => {
    mount();
    const check = async (): Promise<string[]> => {
      const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
      return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    };
    expect(await check()).toEqual([]);
    click(copy.home.demoPrompt);
    expect(await check()).toEqual([]);
    port.listenOutcome = { ok: false, reason: 'denied' };
    click(copy.permission.confirm);
    await until(() => text().includes(copy.micErrors.denied));
    expect(await check()).toEqual([]);
  });
});
