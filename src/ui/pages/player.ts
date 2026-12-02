// Tape-player route (R23, R24.1, R24.2, R24.7): opens a Tape link, shows a closed envelope with the
// title and sender only, encodes the ghost track locally, and offers two ways to open it: play it
// to another device ("Play the tape", no microphone) or listen on this device in the Darkroom
// ("Open it here", the home page's play-and-listen loop reused through `HomeDeps.loop`).
//
// The payload is held in memory only. Once it is decoded the fragment is removed from the address
// bar with history.replaceState (R23.10), so a reload finds no fragment and shows the "damaged or
// incomplete" state. That is expected: the link is the only copy of the tape the page ever sees.
// The letter and tracklist are never written to this page's DOM; the Darkroom shows them after
// `complete` [R23.9].
import { getAudioPort } from '../appPort';
import type { AudioPort, PlayHandle } from '../audioPort';
import { carrierProfile } from '../carriers';
import * as copy from '../copy';
import { decodeFragment } from '../fragment';
import { receiveUrl } from '../receiveUrl';
import type { RouteContext, RouteModule } from '../routes';
import { ENCODE_TIMEOUT_MS } from '../tokens';
import { createHomePage, type DemoAudio } from './home';
import { sharedPermission } from '../micMessages';
import type { Payload } from '../../modem/types';
import './player.css';

/** Both rates are playable; 48000 Hz is what the demo loop and the microphone path already use. */
export const PLAYER_SAMPLE_RATE_HZ = 48000;

const RECEIVE_PATH = '/receive';
const PLAYER_PATH = '/play';

export interface PlayerDeps {
  readonly getPort: () => AudioPort;
  /** Defaults to the page's own location; tests pass a fixed fragment. */
  readonly getFragment?: (win: Window) => string;
}

type Phase = 'encoding' | 'ready' | 'failed';

