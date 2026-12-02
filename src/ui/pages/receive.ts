// Receive route (R12): two ways in, "Listen" (microphone, R3) and "Upload an audio file".
// Also the target of the Side B QR code: a plain /receive route, no mode hint.
//
// All audio goes through the AudioPort. The Darkroom follows decoder events only; this page
// decides which controls are offered and which message is shown, never what the Darkroom shows.
import { getAudioPort } from '../appPort';
import type { AudioPort, ListenSession } from '../audioPort';
import { setPrefill } from '../composer/prefill';
import * as copy from '../copy';
import { mountDarkroom, type DarkroomHandle } from '../darkroom/controller';
import { createFeeder, type Feeder } from '../feeder';
import { MIC_MESSAGE, rateSupported, sharedPermission, type PermissionSession } from '../micMessages';
import type { RouteContext, RouteModule } from '../routes';
import type { DecoderEvent } from '../../modem/types';
import './receive.css';

export interface ReceiveDeps {
  readonly getPort: () => AudioPort;
  /** Feeder speed relative to real time; 1 unless a test says otherwise [R12.4]. */
  readonly paceX?: number;
  readonly session?: PermissionSession;
  /** Monotonic clock in seconds for pacing a silent file feed; no audio plays for uploads (D9). */
  readonly clockSec?: () => number;
}

type MicState = 'ok' | 'denied' | 'unavailable';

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
      let panelOpen = false;
      let micState: MicState = 'ok';
      let message = '';
      let completed = false;
      let headerSeen = false;
      let mic: ListenSession | undefined;
      let feed: { cancel(): void } | undefined;
      let feeder: Feeder | undefined;
      let darkroom: DarkroomHandle | undefined;

      // ---- DOM ----
      const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] => {
        const node = doc.createElement(tag);
        node.className = className;
        return node;
      };
      const button = (label: string, onClick: () => void): HTMLButtonElement => {
        const b = el('button', 'gt-button');
        b.type = 'button';
        b.textContent = label;
        b.addEventListener('click', onClick);
        return b;
      };

      const page = el('div', 'gt-receive');
      const intro = el('p', 'gt-receive-intro');
      intro.textContent = copy.receive.intro;
      const darkHost = el('div', 'gt-receive-darkroom');
      const card = el('section', 'gt-receive-card');

      const panel = el('div', 'gt-receive-panel');
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', copy.permission.heading);
      const panelTitle = el('h3', 'gt-receive-panel-title');
      panelTitle.textContent = copy.permission.heading;
      const panelText = el('p', 'gt-receive-panel-text');
      panelText.textContent = copy.permission.explanation;
      const panelButtons = el('div', 'gt-receive-buttons');
      const confirmBtn = button(copy.permission.confirm, () => onConfirm());
      const dismissBtn = button(copy.permission.dismiss, () => onDismiss());
      panelButtons.append(confirmBtn, dismissBtn);
      panel.append(panelTitle, panelText, panelButtons);

      const messageEl = el('p', 'gt-receive-message');
      messageEl.setAttribute('role', 'alert');

      const fileInput = el('input', 'gt-receive-file');
      fileInput.type = 'file';
      fileInput.accept = copy.receive.fileAccept;
      fileInput.hidden = true;
      fileInput.setAttribute('aria-label', copy.receive.fileInputLabel);
      fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        fileInput.value = ''; // the same file can be chosen again
        if (file) void startUpload(file);
      });

      const buttons = el('div', 'gt-receive-buttons');
      const listenBtn = button(copy.actions.listen, () => onListen());
      const uploadBtn = button(copy.actions.upload, () => fileInput.click());
      const tryAgainBtn = button(copy.actions.tryAgain, () => void startListen());
      const stopBtn = button(copy.actions.stop, () => void stopListening());
      const skipBtn = button(copy.actions.skip, () => feeder?.skip());
      buttons.append(listenBtn, uploadBtn, tryAgainBtn, stopBtn, skipBtn, fileInput);

      card.append(panel, messageEl, buttons);
      page.append(intro, darkHost, card);

      const render = (): void => {
        panel.hidden = !panelOpen;
        messageEl.hidden = message === '';
        messageEl.textContent = message;
        // Both ways in are shown together; they are disabled while a reception runs [R12.1].
        listenBtn.hidden = panelOpen;
        uploadBtn.hidden = panelOpen;
        listenBtn.disabled = busy;
        uploadBtn.disabled = busy && !listening;
        tryAgainBtn.hidden = panelOpen || micState !== 'denied';
        tryAgainBtn.disabled = busy;
        stopBtn.hidden = !listening;
        skipBtn.hidden = feeder === undefined || feeder.finished;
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
          darkroom?.push(events);
          for (const e of events) {
            if (e.type === 'header') headerSeen = true;
            if (e.type === 'complete') completed = true;
          }
          if (completed && listening) {
            // `complete` ends the listening; the Darkroom's stop hook stops the tracks [R3.9].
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

      const stopListening = async (): Promise<void> => {
        epoch += 1; // later batches belong to a run the visitor ended
        listening = false;
        busy = false;
        render();
        await stopMic();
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
          micState = listened.reason === 'denied' ? 'denied' : 'unavailable';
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
          micState = 'unavailable';
          fail(copy.micErrors.unsupportedRate);
          return;
        }
        micState = 'ok';
        listening = true;
        darkroom?.listening();
        render();
      };

      // ---- Permission panel [R3.1, R3.3] ----
      const onListen = (): void => {
        if (session.permissionConfirmed) {
          void startListen();
          return;
        }
        panelOpen = true;
        render();
        confirmBtn.focus();
      };
      const onConfirm = (): void => {
        session.permissionConfirmed = true;
        panelOpen = false;
        void startListen();
      };
      const onDismiss = (): void => {
        panelOpen = false;
        render();
        listenBtn.focus();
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
        darkroom?.reset();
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
      darkroom = mountDarkroom({
        doc,
        host: darkHost,
        announce,
        callbacks: {
          onStartOver: () => {
            cancelRun();
            completed = false;
            headerSeen = false;
            message = '';
            render();
          },
          onReply: (tape) => {
            setPrefill(tape);
            (context as RouteContext | undefined)?.navigate('/compose');
          },
          onSaveImage: () => undefined,
        },
        stop: () => stopMic(), // `complete` ends the listening [R3.9]
      });
      render();

      teardown = (): void => {
        if (disposed) return;
        disposed = true;
        cancelRun();
        darkroom?.dispose();
        darkroom = undefined;
        teardown = undefined;
      };
    },
    unmount() {
      teardown?.();
    },
  };
}

export const route: RouteModule = createReceivePage({ getPort: getAudioPort, session: sharedPermission });
