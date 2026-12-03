// Tape-player route (`/play#…`, R23): opens a Tape link and shows the finished cassette from the
// Composer (red A with "to {name}", or black B with the URGENT stamp) with one play button. The track
// is encoded locally and plays out loud; the other device listens on /receive.
//
// The payload is held in memory only. Once it is decoded the fragment is removed from the address
// bar with history.replaceState (R23.10), so a reload finds no fragment and shows the "damaged or
// incomplete" state. That is expected: the link is the only copy of the tape the page ever sees.
// The letter is never written to this page's DOM [R23.9]; only the label of the cassette is.
import { getAudioPort } from '../appPort';
import type { AudioPort, PlayHandle } from '../audioPort';
import { carrierProfile } from '../carriers';
import { labelName } from '../composer/makeView';
import * as copy from '../copy';
import { decodeFragment } from '../fragment';
import { cassetteBig, ICONS } from '../look/art';
import type { RouteModule } from '../routes';
import { ENCODE_TIMEOUT_MS } from '../tokens';
import type { Payload } from '../../modem/types';

/** Both rates are playable; 48000 Hz is what the microphone path already uses. */
export const PLAYER_SAMPLE_RATE_HZ = 48000;
const RECEIVE_PATH = '/receive';
const PLAYER_PATH = '/play';

export interface PlayerDeps {
  readonly getPort: () => AudioPort;
  /** Defaults to the page's own location; tests pass a fixed fragment. */
  readonly getFragment?: (win: Window) => string;
}

type Phase = 'encoding' | 'ready' | 'failed';

/** The label on the cassette: "to {name}" for a letter, the stamp word for an urgent message. */
export function cassetteFor(payload: Payload): { readonly side: 'A' | 'B'; readonly label: string } {
  if (payload.kind === 'ghost') return { side: 'B', label: copy.make.stamp };
  const name = labelName(payload.to);
  return { side: 'A', label: name === '' ? copy.make.labelFallback : copy.make.labelA(name) };
}

export function createPlayerPage(deps: PlayerDeps): RouteModule {
  let teardown: (() => void) | undefined;
  return {
    mount(host) {
      teardown?.();
      const doc = host.ownerDocument;
      const win = doc.defaultView as Window & typeof globalThis;
      const port = deps.getPort();
      const el = <K extends keyof HTMLElementTagNameMap>(tag: K, ...classes: string[]): HTMLElementTagNameMap[K] => {
        const node = doc.createElement(tag);
        node.classList.add(...classes);
        return node;
      };
      const receiveLink = (): HTMLAnchorElement => {
        const a = el('a', 'pill');
        a.href = RECEIVE_PATH;
        a.textContent = copy.player.goToReceive;
        return a;
      };
      const page = el('div', 'gt-player', 'mk');
      const decoded = decodeFragment((deps.getFragment ?? ((w: Window) => w.location.hash))(win));
      if (!decoded.ok) {
        // No tape content, no play controls, no audio [R23.2, R22.9].
        const message = el('p', 'gt-player-message', 'gt-msg');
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
      let samples: Float32Array | undefined;
      let playing: PlayHandle | undefined;
      const result = el('div', 'result');
      const cassette = cassetteFor(payload);
      const cassetteHost = el('div', 'cassette-host');
      cassetteHost.innerHTML = cassetteBig({ side: cassette.side, label: cassette.label, ariaLabel: copy.make.cassetteLabel });
      const playBtn = el('button', 'ico', 'player-play');
      playBtn.type = 'button';
      playBtn.setAttribute('aria-label', copy.player.play);
      playBtn.innerHTML = ICONS.play;
      const messageEl = el('p', 'gt-player-message', 'gt-msg');
      messageEl.setAttribute('role', 'alert');
      messageEl.hidden = true;
      const receiveSlot = el('p', 'gt-player-receive');
      receiveSlot.hidden = true;
      receiveSlot.append(receiveLink());
      result.append(cassetteHost, playBtn, messageEl, receiveSlot);
      page.append(result);
      page.classList.add('done'); // the cassette is already made: show it, not the paper
      host.replaceChildren(page);
      const showMessage = (text: string): void => {
        messageEl.textContent = text;
        messageEl.hidden = false;
      };
      const render = (): void => {
        playBtn.disabled = phase !== 'ready' || playing !== undefined;
        page.classList.toggle('spinning', playing !== undefined);
      };
      const onPlay = async (): Promise<void> => {
        if (samples === undefined || playing !== undefined) return;
        const audio = samples;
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
          const handle = port.play(audio, PLAYER_SAMPLE_RATE_HZ);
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
      // ---- Encode locally; the button stays disabled until it succeeds [R23.3 to R23.5] ----
      const fail = (): void => {
        phase = 'failed';
        showMessage(copy.player.couldNotPrepare);
        receiveSlot.hidden = false;
        render();
      };
      render();
      port.encode(payload, carrierProfile('link'), PLAYER_SAMPLE_RATE_HZ, ENCODE_TIMEOUT_MS).then(
        (encoded) => {
          if (disposed) return;
          if (!encoded.ok) {
            fail();
            return;
          }
          samples = encoded.value.samples;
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
        teardown = undefined;
      };
    },
    unmount() {
      teardown?.();
    },
  };
}

export const route: RouteModule = createPlayerPage({ getPort: getAudioPort });