export function createPlayerPage(deps: PlayerDeps): RouteModule {
  let teardown: (() => void) | undefined;

  return {
    mount(host, context) {
      teardown?.();
      const doc = host.ownerDocument;
      const win = doc.defaultView as Window & typeof globalThis;
      const port = deps.getPort();

      const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] => {
        const node = doc.createElement(tag);
        node.className = className;
        return node;
      };
      const receiveLink = (): HTMLAnchorElement => {
        const a = el('a', 'gt-link');
        a.href = RECEIVE_PATH;
        a.textContent = copy.player.goToReceive;
        return a;
      };

      const page = el('div', 'gt-player');
      const decoded = decodeFragment((deps.getFragment ?? ((w: Window) => w.location.hash))(win));

      if (!decoded.ok) {
        // No tape content, no play controls, no audio [R23.2, R22.9].
        const message = el('p', 'gt-player-message');
        message.setAttribute('role', 'alert');
        message.textContent = copy.player.damagedLink;
        page.append(message, receiveLink());
        host.replaceChildren(page);
        teardown = (): void => {
          teardown = undefined;
        };
        return;
      }

      // ---- Valid link: keep the payload in memory, drop the fragment [R23.10] ----
      const payload: Payload = decoded.value;
      try {
        win.history.replaceState(null, '', PLAYER_PATH);
      } catch {
        // The page works without it; the fragment just stays in the address bar.
      }

      let disposed = false;
      let phase: Phase = 'encoding';
      let track: DemoAudio | undefined;
      let playing: PlayHandle | undefined;
      let refreshLoop: (() => void) | undefined;

      const envelope = el('section', 'gt-player-envelope');
      const note = el('p', 'gt-player-note');
      note.textContent = copy.player.closedEnvelope;
      envelope.append(note);
      if (payload.kind === 'tape') {
        const title = el('h2', 'gt-player-title');
        title.textContent = payload.title;
        const from = el('p', 'gt-player-from');
        from.textContent = `${copy.compose.from}: ${payload.from}`;
        envelope.append(title, from);
      }

      const messageEl = el('p', 'gt-player-message');
      messageEl.setAttribute('role', 'alert');
      messageEl.hidden = true;
      const receiveSlot = el('p', 'gt-player-receive');
      receiveSlot.hidden = true;
      receiveSlot.append(receiveLink());

      const playBtn = el('button', 'gt-button');
      playBtn.classList.add('gt-player-play');
      playBtn.type = 'button';
      playBtn.textContent = copy.player.play;

      const showMessage = (text: string): void => {
        messageEl.textContent = text;
        messageEl.hidden = false;
      };
      const render = (): void => {
        playBtn.disabled = phase !== 'ready' || playing !== undefined;
        refreshLoop?.();
      };

      const onPlay = async (): Promise<void> => {
        if (track === undefined || playing !== undefined) return;
        const audio = track;
        // Started inside the click, before any await, because iOS needs the gesture.
        const contextPending = port.ensureContext();
        playBtn.disabled = true;
        messageEl.hidden = true;
        try {
          const context = await contextPending;
          if (disposed) return;
          if (!context.ok) {
            showMessage(copy.errors.generic);
            render();
            return;
          }
          const handle = port.play(audio.samples, audio.sampleRate);
          playing = handle;
          render();
          await handle.ended;
        } catch {
          if (!disposed) showMessage(copy.errors.generic);
        }
        if (disposed) return;
        playing = undefined;
        render();
      };
      playBtn.addEventListener('click', () => void onPlay());

      // "Open it here" is the home page's loop: same permission panel, same Darkroom, same stop rules.
      const loopHost = el('div', 'gt-player-loop');
      const loop = createHomePage({
        getPort: () => port,
        demoUrl: '',
        session: sharedPermission,
        loop: {
          label: copy.player.openHere,
          loadAudio: () => Promise.resolve(track),
          ready: () => phase === 'ready' && playing === undefined,
          onMounted: (api) => {
            refreshLoop = api.refresh;
          },
        },
      });

      const qrBlock = el('section', 'gt-player-qr');
      const qrText = el('p', 'gt-player-qr-text');
      qrText.textContent = copy.player.openElsewhere;
      const qrHost = el('div', 'gt-player-qr-host');
      qrBlock.append(qrText, qrHost);

      page.append(envelope, messageEl, receiveSlot, playBtn, loopHost, qrBlock);
      host.replaceChildren(page);
      void loop.mount(loopHost, context as RouteContext | undefined);
      render();

      // The QR encodes the Receive URL only, never payload bytes [R24.2]. The module loads on demand.
      void import('../qrView').then(({ mountQr }) => {
        if (disposed) return;
        mountQr(qrHost, receiveUrl(win.location.origin), Math.floor(win.innerWidth / 2), win.devicePixelRatio || 1);
      });

      // ---- Encode locally; both controls stay disabled until it succeeds [R23.3 to R23.5] ----
      const fail = (): void => {
        phase = 'failed';
        showMessage(copy.player.couldNotPrepare);
        receiveSlot.hidden = false;
        render();
      };
      port.encode(payload, carrierProfile('link'), PLAYER_SAMPLE_RATE_HZ, ENCODE_TIMEOUT_MS).then(
        (result) => {
          if (disposed) return;
          if (!result.ok) {
            fail();
            return;
          }
          track = { samples: result.value.samples, sampleRate: PLAYER_SAMPLE_RATE_HZ };
          phase = 'ready';
          render();
        },
        () => {
          if (!disposed) fail();
        },
      );

      teardown = (): void => {
        if (disposed) return;
        disposed = true;
        playing?.stop(); // leaving the page silences it within 500 ms [R30.7]
        playing = undefined;
        loop.unmount();
        teardown = undefined;
      };
    },
    unmount() {
      teardown?.();
    },
  };
}

export const route: RouteModule = createPlayerPage({ getPort: getAudioPort });
