// @vitest-environment jsdom
// Task 3.3: the Darkroom view and controller in jsdom, driven by feeds built from encodePayload
// pushed through the real createDecoder (no channel simulator: deadline cut). Time is injected.
// Validates: Requirements 4.1, 7.10, 8.2, 8.3, 9.1, 9.3 to 9.5, 9.8, 10.8, 11.1, 11.4 to 11.8, 13.5 to 13.8,
//            14.1, 14.4, 14.5, 14.7, 32.4, 32.5, 32.8
import axe from 'axe-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDecoder, encodePayload } from '../../../src/modem';
import type { DecoderEvent, Payload } from '../../../src/modem/types';
import * as copy from '../../../src/ui/copy';
import { mountDarkroom, type Clock, type DarkroomHandle } from '../../../src/ui/darkroom/controller';
import { FIX_TOTAL_MS } from '../../../src/ui/tokens';
import { stubCanvasContext, type CanvasStub } from '../../support/canvasStub';
import { passComplete, synthTape } from '../../support/synthFeed';

const RATE = 48000;
const CHUNK = 4096;

// ---- Feeds ----------------------------------------------------------------------------------

/** One array per non-empty push(), plus the flush() batch, like the real worker core. */
function recordFeed(payload: Payload, profile: string): DecoderEvent[][] {
  const encoded = encodePayload(payload, { profile, sampleRate: RATE });
  if (!encoded.ok) throw new Error(encoded.reason);
  const decoder = createDecoder({ sampleRate: RATE });
  const batches: DecoderEvent[][] = [];
  const samples = encoded.value.samples;
  for (let at = 0; at < samples.length; at += CHUNK) {
    const events = decoder.push(samples.subarray(at, Math.min(samples.length, at + CHUNK)));
    if (events.length > 0) batches.push(events);
  }
  const rest = decoder.flush();
  if (rest.length > 0) batches.push(rest);
  return batches;
}

const tapePayload: Payload = { kind: 'tape', ...copy.demoTape, tracks: [...copy.demoTape.tracks] };
const ghostPayload: Payload = { kind: 'ghost', message: 'Shelter open at the hall.' };
let tapeFeed: DecoderEvent[][];
let ghostFeed: DecoderEvent[][];
const completeIndex = (feed: DecoderEvent[][]): number => feed.findIndex((b) => b.some((e) => e.type === 'complete'));

// ---- Injected time ----------------------------------------------------------------------------

function manualClock(): { clock: Clock; advance(ms: number): void } {
  let t = 0;
  let id = 0;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock: Clock = {
    now: () => t,
    requestFrame: (run) => {
      frames.set(++id, run);
      return id;
    },
    cancelFrame: (h) => void frames.delete(h),
    setTimer: (run, delay) => {
      timers.set(++id, { at: t + delay, run });
      return id;
    },
    clearTimer: (h) => void timers.delete(h),
  };
  const advance = (ms: number): void => {
    for (let left = ms; left > 0; ) {
      const dt = Math.min(16, left);
      left -= dt;
      t += dt;
      for (const [h, timer] of [...timers]) {
        if (timer.at <= t && timers.delete(h)) timer.run();
      }
      for (const [h, run] of [...frames]) {
        frames.delete(h);
        run();
      }
    }
  };
  return { clock, advance };
}

// ---- Harness ----------------------------------------------------------------------------------

let stub: CanvasStub;
let handle: DarkroomHandle | undefined;
let time: ReturnType<typeof manualClock>;
let announced: { key: string; text: string }[];
let stops: number;
let replies: Payload[];
let startOvers: number;
let host: HTMLElement;
let reduced: boolean;

function mount(options: { withPrint?: boolean } = {}): DarkroomHandle {
  document.body.innerHTML = '<main><h1>Receive a tape</h1><div id="host"></div></main>';
  host = document.querySelector<HTMLElement>('#host')!;
  time = manualClock();
  announced = [];
  stops = 0;
  replies = [];
  startOvers = 0;
  handle = mountDarkroom({
    doc: document,
    host,
    clock: time.clock,
    announce: (key, text) => announced.push({ key, text }),
    reducedMotion: () => reduced,
    getWidthPx: () => 328,
    getDpr: () => 1,
    stop: () => {
      stops += 1;
    },
    ...(options.withPrint ? { loadPrint: () => Promise.resolve({}) } : {}),
    callbacks: {
      onStartOver: () => {
        startOvers += 1;
      },
      onReply: (tape) => replies.push(tape),
      onSaveImage: () => undefined,
    },
  });
  return handle;
}

