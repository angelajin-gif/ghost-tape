// "Send a link" (R22.1, R22.5 to R22.8): the Tape link for the draft that was recorded, a Copy link
// button that confirms through the polite region, the link as selectable text (also the fallback
// when the clipboard refuses), Share only where the browser has it, and the too-long message that
// points to Download audio. Nothing here touches the network: clipboard and share are local.
import { buildTapeLink } from '../fragment';
import * as copy from '../copy';
import { draftToPayload, type Draft } from './draft';

/** What the browser offers; tests pass fakes. A missing `share` means "no Web Share API". */
export interface SendLinkEnv {
  /** Page origin, for example `https://example.org`; the link is origin + `/play#...`. */
  readonly origin: string;
  readonly writeText?: (text: string) => Promise<void>;
  readonly share?: (data: { readonly url: string }) => Promise<void>;
}

export interface SendLinkOptions {
  readonly doc: Document;
  readonly slot: HTMLElement;
  readonly env: SendLinkEnv;
  /** Polite announcement of a plain text message. */
  readonly announce: (text: string) => void;
}

export interface SendLink {
  /** The draft the shown track was made from; `undefined` clears the options (track gone or edited). */
  show(draft: Draft | undefined): void;
  dispose(): void;
}

/** The browser's own clipboard and share, read once; absent members stay absent. */
export function browserSendLinkEnv(doc: Document): SendLinkEnv {
  const win = doc.defaultView;
  const nav = win?.navigator;
  const clipboard = nav?.clipboard;
  return {
    origin: win?.location.origin ?? '',
    ...(clipboard && typeof clipboard.writeText === 'function' ? { writeText: (text: string) => clipboard.writeText(text) } : {}),
    ...(nav && typeof nav.share === 'function' ? { share: (data: { readonly url: string }) => nav.share(data) } : {}),
  };
}

export function createSendLink(options: SendLinkOptions): SendLink {
  const { doc, slot, env } = options;
  let disposed = false;

  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, ...classes: string[]): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.classList.add(...classes);
    return node;
  };
  const button = (label: string, onClick: () => void, ...classes: string[]): HTMLButtonElement => {
    const b = make('button', 'gt-button', ...classes);
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };

  const render = (draft: Draft): void => {
    // The payload is exactly the recorded draft, serialized as the modem would send it.
    const link = buildTapeLink(env.origin, draftToPayload(draft));
    if (!link.ok) {
      // Too long, or not serializable: no link is made; the audio and Download audio stay (R22.5).
      const note = make('p', 'gt-msg', 'gt-msg-notice', 'gt-link-too-long');
      note.textContent = copy.send.linkTooLong;
      slot.replaceChildren(note);
      return;
    }
    const url = link.value;

    const text = make('p', 'gt-link-text');
    text.textContent = url;
    text.hidden = true;
    const failure = make('p', 'gt-msg', 'gt-msg-error', 'gt-link-failure');
    failure.hidden = true;
    const confirmation = make('p', 'gt-msg', 'gt-msg-notice', 'gt-link-confirmation');
    confirmation.hidden = true;

    const label = make('p', 'gt-link-label');
    label.textContent = copy.send.linkLabel;
    label.hidden = true;

    const copyBtn = button(
      copy.send.copyLink,
      () => {
        void (async (): Promise<void> => {
          let copied = false;
          try {
            if (env.writeText) {
              await env.writeText(url);
              copied = true;
            }
          } catch {
            copied = false;
          }
          if (disposed) return;
          // Failure keeps the full link visible and selectable (R22.7).
          text.hidden = false;
          label.hidden = false;
          failure.hidden = copied;
          confirmation.hidden = !copied;
          const message = copied ? copy.send.linkCopied : copy.send.clipboardFailed;
          (copied ? confirmation : failure).textContent = message;
          options.announce(message);
        })();
      },
      'gt-link-copy',
    );
    copyBtn.hidden = true;

    const shareBtn = env.share
      ? button(
          copy.send.share,
          () => {
            // A cancelled share rejects too; nothing to report either way.
            void Promise.resolve(env.share?.({ url })).catch(() => undefined);
          },
          'gt-link-share',
        )
      : undefined;
    if (shareBtn) shareBtn.hidden = true;

    const openBtn = button(
      copy.send.sendLink,
      () => {
        text.hidden = false;
        label.hidden = false;
        copyBtn.hidden = false;
        if (shareBtn) shareBtn.hidden = false;
        openBtn.setAttribute('aria-expanded', 'true');
      },
      'gt-link-open',
    );
    openBtn.setAttribute('aria-expanded', 'false');

    const nodes: HTMLElement[] = [openBtn, label, text, copyBtn];
    if (shareBtn) nodes.push(shareBtn);
    nodes.push(confirmation, failure);
    slot.replaceChildren(...nodes);
  };

  return {
    show(draft) {
      if (disposed) return;
      if (draft === undefined) slot.replaceChildren();
      else render(draft);
    },
    dispose() {
      disposed = true;
    },
  };
}
