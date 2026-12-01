// File feeder (design D9, R12.3, R12.4, R12.7, R12.9, R12.10).
//
// Cuts decoded samples into chunks, releases them to a sink by the audio clock
// (1x real time by default), and calls flush() exactly once after the last chunk.
// Chunk boundaries depend only on the index and the sample count, never on timing,
// so pacing and Skip change when a chunk is released and never what it contains:
// the decoder sees the same chunks in the same order as in an unpaced run.
//
// Generic over a sink. The page plugs the port's feed session in as
//   { push: (c) => session.push(c), flush: () => session.finish() }
// There is deliberately no reset(): starting a new reception creates a new feeder
// (and the page resets its own state before the first sample, R12.9).
//
// Demo file: the page passes `onSkip: () => playHandle.stop()` so that Skip also
// silences the speaker, since the sound would no longer match the screen (D9).
// `onSkip` fires at most once, and never after the feeder has finished.

/** Longest chunk allowed, in seconds. Keeps each main-thread task far below 50 ms. */
export const FEEDER_MAX_CHUNK_SEC = 1;
const DEFAULT_CHUNK_SEC = 0.5;
/** Longest single wait while polling the clock, so a clock that drifts is rechecked. */
const MAX_POLL_MS = 50;

export interface FeederSink {
  push(chunk: Float32Array): void;
  /** Called exactly once, after the last chunk. */
  flush(): void;
}

export interface FeederOptions {
  readonly samples: Float32Array;
  readonly rate: number;
  /** Seconds per chunk, clamped to (0, FEEDER_MAX_CHUNK_SEC]. Default 0.5. */
  readonly chunkSec?: number;
  /** Speed relative to real time. 1 = real time, Infinity = no pacing. Default 1. */
  readonly paceX?: number;
  /** Audio clock in seconds (AudioContext.currentTime, or a monotonic timer when no audio plays). */
  readonly clock: () => number;
  readonly sink: FeederSink;
  /** Clock reading at which chunk 0 is due. Default: the clock reading when run() starts. */
  readonly startSec?: number;
  /** Called once when skip() takes effect. The demo flow stops its PlayHandle here. */
  readonly onSkip?: () => void;
  /** Waits about `ms` milliseconds. Default setTimeout. Injected by tests. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Gives the browser a turn between chunks. Default: one MessageChannel message. */
  readonly yieldTurn?: () => Promise<void>;
}

export interface Feeder {
  /** Feeds every chunk, then flushes once. Resolves after the flush. Calling it again returns the same promise. */
  run(): Promise<void>;
  /** Release the remaining chunks at full speed. Idempotent; ignored once finished. */
  skip(): void;
  readonly skipped: boolean;
  readonly finished: boolean;
  /** Number of chunks the samples are cut into. */
  readonly chunkCount: number;
}

/** [start, end) sample indices of chunk `index`; fixed by index so timing cannot move them. */
export function chunkBounds(totalSamples: number, rate: number, chunkSec: number, index: number): readonly [number, number] {
  const size = chunkSec * rate;
  const start = Math.min(totalSamples, Math.floor(index * size));
  const end = Math.min(totalSamples, Math.floor((index + 1) * size));
  return [start, end];
}

function messageChannelTurn(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (): void => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}

function timeoutSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createFeeder(options: FeederOptions): Feeder {
  const { samples, rate, clock, sink } = options;
  const requestedChunkSec = options.chunkSec ?? DEFAULT_CHUNK_SEC;
  const chunkSec = Number.isFinite(requestedChunkSec) && requestedChunkSec > 0 ? Math.min(requestedChunkSec, FEEDER_MAX_CHUNK_SEC) : DEFAULT_CHUNK_SEC;
  const paceX = options.paceX ?? 1;
  const sleep = options.sleep ?? timeoutSleep;
  const yieldTurn = options.yieldTurn ?? messageChannelTurn;

  // A chunk holds at least one sample, so the count is by length, not by floor boundaries.
  const chunkCount = samples.length === 0 ? 0 : Math.ceil(samples.length / Math.max(1, Math.floor(chunkSec * rate)));

  let skipped = false;
  let finished = false;
  let running: Promise<void> | null = null;
  let wake: (() => void) | null = null;

  const skip = (): void => {
    if (skipped || finished) return;
    skipped = true;
    wake?.();
    options.onSkip?.();
  };

  /** Waits until chunk `index` is due, or until skip() is called. */
  const waitUntilDue = async (startSec: number, index: number): Promise<void> => {
    if (!(paceX > 0) || !Number.isFinite(paceX)) return;
    const dueSec = startSec + (index * chunkSec) / paceX;
    while (!skipped) {
      const remainingMs = (dueSec - clock()) * 1000;
      if (remainingMs <= 0) return;
      await Promise.race([
        sleep(Math.min(remainingMs, MAX_POLL_MS)),
        new Promise<void>((resolve) => {
          wake = resolve;
        }),
      ]);
      wake = null;
    }
  };

  const feed = async (): Promise<void> => {
    const startSec = options.startSec ?? clock();
    for (let i = 0; i < chunkCount; i++) {
      await waitUntilDue(startSec, i);
      const [start, end] = chunkBounds(samples.length, rate, chunkSec, i);
      if (end > start) sink.push(samples.subarray(start, end));
      await yieldTurn();
    }
    finished = true;
    sink.flush();
  };

  return {
    run: () => (running ??= feed()),
    skip,
    get skipped() {
      return skipped;
    },
    get finished() {
      return finished;
    },
    chunkCount,
  };
}