function deliver(batches: readonly DecoderEvent[][]): void {
  for (const batch of batches) {
    handle!.push(batch);
    time.advance(16);
  }
}

const button = (label: string): HTMLButtonElement | undefined =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const visible = (b: HTMLButtonElement | undefined): boolean => b !== undefined && !b.hidden;
const text = (): string => host.textContent ?? '';

beforeAll(() => {
  tapeFeed = recordFeed(tapePayload, 'standard');
  ghostFeed = recordFeed(ghostPayload, 'robust');
});
beforeEach(() => {
  stub = stubCanvasContext();
  reduced = false;
});
afterEach(() => {
  handle?.dispose();
  handle = undefined;
  stub.restore();
});
afterAll(() => {
  document.body.innerHTML = '';
});

describe('the feeds', () => {
  it('end in a complete event after a pass-complete, in one batch', () => {
    for (const feed of [tapeFeed, ghostFeed]) {
      const batch = feed[completeIndex(feed)]!;
      expect(batch.map((e) => e.type).slice(-2)).toEqual(['pass-complete', 'complete']);
    }
  });
});

describe('a tape feed', () => {
  it('shows no letter text and disabled controls until complete, then develops into a J-card', () => {
    mount({ withPrint: true });
    const at = completeIndex(tapeFeed);
    deliver(tapeFeed.slice(0, at));
    time.advance(500);

    // Before complete: R11.4, R11.5, R11.1
    expect(text()).not.toContain(copy.demoTape.letter);
    expect(text()).not.toContain(copy.demoTape.title);
    expect(host.querySelector('.gt-dr-status')!.textContent).toBe(copy.darkroom.notYetDeveloped);
    expect(button(copy.actions.saveAsImage)!.disabled).toBe(true);
    expect(button(copy.actions.replyWithTape)!.disabled).toBe(true);
    expect(visible(button(copy.actions.startOver))).toBe(false);
    const canvas = host.querySelector('canvas')!;
    expect(canvas.getAttribute('aria-hidden')).toBe('true');
    expect(canvas.childNodes).toHaveLength(0);
    expect(canvas.textContent).toBe('');
    expect(host.querySelector('.gt-dr-pass')!.textContent).toBe(copy.darkroom.passLabel(1));
    expect(stops).toBe(0);

    // At complete: text is written, hidden until the Fixing moment ends (R8.2, R14.1)
    deliver(tapeFeed.slice(at));
    time.advance(100);
    const paper = host.querySelector<HTMLElement>('.gt-dr-paper')!;
    expect(text()).toContain(copy.demoTape.letter);
    expect(text()).toContain(copy.demoTape.title);
    expect(paper.dataset.revealed).toBe('false');
    expect(button(copy.actions.saveAsImage)!.disabled).toBe(false);
    expect(button(copy.actions.replyWithTape)!.disabled).toBe(false);
    expect(visible(button(copy.actions.startOver))).toBe(true);
    expect(stops).toBe(1);
    expect(canvas.textContent).toBe('');

    // After the Fixing moment: revealed, J-card, no replay control (R14.5)
    time.advance(FIX_TOTAL_MS + 100);
    expect(paper.dataset.revealed).toBe('true');
    expect(canvas.hidden).toBe(true);
    expect(host.querySelector('.gt-jcard')).not.toBeNull();
    expect(host.querySelector('.gt-dr-line')?.textContent ?? '').toBe('');
    expect(host.querySelector('h2')!.textContent).toBe(copy.demoTape.title);
    expect(host.querySelector('.gt-dr-status')!.textContent).toBe(copy.darkroom.developed);
    expect(host.querySelector('.gt-dr-played')!.textContent).toBe(copy.darkroom.playedTimes(1));
    expect(button(copy.actions.playAgain)).toBeUndefined();
    expect(stops).toBe(1);

    // Reply gets the verified tape (R14.3 is the page's job)
    button(copy.actions.replyWithTape)!.click();
    expect(replies).toEqual([tapePayload]);
  });

  it('applies the end state at once under reduced motion (R8.3)', () => {
    reduced = true;
    mount();
    deliver(tapeFeed);
    time.advance(16 * 3);
    expect(host.querySelector<HTMLElement>('.gt-dr-paper')!.dataset.revealed).toBe('true');
    expect(text()).toContain(copy.demoTape.letter);
  });

  it('Start over empties the tray and removes every letter character', () => {
    mount();
    deliver(tapeFeed);
    time.advance(FIX_TOTAL_MS + 100);
    button(copy.actions.startOver)!.click();
    time.advance(100);
    expect(startOvers).toBe(1);
    expect(text()).not.toContain(copy.demoTape.letter);
    expect(host.querySelector<HTMLElement>('.gt-dr-paper')!.hidden).toBe(true);
    expect(host.querySelector('.gt-dr-tray-empty')!.textContent).toBe(copy.darkroom.waiting);
  });
});

