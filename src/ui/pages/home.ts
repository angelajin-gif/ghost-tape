// Home route: the demo-first landing page (R1), the microphone permission flow (R3) and the
// "stop on leave" rule (R30.7). It shows the Darkroom at once and offers the demo tape, which
// plays through the speaker while the same device listens to itself, or decodes from the file.
//
// All audio goes through the AudioPort. The Darkroom follows decoder events only (R4.10); this
// page decides which controls are offered, never what the Darkroom shows.
import demoUrl from '../assets/ghost-tape-demo.wav?url';
import { getAudioPort } from '../appPort';
import type { AudioPort, ListenSession, PlayHandle } from '../audioPort';
import { setPrefill } from '../composer/prefill';
import { MIC_MESSAGE, rateSupported, sharedPermission, type PermissionSession } from '../micMessages';
import * as copy from '../copy';
import { mountDarkroom, type DarkroomHandle } from '../darkroom/controller';
import { createFeeder, type Feeder } from '../feeder';
import type { RouteContext, RouteModule } from '../routes';
import type { DecoderEvent } from '../../modem/types';
import './home.css';

export type HomeSession = PermissionSession;

export interface HomeDeps {
  readonly getPort: () => AudioPort;
  readonly demoUrl: string;
  /** Feeder speed relative to real time; 1 unless a test says otherwise [R12.4]. */
  readonly paceX?: number;
  readonly session?: HomeSession;
  /** Reuse of this page's play-and-listen loop for another track (the Tape-player's "Open it here", R23.8). */
  readonly loop?: HomeLoop;
}

export interface DemoAudio {
  readonly samples: Float32Array;
  readonly sampleRate: number;
}

/**
 * Turns the home page into the bare loop: one button, the permission panel, the Darkroom and the
 * messages. No intro, card title, file link or call to action; the button's label, the audio it
 * plays and when it may be used come from the caller.
 */
export interface HomeLoop {
  readonly label: string;
  readonly loadAudio: () => Promise<DemoAudio | undefined>;
  /** The button stays disabled while this is false; call `refresh` after it changes. */
  readonly ready: () => boolean;
  readonly onMounted?: (api: { refresh(): void }) => void;
}

type MicState = 'ok' | 'denied' | 'unavailable';

