// REC and Download audio, without any DOM (R21, R25, R27.3). One REC press is one whole-track
// `encode` through the port (no streaming), then ordinary playback of the finished track.
//
// Phases: idle -> generating -> playing -> done, or generating -> failed. The view maps them to the
// Cassette (spinning while generating or playing), the "recording" and "done" text, and the
// sending options (shown from `playing` on, so as soon as generation succeeded, R21.4).
import { encodeWav } from '../../audio/wav';
import type { Payload } from '../../modem/index';
import type { AudioPort, PlayHandle } from '../audioPort';
import { carrierProfile } from '../carriers';
import * as copy from '../copy';
import { ENCODE_TIMEOUT_MS } from '../tokens';
import { draftToPayload, type Draft } from './draft';
import { wavFileName } from './fileName';
import { messageForReason } from './messages';

export type RecorderPhase = 'idle' | 'generating' | 'playing' | 'done' | 'failed';

export interface RecordedTrack {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  readonly durationSec: number;
  /** The draft this track was made from; its title names the downloaded file. */
  readonly draft: Draft;
}

export interface RecorderState {
  readonly phase: RecorderPhase;
  /** Present from `playing` on, until the sender edits the card. */
  readonly track?: RecordedTrack;
  /** Plain-language failure text, only in `failed`. */
  readonly message?: string;
}

export type RecorderPort = Pick<AudioPort, 'ensureContext' | 'encode' | 'play'>;

export interface RecorderOptions {
  readonly port: RecorderPort;
  readonly onChange: (state: RecorderState) => void;
}

export interface Recorder {
  readonly state: RecorderState;
  /** Ignored while generating (R21.8). Call it inside the user gesture so the context can resume. */
  press(draft: Draft): void;
  /** The card changed: the track no longer matches it. Stops playback and drops the track. */
  invalidate(): void;
  dispose(): void;
}

/** 44100 and 48000 are used as they are; any other context rate gets a 48000 Hz track (R21.3). */
export function trackRate(contextRate: number): number {
  return contextRate === 44100 ? 44100 : 48000;
}

export function createRecorder(options: RecorderOptions): Recorder {
  const { port } = options;
  let state: RecorderState = { phase: 'idle' };
  /** Bumped by every press and invalidation; a late result from an older run is dropped. */
  let run = 0;
  /** An edit arrived while generating: the finished track is dropped instead of offered. */
  let stale = false;
  let playing: PlayHandle | undefined;
  let disposed = false;

  const set = (next: RecorderState): void => {
    if (disposed) return;
    state = next;
    options.onChange(state);
  };
  const stopPlayback = (): void => {
    const handle = playing;
    playing = undefined;
    handle?.stop();
  };
  const fail = (mine: number, message: string): void => {
    if (mine === run) set({ phase: 'failed', message });
  };

  const generate = async (draft: Draft, mine: number): Promise<void> => {
    // Called first and synchronously from the press, so the context is resumed inside the gesture.
    let context: Awaited<ReturnType<RecorderPort['ensureContext']>>;
    try {
      context = await port.ensureContext();
    } catch {
      return fail(mine, copy.validation.recordFailed);
    }
    if (!context.ok) return fail(mine, copy.validation.recordFailed);
    const rate = trackRate(context.value.sampleRate);

    let result: Awaited<ReturnType<RecorderPort['encode']>>;
    try {
      result = await port.encode(draftToPayload(draft), carrierProfile('link'), rate, ENCODE_TIMEOUT_MS);
    } catch {
      return fail(mine, copy.validation.recordFailed);
    }
    if (mine !== run) return;
    if (!result.ok) return fail(mine, messageForReason(result.reason, { tracks: draft.tracks }).text);
    if (stale) {
      set({ phase: 'idle' });
      return;
    }

    const track: RecordedTrack = { samples: result.value.samples, sampleRate: rate, durationSec: result.value.durationSec, draft };
    set({ phase: 'playing', track });
    const finish = (): void => {
      if (mine === run && !disposed) set({ phase: 'done', track });
    };
    try {
      const handle = port.play(track.samples, rate);
      playing = handle;
      handle.ended.then(finish, finish);
    } catch {
      // No audio output (for example a headless browser): the tape exists, so the flow continues.
      finish();
    }
  };

  return {
    get state() {
      return state;
    },
    press(draft) {
      if (disposed || state.phase === 'generating') return;
      stopPlayback();
      run += 1;
      stale = false;
      set({ phase: 'generating' });
      void generate(draft, run);
    },
    invalidate() {
      if (state.phase === 'generating') {
        stale = true;
        return;
      }
      if (state.phase === 'idle') return;
      run += 1;
      stopPlayback();
      set({ phase: 'idle' });
    },
    dispose() {
      disposed = true;
      run += 1;
      stopPlayback();
    },
  };
}

// ---- Download audio (R25) ----

/** Length and size of the WAV file, known before any bytes are made: 44-byte header plus 2 bytes per sample (R25.5, R25.6). */
export function wavFacts(sampleCount: number, sampleRate: number): { readonly seconds: number; readonly megabytes: number } {
  const oneDecimal = (x: number): number => Math.round(x * 10) / 10;
  return { seconds: oneDecimal(sampleCount / sampleRate), megabytes: oneDecimal((44 + 2 * sampleCount) / 1_000_000) };
}

export interface DownloaderOptions {
  readonly port: Pick<AudioPort, 'encode'>;
  /** Hands the file to the browser. May throw when the save is blocked. */
  readonly save: (blob: Blob, fileName: string) => void;
}

export type DownloadResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface Downloader {
  /** Track the file is made from: the REC track, or the re-encoded one when the `file` profile differs. */
  download(track: RecordedTrack): Promise<DownloadResult>;
  /** A new REC track replaces the cached `file` render. */
  reset(): void;
}

export function createDownloader(options: DownloaderOptions): Downloader {
  /** Only used when the `file` profile differs from the `link` profile. Kept so a retry does not render again. */
  let fileRender: { readonly source: RecordedTrack; readonly samples: Float32Array } | undefined;

  const samplesFor = async (track: RecordedTrack): Promise<Float32Array | undefined> => {
    if (carrierProfile('file') === carrierProfile('link')) return track.samples;
    if (fileRender?.source === track) return fileRender.samples;
    const payload: Payload = draftToPayload(track.draft);
    const result = await options.port.encode(payload, carrierProfile('file'), track.sampleRate, ENCODE_TIMEOUT_MS);
    if (!result.ok) return undefined;
    fileRender = { source: track, samples: result.value.samples };
    return result.value.samples;
  };

  return {
    async download(track) {
      try {
        const samples = await samplesFor(track);
        if (samples === undefined) return { ok: false, reason: 'encode' };
        const wav = encodeWav(samples, track.sampleRate);
        if (!wav.ok) return { ok: false, reason: wav.reason };
        // A copy into a plain ArrayBuffer: the Blob must not share memory the caller may reuse.
        options.save(new Blob([wav.value.slice().buffer], { type: 'audio/wav' }), wavFileName(track.draft.title));
        return { ok: true };
      } catch {
        return { ok: false, reason: 'save' };
      }
    },
    reset() {
      fileRender = undefined;
    },
  };
}