describe('a ghost feed', () => {
  it('ends as one paragraph with Save as image and Start over, and no Reply', () => {
    mount({ withPrint: true });
    const at = completeIndex(ghostFeed);
    deliver(ghostFeed.slice(0, at));
    time.advance(300);
    expect(text()).not.toContain(ghostPayload.kind === 'ghost' ? ghostPayload.message : '');
    deliver(ghostFeed.slice(at));
    time.advance(FIX_TOTAL_MS + 100);
    const line = host.querySelector('.gt-dr-line')!;
    expect(line.tagName).toBe('P');
    expect(line.textContent).toBe('message' in ghostPayload ? ghostPayload.message : '');
    expect(host.querySelector('.gt-jcard')).toBeNull();
    expect(visible(button(copy.actions.saveAsImage))).toBe(true);
    expect(button(copy.actions.saveAsImage)!.disabled).toBe(false);
    expect(visible(button(copy.actions.startOver))).toBe(true);
    expect(visible(button(copy.actions.replyWithTape))).toBe(false);
  });

  it('leaves Save as image out when no print loader exists', () => {
    mount();
    deliver(ghostFeed);
    time.advance(FIX_TOTAL_MS + 100);
    expect(button(copy.actions.saveAsImage)).toBeUndefined();
  });
});

describe('feeds that do not complete never develop (R11.7, R11.8)', () => {
  const stalled = (): DecoderEvent[][] => tapeFeed.slice(0, completeIndex(tapeFeed));
  const lost: DecoderEvent[] = [{ type: 'pass-discarded', reason: 'signal-lost' }];

  it.each([
    ['stalled', (): DecoderEvent[][] => stalled()],
    ['failed (signal lost)', (): DecoderEvent[][] => [...stalled(), lost]],
  ])('%s: no letter text, both controls disabled, label kept', (_name, feed) => {
    mount({ withPrint: true });
    deliver(feed());
    time.advance(2000);
    expect(text()).not.toContain(copy.demoTape.letter);
    expect(text()).not.toContain(copy.demoTape.title);
    expect(host.querySelector('.gt-dr-status')!.textContent).toBe(copy.darkroom.notYetDeveloped);
    expect(button(copy.actions.saveAsImage)!.disabled).toBe(true);
    expect(button(copy.actions.replyWithTape)!.disabled).toBe(true);
    expect(stops).toBe(0);
  });

  it('cancelled: reset removes the paper and keeps the controls off', () => {
    mount({ withPrint: true });
    deliver(stalled());
    handle!.reset();
    time.advance(100);
    expect(host.querySelector<HTMLElement>('.gt-dr-paper')!.hidden).toBe(true);
    expect(button(copy.actions.replyWithTape)!.disabled).toBe(true);
    expect(text()).not.toContain(copy.demoTape.letter);
  });
});

