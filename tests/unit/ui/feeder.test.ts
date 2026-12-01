import { describe, expect, it } from 'vitest';
import { createDecoder, encodePayload } from '../../../src/modem';
import type { DecoderEvent } from '../../../src/modem/types';
import { chunkBounds, createFeeder, FEEDER_MAX_CHUNK_SEC, type FeederSink } from '../../../src/ui/feeder';

const RATE = 48000;

// Short ghost keeps the real decode fast; built once for the whole file.
const encoded = encodePayload({ kind: 'ghost', message: 'Meet at the old pier.' }, { profile: 'standard', sampleRate: RATE });
if (!encoded.ok) throw new Error('test fixture failed to encode');
const track = encoded.value.samples;

const instant = (): Promise<void> => Promise.resolve();

interface Log {
  readonly chunks: Float32Array[];
  readonly batches: DecoderEvent[][];
  flushes: number;
  flushEvents: DecoderEvent[];
  order: string[];
}

/** A real decoder behind the sink, recording every call. */
function decoderSink(onPush?: (index: number) => void): { sink: FeederSink; log: Log } {
  const decoder = createDecoder({ sampleRate: RATE });
  const log: Log = { chunks: [], batches: [], flushes: 0, flushEvents: [], order: [] };
  const sink: FeederSink = {
    push(chunk) {
      log.order.push('push');
      log.chunks.push(chunk);
      log.batches.push(decoder.push(chunk));
      onPush?.(log.chunks.length - 1);
    },
    flush() {
      log.order.push('flush');
      log.flushes += 1;
      log.flushEvents = decoder.flush();
    },
  };
  return { sink, log };
}

async function unpaced(): Promise<Log> {
  const { sink, log } = decoderSink();
  await createFeeder({ samples: track, rate: RATE, paceX: Infinity, clock: () => 0, sink, yieldTurn: instant }).run();
  return log;
}

describe('createFeeder', () => {
  it('cuts at most 1 s chunks whose concatenation equals the input, then flushes once, in order', async () => {
    const log = await unpaced();
    expect(log.chunks.length).toBeGreaterThan(1);
    for (const c of log.chunks) expect(c.length).toBeLessThanOrEqual(FEEDER_MAX_CHUNK_SEC * RATE);
    const joined = new Float32Array(log.chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of log.chunks) {
      joined.set(c, at);
      at += c.length;
    }
    expect(joined).toEqual(track);
    expect(log.flushes).toBe(1);
    expect(log.order.at(-1)).toBe('flush');
    expect(log.order.filter((x) => x === 'flush')).toHaveLength(1);
  });

  it('clamps a chunk size above 1 s and keeps boundaries fixed by index at an odd rate', () => {
    const feeder = createFeeder({ samples: new Float32Array(100_000), rate: RATE, chunkSec: 5, clock: () => 0, sink: { push() {}, flush() {} } });
    expect(feeder.chunkCount).toBe(Math.ceil(100_000 / RATE));
    const odd = 44101;
    let covered = 0;
    for (let i = 0; i < 4; i++) {
      const [s, e] = chunkBounds(100_000, odd, 0.5, i);
      expect(s).toBe(covered);
      covered = e;
    }
    expect(covered).toBeGreaterThan(0);
  });

  it('releases chunk i no earlier than i * chunkSec / paceX on the clock', async () => {
    let nowSec = 10;
    const sleep = (ms: number): Promise<void> => {
      nowSec += ms / 1000;
      return Promise.resolve();
    };
    const releasedAt: number[] = [];
    const sink: FeederSink = { push: () => void releasedAt.push(nowSec), flush() {} };
    const short = track.subarray(0, RATE * 3);
    await createFeeder({ samples: short, rate: RATE, chunkSec: 0.5, paceX: 2, clock: () => nowSec, sink, sleep, yieldTurn: instant }).run();
    expect(releasedAt).toHaveLength(6);
    releasedAt.forEach((t, i) => expect(t).toBeGreaterThanOrEqual(10 + i * 0.25 - 1e-9));
  });

  it('handles empty input with one flush and no chunks', async () => {
    let pushes = 0;
    let flushes = 0;
    await createFeeder({ samples: new Float32Array(0), rate: RATE, clock: () => 0, sink: { push: () => void pushes++, flush: () => void flushes++ }, yieldTurn: instant }).run();
    expect([pushes, flushes]).toEqual([0, 1]);
  });

  it('skip at any point, or twice, gives the same decoder events as unpaced', async () => {
    const baseline = await unpaced();
    for (const skipAfter of [-1, 0, 3, 10, baseline.chunks.length - 1]) {
      let nowSec = 0;
      const sleep = (ms: number): Promise<void> => {
        nowSec += ms / 1000;
        return Promise.resolve();
      };
      let feeder: ReturnType<typeof createFeeder> | undefined;
      let skips = 0;
      const { sink, log } = decoderSink((i) => {
        if (i === skipAfter) {
          feeder?.skip();
          feeder?.skip();
        }
      });
      feeder = createFeeder({ samples: track, rate: RATE, paceX: 1, clock: () => nowSec, sink, sleep, yieldTurn: instant, onSkip: () => void skips++ });
      if (skipAfter === -1) {
        feeder.skip();
        feeder.skip();
      }
      await feeder.run();
      expect(log.batches, `skipAfter=${skipAfter}`).toEqual(baseline.batches);
      expect(log.flushEvents).toEqual(baseline.flushEvents);
      expect(log.flushes).toBe(1);
      expect(skips).toBe(1);
    }
  });

  it('skip wakes a pending wait without advancing the clock', async () => {
    let skips = 0;
    const feeder = createFeeder({
      samples: track.subarray(0, RATE * 2),
      rate: RATE,
      paceX: 1,
      clock: () => 0, // never advances: only skip can release chunk 1
      sink: { push() {}, flush() {} },
      sleep: () => new Promise<void>(() => {}), // never resolves
      yieldTurn: instant,
      onSkip: () => void skips++,
    });
    const done = feeder.run();
    await instant();
    feeder.skip();
    await done;
    expect(feeder.finished).toBe(true);
    expect(skips).toBe(1);
  });

  it('ignores skip after finish and never calls onSkip', async () => {
    let skips = 0;
    const { sink, log } = decoderSink();
    const feeder = createFeeder({ samples: track, rate: RATE, paceX: Infinity, clock: () => 0, sink, yieldTurn: instant, onSkip: () => void skips++ });
    await feeder.run();
    feeder.skip();
    expect(feeder.skipped).toBe(false);
    expect(skips).toBe(0);
    expect(log.flushes).toBe(1);
    await feeder.run();
    expect(log.flushes).toBe(1);
  });

  it('has no reset', () => {
    const feeder = createFeeder({ samples: track, rate: RATE, clock: () => 0, sink: { push() {}, flush() {} } });
    expect('reset' in feeder).toBe(false);
  });

  it('decodes the tape through the feeder (sanity: the real decoder completes)', async () => {
    const log = await unpaced();
    const all = [...log.batches.flat(), ...log.flushEvents];
    expect(all.some((e) => e.type === 'complete')).toBe(true);
  });
});