export function createHomePage(deps: HomeDeps): RouteModule {
  const session: HomeSession = deps.session ?? { permissionConfirmed: false };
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
      let busy = false; // a run is active: playing, decoding a file, or asking for the microphone
      let panelOpen = false;
      let micState: MicState = 'ok';
      let message = '';
      let completed = false;
      let hasEnded = false; // a microphone run finished playing without `complete`
      let signalSeen = false;
      let noSignalHint = false;
      let mic: ListenSession | undefined;
      let playHandle: PlayHandle | undefined;
      let feed: { cancel(): void } | undefined;
      let feeder: Feeder | undefined;
      let demoAudio: DemoAudio | undefined;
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

      const page = el('div', 'gt-home');
      const intro = el('p', 'gt-home-intro');
      intro.textContent = copy.home.intro;
      const darkHost = el('div', 'gt-home-darkroom');

      const card = el('section', 'gt-home-card');
      const cardTitle = el('h2', 'gt-home-card-title');
      cardTitle.textContent = copy.demoTape.title;

      const panel = el('div', 'gt-home-panel');
      panel.setAttribute('role', 'group');
      const panelTitle = el('h3', 'gt-home-panel-title');
      panelTitle.textContent = copy.permission.heading;
      panel.setAttribute('aria-label', copy.permission.heading);
      const panelText = el('p', 'gt-home-panel-text');
      panelText.textContent = copy.permission.explanation;
      const panelButtons = el('div', 'gt-home-buttons');
      const confirmBtn = button(copy.permission.confirm, () => onConfirm());
      const dismissBtn = button(copy.permission.dismiss, () => onDismiss());
      panelButtons.append(confirmBtn, dismissBtn);
      panel.append(panelTitle, panelText, panelButtons);

      const messageEl = el('p', 'gt-home-message');
      messageEl.setAttribute('role', 'alert');
      const hintEl = el('p', 'gt-home-hint');
      hintEl.textContent = copy.notices.noSignal;

      const buttons = el('div', 'gt-home-buttons');
      const loop = deps.loop;
      const demoBtn = button(loop?.label ?? copy.home.demoPrompt, () => onDemo());
      const tryAgainBtn = button(copy.actions.tryAgain, () => void startListen());
      const playAgainBtn = button(copy.actions.playAgain, () => void playAgain());
      const fileBtn = button(copy.actions.decodeDemoFile, () => void startFile());
      const skipBtn = button(copy.actions.skip, () => feeder?.skip());
      buttons.append(demoBtn, tryAgainBtn, playAgainBtn, fileBtn, skipBtn);

      const cta = el('p', 'gt-home-cta');
      const ctaText = doc.createTextNode(`${copy.home.callToAction} `);
      const ctaLink = el('a', 'gt-link');
      ctaLink.href = '/compose';
      ctaLink.textContent = copy.home.callToActionLink;
      cta.append(ctaText, ctaLink);

      if (loop) {
        card.append(panel, messageEl, hintEl, buttons);
        page.append(darkHost, card);
      } else {
        card.append(cardTitle, panel, messageEl, hintEl, buttons, cta);
        page.append(intro, darkHost, card);
      }

      // ---- Rendering of the controls ----
      const render = (): void => {
        const micRunKept = hasEnded && mic !== undefined;
        panel.hidden = !panelOpen;
        messageEl.hidden = message === '';
        messageEl.textContent = message;
        hintEl.hidden = !(noSignalHint && !completed);
        // No replay control of any kind once the letter is developed [R1.11].
        demoBtn.hidden = completed || panelOpen || micState !== 'ok' || micRunKept;
        playAgainBtn.hidden = completed || panelOpen || !micRunKept;
        // Offered from first load as a secondary link; promoted when the microphone is out [R1.1, R1.5, R1.8].
        fileBtn.hidden = completed || panelOpen;
        fileBtn.classList.toggle('gt-home-secondary', micState === 'ok');
        tryAgainBtn.hidden = completed || panelOpen || micState !== 'denied';
        skipBtn.hidden = completed || feeder === undefined || feeder.finished;
        cta.hidden = !completed;
        // Only one demo run may feed the Decoder at a time [R1.10].
        for (const b of [demoBtn, playAgainBtn, fileBtn, tryAgainBtn]) b.disabled = busy;
        if (loop) {
          fileBtn.hidden = true;
          const notReady = !loop.ready();
          for (const b of [demoBtn, playAgainBtn, tryAgainBtn]) b.disabled = busy || notReady;
        }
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
        playHandle?.stop();
        feeder = undefined;
        feed = undefined;
        playHandle = undefined;
        void stopMic();
        busy = false;
      };

      /** Batches from the decoder, ignored once their run is over. */
      const batchHandler =
        (mine: number) =>
        (events: DecoderEvent[]): void => {
          if (disposed || mine !== epoch) return;
          darkroom?.push(events);
          for (const e of events) {
            if (e.type === 'signal-detected') signalSeen = true;
            if (e.type === 'complete') completed = true;
          }
          if (completed) render();
        };

      const fail = (text: string): void => {
        busy = false;
        message = text;
        render();
      };

      /** The bundled demo file, fetched through the port and decoded at 48000 Hz [R1.9]. */
      const loadDemo = async (): Promise<DemoAudio | undefined> => {
        if (demoAudio) return demoAudio;
        if (loop) return loop.loadAudio();
        const asset = await port.fetchAsset(deps.demoUrl);
        if (!asset.ok) return undefined;
        const decoded = await port.decodeFile(new Blob([asset.value]));
        if (!decoded.ok) return undefined;
        demoAudio = { samples: decoded.value.samples, sampleRate: decoded.value.sampleRate };
        return demoAudio;
      };

      /** Plays the demo through the speaker into the live microphone session [R1.2]. */
      const playDemo = async (mine: number): Promise<void> => {
        let audio: DemoAudio | undefined;
        try {
          audio = await loadDemo();
        } catch {
          audio = undefined;
        }
        if (disposed || mine !== epoch) return;
        if (!audio) {
          // Paper and Decoder state stay as they are; the microphone is not needed for nothing [R1.9, R3.9].
          if (!hasEnded) void stopMic();
          fail(copy.notices.demoFileUnreadable);
          return;
        }
        try {
          signalSeen = false;
          playHandle = port.play(audio.samples, audio.sampleRate);
          await playHandle.ended;
        } catch {
          if (!disposed && mine === epoch) fail(copy.errors.generic);
          return;
        }
        if (disposed || mine !== epoch) return;
        playHandle = undefined;
        busy = false;
        hasEnded = true;
        noSignalHint = !signalSeen && !completed;
        render();
      };

      const startListen = async (): Promise<void> => {
        const mine = ++epoch;
        busy = true;
        message = '';
        noSignalHint = false;
        hasEnded = false;
        render();
        // Both calls start inside the click handler, before any await, because iOS needs the gesture [R3.2].
        const contextPending = port.ensureContext();
        const listenPending = port.listen(batchHandler(mine));
        let context: Awaited<typeof contextPending>;
        let listened: Awaited<typeof listenPending>;
        try {
          [context, listened] = await Promise.all([contextPending, listenPending]);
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
        if (!context.ok) {
          void stopMic();
          fail(copy.errors.generic);
          return;
        }
        if (!rateSupported(listened.value.sampleRate) || !rateSupported(context.value.sampleRate)) {
          void stopMic();
          micState = 'unavailable';
          fail(copy.micErrors.unsupportedRate);
          return;
        }
        micState = 'ok';
        darkroom?.listening();
        await playDemo(mine);
      };

      /** "Play it again": the same Decoder, no reset [R1.6]. */
      const playAgain = async (): Promise<void> => {
        busy = true;
        message = '';
        noSignalHint = false;
        hasEnded = false;
        render();
        const mine = epoch;
        const context = await port.ensureContext();
        if (disposed || mine !== epoch) return;
        if (!context.ok) {
          hasEnded = true;
          fail(copy.errors.generic);
          return;
        }
        await playDemo(mine);
      };

      /** "Decode the demo file instead": the feeder at 1x with Skip, plus the speaker [R1.7]. */
      const startFile = async (): Promise<void> => {
        const mine = ++epoch;
        busy = true;
        message = '';
        noSignalHint = false;
        render();
        const contextPending = port.ensureContext();
        let audio: DemoAudio | undefined;
        try {
          audio = await loadDemo();
        } catch {
          audio = undefined;
        }
        const context = await contextPending;
        if (disposed || mine !== epoch) return;
        if (!audio) {
          fail(copy.notices.demoFileUnreadable); // Paper and any microphone session are left alone [R1.9]
          return;
        }
        if (!context.ok) {
          fail(copy.errors.generic);
          return;
        }
        // A new reception: the picture starts empty before the first sample is fed [R12.9].
        void stopMic();
        hasEnded = false;
        completed = false;
        darkroom?.reset();
        const session = port.openFeed(audio.sampleRate, batchHandler(mine), () => {
          if (!disposed && mine === epoch) fail(copy.errors.generic);
        });
        feed = session;
        let handle: PlayHandle;
        try {
          handle = port.play(audio.samples, audio.sampleRate);
        } catch {
          session.cancel();
          fail(copy.errors.generic);
          return;
        }
        playHandle = handle;
        const live = (): boolean => !disposed && mine === epoch;
        const run = createFeeder({
          samples: audio.samples,
          rate: audio.sampleRate,
          clock: () => port.nowSec,
          startSec: handle.startedAtSec,
          ...(deps.paceX === undefined ? {} : { paceX: deps.paceX }),
          sink: {
            push: (chunk) => {
              if (live()) session.push(chunk);
            },
            flush: () => {
              if (live()) session.finish();
            },
          },
          // Skip also silences the speaker: the sound would no longer match the screen (D9).
          onSkip: () => handle.stop(),
        });
        feeder = run;
        render();
        await run.run();
        if (!live()) return;
        feeder = undefined;
        feed = undefined;
        playHandle = undefined;
        busy = false;
        hasEnded = true;
        render();
      };

      // ---- Permission panel [R3.1, R3.3] ----
      const onDemo = (): void => {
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
        // Back to where the visitor was; the explanation shows again next time [R3.3].
        panelOpen = false;
        render();
        demoBtn.focus();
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
            hasEnded = false;
            signalSeen = false;
            noSignalHint = false;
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
      loop?.onMounted?.({ refresh: render });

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

export const route: RouteModule = createHomePage({ getPort: getAudioPort, demoUrl, session: sharedPermission });
