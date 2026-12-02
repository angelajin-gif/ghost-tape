// Live duration (R20.1, R20.2, R20.5, R20.6), scope-cut version of task 5.2: instead of a
// closed-form estimate it asks the port to encode the draft in the worker, after a debounce, with
// the Carrier's profile. KNOWN DEVIATION from R20.3/R20.4 (no per-keystroke encode): at most one
// encode starts per debounce window. Latest request wins; late results are ignored.
import type { AudioPort } from '../audioPort';
import { carrierProfile, type Carrier } from '../carriers';
import { ENCODE_TIMEOUT_MS } from '../tokens';
import { draftToPayload, type Draft } from './draft';
import { realTimer, type TimerApi } from './timer';

export const DURATION_DEBOUNCE_MS = 300;
/** One of the two rates `AudioPort.encode` accepts; the duration does not depend on it (within 0.1 s). */
export const DURATION_SAMPLE_RATE = 48000;

export interface LiveDurationState {
  /** Duration of the last valid, encoded draft. */
  readonly seconds: number | undefined;
  /** True when the draft is invalid or its encode failed, so `seconds` belongs to older content. */
  readonly outdated: boolean;
}

export interface LiveDurationOptions {
  readonly port: Pick<AudioPort, 'encode'>;
  readonly carrier: Carrier;
  readonly onChange: (state: LiveDurationState) => void;
  readonly timer?: TimerApi;
  readonly debounceMs?: number;
}

export interface LiveDuration {
  readonly state: LiveDurationState;
  /** `valid` is the validator's verdict; invalid content is never sent to the encoder. */
  update(draft: Draft, valid: boolean): void;
  dispose(): void;
}

export function createLiveDuration(options: LiveDurationOptions): LiveDuration {
  const timer = options.timer ?? realTimer;
  const debounceMs = options.debounceMs ?? DURATION_DEBOUNCE_MS;
  let state: LiveDurationState = { seconds: undefined, outdated: false };
  let request = 0;
  let handle: unknown;
  let disposed = false;

  const set = (next: LiveDurationState): void => {
    if (next.seconds === state.seconds && next.outdated === state.outdated) return;
    state = next;
    options.onChange(state);
  };
  const cancelTimer = (): void => {
    if (handle !== undefined) timer.clear(handle);
    handle = undefined;
  };
  const markOutdated = (): void => {
    if (state.seconds !== undefined) set({ seconds: state.seconds, outdated: true });
  };

  return {
    get state() {
      return state;
    },
    update(draft, valid) {
      if (disposed) return;
      request += 1;
      cancelTimer();
      if (!valid) {
        markOutdated();
        return;
      }
      const mine = request;
      handle = timer.set(() => {
        handle = undefined;
        options.port
          .encode(draftToPayload(draft), carrierProfile(options.carrier), DURATION_SAMPLE_RATE, ENCODE_TIMEOUT_MS)
          .then(
            (result) => {
              if (disposed || mine !== request) return; // a newer edit superseded this result
              if (result.ok) set({ seconds: result.value.durationSec, outdated: false });
              else markOutdated();
            },
            () => {
              if (!disposed && mine === request) markOutdated();
            },
          );
      }, debounceMs);
    },
    dispose() {
      disposed = true;
      cancelTimer();
    },
  };
}
