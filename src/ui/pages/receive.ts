// Receive route (`/receive`, R12), the radio: one round power button that listens on the microphone
// (R3), and a small file icon that feeds an uploaded sound file through the same decoder (R12.3 to
// R12.10). Also the target of the Side B QR code: a plain /receive route, no mode hint.
//
// All audio goes through the AudioPort. The radio view follows decoder events only; this page decides
// when listening starts and stops and which failure message is shown, never what the paper shows.
// The radio never plays sound: what it hears comes from another device.
import { getAudioPort } from '../appPort';
import type { AudioPort, ListenSession } from '../audioPort';
import * as copy from '../copy';
import { mountRadio, type RadioHandle } from '../darkroom/radio';
import { createFeeder, type Feeder } from '../feeder';
import { MIC_MESSAGE, rateSupported, sharedPermission, type PermissionSession } from '../micMessages';
import { saveLetterImage } from '../print/render';
import type { RouteModule } from '../routes';
import type { DecoderEvent } from '../../modem/types';

export interface ReceiveDeps {
  readonly getPort: () => AudioPort;
  /** Feeder speed relative to real time; 1 unless a test says otherwise [R12.4]. */
  readonly paceX?: number;
  readonly session?: PermissionSession;
  /** Monotonic clock in seconds for pacing a silent file feed; no audio plays for uploads (D9). */
  readonly clockSec?: () => number;
  /** Replaces the browser save of the letter image (tests). */
  readonly saveImage?: (blob: Blob, fileName: string) => void;
}