describe('announcements (R32.4, R14.4, R32.5)', () => {
  const texts = (): string[] => announced.map((a) => a.text);

  it('posts one announcement for listening, signal, header, pass-complete and complete within 1000 ms', () => {
    mount();
    handle!.listening();
    deliver(tapeFeed);
    time.advance(200);
    const all = texts();
    expect(all).toContain(copy.darkroom.listening);
    expect(all).toContain(copy.a11y.signalDetected);
    const head = tapeFeed.flat().find((e) => e.type === 'header');
    if (head?.type !== 'header') throw new Error('feed has no header');
    expect(all).toContain(copy.a11y.headerExpected(Math.ceil(head.estimatedSecondsRemaining)));
    const done = tapeFeed.flat().find((e) => e.type === 'pass-complete');
    if (done?.type !== 'pass-complete') throw new Error('feed has no pass-complete');
    expect(all).toContain(copy.a11y.passComplete(done.pass, Math.round(done.clarity * 100)));
    const finalText = copy.a11y.developedTape(copy.demoTape.title, copy.demoTape.from, copy.demoTape.to, copy.demoTape.tracks, copy.demoTape.letter);
    expect(all.filter((t) => t === finalText)).toHaveLength(1);
    expect(new Set(announced.map((a) => a.key)).size).toBe(announced.length);
  });

  it('announces the ghost message once', () => {
    mount();
    deliver(ghostFeed);
    time.advance(200);
    expect(texts().filter((t) => t === copy.a11y.developedGhost('Shelter open at the hall.'))).toHaveLength(1);
  });

  it('announces and shows each discard message, the still-faint guidance and already-received', () => {
    mount();
    const tape = synthTape(tapePayload);
    const head = tapeFeed.flat().find((e) => e.type === 'header')!;
    handle!.push([head]);
    time.advance(32);
    for (const [reason, message] of [
      ['header-invalid', copy.notices.headerInvalid],
      ['alignment-failed', copy.notices.alignmentFailed],
      ['signal-lost', copy.notices.signalLost],
    ] as const) {
      handle!.push([{ type: 'pass-discarded', reason }]);
      time.advance(32);
      expect(texts()).toContain(message);
      expect(host.querySelector('.gt-dr-notice')!.textContent).toBe(message);
      // The pass was discarded; the next header starts a new one.
      handle!.push([head]);
      time.advance(32);
    }
    // A pass that ends without complete: the faint notice follows after the grace time (R9.1)
    handle!.push([passComplete(tape, 1, { clarity: 0.4 })]);
    time.advance(300);
    expect(texts()).toContain(copy.notices.stillFaint);
    expect(host.querySelector('.gt-dr-notice')!.textContent).toBe(copy.notices.stillFaint);

    // After complete: already-received (R9.8)
    handle!.reset();
    deliver(tapeFeed);
    handle!.push([{ type: 'already-received', tapeId: tape.tapeId }]);
    time.advance(100);
    expect(texts()).toContain(copy.notices.alreadyReceived);
    expect(text()).toContain(copy.demoTape.letter);
  });

  it('never puts provisional characters in an announcement', () => {
    mount();
    deliver(tapeFeed.slice(0, completeIndex(tapeFeed)));
    time.advance(200);
    for (const t of texts()) expect(t).not.toContain(copy.demoTape.letter);
  });
});

describe('Safelight label and accessibility scan (R32.8, R32.9)', () => {
  it('has a visible text label for each Safelight state', () => {
    mount();
    const label = (): string => host.querySelector('.gt-dr-safelight-label')!.textContent ?? '';
    expect(label()).toBe(copy.darkroom.safelightOn);
    handle!.push([{ type: 'signal-detected', atSample: 0 }]);
    time.advance(16);
    expect(label()).toBe(copy.darkroom.safelightFlickering);
    time.advance(400);
    expect(label()).toBe(copy.darkroom.safelightOn);
    deliver(tapeFeed);
    time.advance(FIX_TOTAL_MS + 100);
    expect(label()).toBe(copy.darkroom.safelightOff);
  });

  it('has no serious or critical axe violations while receiving and when developed', async () => {
    mount({ withPrint: true });
    const options = { rules: { 'color-contrast': { enabled: false } } };
    const serious = async (): Promise<string[]> => {
      const result = await axe.run(document.body, options);
      return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
    };
    deliver(tapeFeed.slice(0, completeIndex(tapeFeed)));
    time.advance(200);
    expect(await serious()).toEqual([]);
    deliver(tapeFeed.slice(completeIndex(tapeFeed)));
    time.advance(FIX_TOTAL_MS + 100);
    expect(await serious()).toEqual([]);
  });
});
