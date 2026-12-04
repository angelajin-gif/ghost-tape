// ON AIR for the Composer's side B: the finished ghost track loops from the speaker. Single passes are
// scheduled on the audio clock (period = pass + a fixed gap of silence), a tick keeps the current and
// the next pass queued, a frozen clock counts as a failure, and the screen is kept awake. This is the
// scheduling of pages/broadcast.ts (R28, R29) without its editing UI: the message is final here.
import { LOOP_GAP_SECONDS } from '../../modem/modulate';
import type { AudioPort } from '../audioPort';
import { passPeriodSec } from '../passClock';
import { BROADCAST_LEAD_SEC, BROADCAST_STALL_TICKS, BROADCAST_TICK_MS } from '../tokens';

export type AirPort = Pick<AudioPort, 'ensureContext' | 'schedule' | 'nowSec' | 'keepAwake'>;

export interface AirLoopOptions {
  readonly port: AirPort;
  /** The scheduler stalled or the browser refused to play. The loop has already stopped. */
  readonly onFail: () => void;
  /** Called whenever `on` changes. */
  readonly onChange?: (on: boolean) => void;
}

export interface AirLoop {
  readonly on: boolean;
  /**
   * Start looping `samples`. Call it inside the tap: the audio context is resumed before any await.
   * `startAtSec` (audio clock) is the earliest time the first pass may begin, so a loop can wait for a
   * sound that is still playing and keep the normal gap after it.
   */
  start(samples: Float32Array, sampleRate: number, startAtSec?: number): Promise<void>;
  stop(): void;
  dispose(): void;
}

export function createAirLoop(options: AirLoopOptions): AirLoop {
  const { port } = options;
  let on = false;
  let starting = false;
  /** Bumped by every stop, so a start that is still waiting for the audio context gives up. */
  let epoch = 0;
  let disposed = false;
  let t0Sec = 0;
  let periodSec = 0;
  let lastK = -1;
  let samples: Float32Array | undefined;
  let rate = 48000;
  let queued: { k: number; cancel: () => void }[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let lock: { release(): void } | undefined;
  let lastNow = Number.NaN;
  let frozenTicks = 0;
  const setOn = (next: boolean): void => {
    if (on === next) return;
    on = next;
    options.onChange?.(on);
  };
  const queuePass = (k: number): void => {
    if (samples === undefined) return;
    const handle = port.schedule(samples, rate, t0Sec + k * periodSec);
    queued.push({ k, cancel: () => handle.cancel() });
    lastK = k;
  };
  const release = (): void => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    for (const q of queued) q.cancel();
    queued = [];
    lock?.release();
    lock = undefined;
    samples = undefined;
    lastK = -1;
    setOn(false);
  };
  const tick = (): void => {
    if (disposed || !on) return;
    const now = port.nowSec;
    frozenTicks = now === lastNow ? frozenTicks + 1 : 0;
    lastNow = now;
    if (frozenTicks >= BROADCAST_STALL_TICKS) {
      release();
      options.onFail();
      return;
    }
    try {
      // Queue the pass after the next once the clock is past the middle of the pass before it.
      if (now > t0Sec + lastK * periodSec - periodSec / 2) queuePass(lastK + 1);
    } catch {
      release();
      options.onFail();
      return;
    }
    // Passes that already ended need no cancel handle any more.
    queued = queued.filter((q) => t0Sec + (q.k + 1) * periodSec >= now);
  };
  return {
    get on() {
      return on;
    },
    async start(track, sampleRate, startAtSec) {
      if (on || starting || disposed) return;
      starting = true;
      const mine = epoch;
      // Inside the tap, before any await: iOS needs the gesture to start the audio context.
      const contextPending = port.ensureContext();
      try {
        const context = await contextPending;
        if (disposed || mine !== epoch) return; // stopped while the context was starting
        if (!context.ok) {
          options.onFail();
          return;
        }
        samples = track;
        rate = sampleRate;
        periodSec = passPeriodSec(track.length, sampleRate, LOOP_GAP_SECONDS);
        t0Sec = Math.max(port.nowSec + BROADCAST_LEAD_SEC, startAtSec ?? 0);
        queued = [];
        lastK = -1;
        queuePass(0);
        queuePass(1);
        lastNow = Number.NaN;
        frozenTicks = 0;
        setOn(true);
        timer = setInterval(tick, BROADCAST_TICK_MS);
        void port.keepAwake().then(
          (l) => {
            if (on && !disposed) lock = l;
            else l.release();
          },
          () => undefined,
        );
      } catch {
        release();
        if (!disposed) options.onFail();
      } finally {
        starting = false;
      }
    },
    stop() {
      epoch += 1;
      if (!on) return;
      release();
    },
    dispose() {
      disposed = true;
      epoch += 1;
      release();
    },
  };
}