export function createReceivePage(deps: ReceiveDeps): RouteModule {
  const session: PermissionSession = deps.session ?? { permissionConfirmed: false };
  const clockSec = deps.clockSec ?? ((): number => performance.now() / 1000);
  let teardown: (() => void) | undefined;
  return {
    mount(host, context) {
      teardown?.();
      const doc = host.ownerDocument;
      const port = deps.getPort();
      const announce = context?.announce ?? ((): void => undefined);
      // ---- State ----
      let disposed = false;
      /** Bumped when a run is cancelled or replaced; late callbacks from the old run are ignored. */
      let epoch = 0;
      let busy = false; // asking for the microphone, listening, or reading and feeding a file
      let listening = false;
      let message = '';
      let completed = false;
      let headerSeen = false;
      let mic: ListenSession | undefined;
      let feed: { cancel(): void } | undefined;
      let feeder: Feeder | undefined;
      let radio: RadioHandle | undefined;
      // ---- DOM ----
      const page = doc.createElement('div');
      page.classList.add('gt-receive');
      const fileInput = doc.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = copy.receive.fileAccept;
      fileInput.hidden = true;
      fileInput.setAttribute('aria-label', copy.receive.fileInputLabel);
      fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        fileInput.value = ''; // the same file can be chosen again
        if (file) void startUpload(file);
      });
      const render = (): void => {
        // The button is green while the radio is taking in sound, from the microphone or from a file.
        radio?.view.setPower(listening || feed !== undefined);
        radio?.view.setMessage(message);
      };
      // ---- Run plumbing ----
      /** Stops every microphone track at once (the call stops them synchronously) [R3.9]. */
      const stopMic = (): Promise<void> => {
        const current = mic;
        mic = undefined;
        if (current === undefined) return Promise.resolve();
        return current.stop().catch(() => undefined);
      };
      const cancelRun = (): void => {
        epoch += 1;
        feeder?.skip();
        feed?.cancel();
        feeder = undefined;
        feed = undefined;
        void stopMic();
        busy = false;
        listening = false;
      };
      /** Batches from the decoder, ignored once their run is over. */
      const batchHandler =
        (mine: number) =>
        (events: DecoderEvent[]): void => {
          if (disposed || mine !== epoch) return;
          radio?.push(events);
          for (const e of events) {
            if (e.type === 'header') headerSeen = true;
            if (e.type === 'complete') completed = true;
          }
          if (completed && listening) {
            // `complete` ends the listening; the radio's stop hook stops the tracks [R3.9].
            listening = false;
            busy = false;
          }
          if (completed) render();
        };
      const fail = (text: string): void => {
        busy = false;
        listening = false;
        message = text;
        render();
      };
      // ---- Listen ----
      const startListen = async (): Promise<void> => {
        const mine = ++epoch;
        busy = true;
        message = '';
        render();
        // Both calls start inside the click handler, before any await, because iOS needs the gesture [R3.2].
        const contextPending = port.ensureContext();
        const listenPending = port.listen(batchHandler(mine));
        let audioContext: Awaited<typeof contextPending>;
        let listened: Awaited<typeof listenPending>;
        try {
          [audioContext, listened] = await Promise.all([contextPending, listenPending]);
        } catch {
          if (!disposed && mine === epoch) fail(copy.errors.generic);
          return;
        }
        if (disposed || mine !== epoch) {
          if (listened.ok) void listened.value.stop();
          return;
        }
        if (!listened.ok) {
          fail(MIC_MESSAGE[listened.reason]);
          return;
        }
        mic = listened.value;
        if (!audioContext.ok) {
          void stopMic();
          fail(copy.errors.generic);
          return;
        }
        if (!rateSupported(listened.value.sampleRate) || !rateSupported(audioContext.value.sampleRate)) {
          void stopMic();
          fail(copy.micErrors.unsupportedRate);
          return;
        }
        listening = true;
        radio?.listening();
        render();
      };
      // ---- Power ----
      // Pressing the button is the visitor's consent to listen: the browser then asks for the
      // microphone itself, so the page shows no panel of its own.
      const onPower = (): void => {
        if (listening || feed !== undefined) {
          cancelRun();
          radio?.reset();
          completed = false;
          headerSeen = false;
          message = '';
          render();
          return;
        }
        if (busy) return; // still waiting for the microphone
        session.permissionConfirmed = true;
        radio?.reset();
        completed = false;
        headerSeen = false;
        void startListen();
      };
      // ---- Upload [R12.3 to R12.10] ----
      const startUpload = async (file: Blob): Promise<void> => {
        // A new reception: stop whatever runs, then clear Paper, history and messages before any sample [R12.9].
        cancelRun();
        const mine = ++epoch;
        busy = true;
        completed = false;
        headerSeen = false;
        message = '';
        radio?.reset();
        render();
        let decoded: Awaited<ReturnType<AudioPort['decodeFile']>>;
        try {
          decoded = await port.decodeFile(file);
        } catch {
          decoded = { ok: false, reason: copy.errors.generic };
        }
        if (disposed || mine !== epoch) return;
        if (!decoded.ok) {
          fail(copy.receive.fileUnreadable); // no Decoder events were created [R12.5]
          return;
        }
        const { samples, sampleRate } = decoded.value;
        const live = (): boolean => !disposed && mine === epoch;
        const opened = port.openFeed(
          sampleRate,
          batchHandler(mine),
          () => {
            if (live()) fail(copy.errors.generic);
          },
          () => {
            // The events of flush() are already shown; only now can "no ghost track" be said [R12.6, R12.7].
            if (!live()) return;
            feed = undefined;
            busy = false;
            if (!headerSeen) message = copy.notices.noGhostTrack;
            render();
          },
        );
        feed = opened;
        const run = createFeeder({
          samples,
          rate: sampleRate,
          clock: clockSec,
          ...(deps.paceX === undefined ? {} : { paceX: deps.paceX }),
          sink: {
            push: (chunk) => {
              if (live()) opened.push(chunk);
            },
            flush: () => {
              if (live()) opened.finish();
            },
          },
        });
        feeder = run;
        render();
        await run.run();
        if (!live()) return;
        feeder = undefined;
        render();
      };
      // ---- Mount ----
      host.replaceChildren(page);
      radio = mountRadio({
        doc,
        host: page,
        announce,
        callbacks: {
          onPower,
          onOpenFile: () => fileInput.click(),
          onSaveImage: (payload) => void saveLetterImage(doc, payload, deps.saveImage),
        },
        stop: () => stopMic(), // `complete` ends the listening [R3.9]
      });
      page.append(fileInput);
      render();
      teardown = (): void => {
        if (disposed) return;
        disposed = true;
        cancelRun();
        radio?.dispose();
        radio = undefined;
        teardown = undefined;
      };
    },
    unmount() {
      teardown?.();
    },
  };
}

export const route: RouteModule = createReceivePage({ getPort: getAudioPort, session: sharedPermission });
