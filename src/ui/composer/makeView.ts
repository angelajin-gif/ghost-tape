// The redesigned Composer (docs/design/ui-redesign.md, P0-3): two tabs, a ruled letter (side A) or a
// telegram slip (side B), a Complete button that folds the paper into a cassette, and under the
// cassette two round icons (send, save) plus ON AIR on side B. All logic is the existing logic:
// `validateDraft` and `validateGhost` check, `createRecorder` makes and plays the track, the
// downloader and `buildTapeLink` save and send, and `createAirLoop` loops side B on the audio clock.
// Prototype: docs/design/prototype.html.
import { encodeWav } from '../../audio/wav';
import { LIMITS } from '../../modem/tape';
import type { AudioPort } from '../audioPort';
import { carrierProfile } from '../carriers';
import * as copy from '../copy';
import { buildTapeLink } from '../fragment';
import { cassetteBig, ICONS } from '../look/art';
import { ENCODE_TIMEOUT_MS } from '../tokens';
import { createAirLoop, type AirLoop } from './airLoop';
import { convertChars } from './convert';
import { draftToPayload, type Draft } from './draft';
import { wavFileName } from './fileName';
import { saveBlobInDocument } from './saveBlob';
import { createDownloader, createRecorder, trackRate, type RecordedTrack, type Recorder, type RecorderState } from './recorder';
import type { SendLinkEnv } from './sendOptions';
import { validateDraft } from './validate';
import { validateGhost } from './validateGhost';

export type Side = 'A' | 'B';
/** Height of one rule on the letter paper, in px. look/make.css draws the rules with the same number. */
export const RULE_PX = 34;
/** The letter box is at least this many rules tall. */
export const MIN_RULES = 5;
/** Time the paper takes to fold into the cassette before the cassette pops in. */
export const FOLD_MS = 900;
/** How long a send or save icon shows that it worked. */
export const OK_MS = 1200;

export type MakePort = Pick<AudioPort, 'ensureContext' | 'encode' | 'play' | 'schedule' | 'nowSec' | 'keepAwake'>;

/** What the page keeps between visits: the sender's work, in memory only. */
export interface MakeMemory {
  readonly draft: Draft;
  readonly message: string;
}

export interface MakeOptions {
  readonly doc: Document;
  readonly host: HTMLElement;
  readonly port: MakePort;
  readonly announce: (key: string, text: string) => void;
  readonly initial: MakeMemory;
  readonly side: Side;
  /** Origin, clipboard and share for the send icon. */
  readonly sendLinkEnv: SendLinkEnv;
  /** Replaces the browser save (tests). */
  readonly save?: (blob: Blob, fileName: string) => void;
  readonly reducedMotion?: () => boolean;
  readonly onChange?: (memory: MakeMemory) => void;
}

export interface MakeHandle {
  getMemory(): MakeMemory;
  getSide(): Side;
  dispose(): void;
}

/** Lines the letter box shows for a content height: whole rules, never fewer than MIN_RULES, never more than `maxRules`. */
export function rulesFor(contentHeightPx: number, maxRules: number): number {
  const wanted = Math.max(MIN_RULES, Math.ceil(contentHeightPx / RULE_PX));
  return Math.max(MIN_RULES, Math.min(wanted, maxRules));
}

/** Name for the cassette label: the "to" line without "Dear" and closing punctuation, cut to 16 characters. */
export function labelName(to: string): string {
  return to
    .trim()
    .replace(/^dear\s*/i, '')
    .replace(/[,.…\s]+$/, '')
    .slice(0, 16);
}

interface GhostTrack {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  readonly message: string;
}

export function mountMake(o: MakeOptions): MakeHandle {
  const { doc, port } = o;
  const win = doc.defaultView as Window & typeof globalThis;
  const reduced = o.reducedMotion ?? ((): boolean => false);
  let side: Side = o.side;
  let draft = o.initial.draft;
  let message = o.initial.message;
  let converted: Record<string, number> = {};
  let touched = false;
  let disposed = false;
  let seq = 0;
  let foldTimer: ReturnType<typeof setTimeout> | undefined;
  let okTimer: ReturnType<typeof setTimeout> | undefined;
  let aTrack: RecordedTrack | undefined;
  let bTrack: GhostTrack | undefined;
  /** Bumped by every Complete and every edit; a late result from an older run is dropped. */
  let run = 0;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, ...classes: string[]): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (classes.length > 0) node.classList.add(...classes);
    return node;
  };
  const say = (group: string, text: string): void => {
    seq += 1;
    o.announce(['make', group, String(seq)].join(':'), text);
  };
  const input = (cls: string, label: string, placeholder: string, value: string): HTMLInputElement => {
    const i = el('input', cls);
    i.type = 'text';
    i.autocomplete = 'off';
    i.setAttribute('aria-label', label);
    i.placeholder = placeholder;
    i.value = value;
    return i;
  };

  // ---- Tabs ----
  const tabs = el('div', 'tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', copy.make.tabsLabel);
  const tabA = el('button');
  tabA.type = 'button';
  tabA.textContent = copy.make.tabA;
  const tabB = el('button');
  tabB.type = 'button';
  tabB.textContent = copy.make.tabB;
  tabs.append(tabA, tabB);

  // ---- Side A: the ruled letter ----
  const sheetA = el('div', 'sheet');
  const toInput = input('to', copy.make.toLabel, copy.make.toPlaceholder, draft.to);
  const body = el('textarea', 'body');
  body.setAttribute('aria-label', copy.make.letterLabel);
  body.placeholder = copy.make.letterPlaceholder;
  body.value = draft.letter;
  const signInput = input('sign', copy.make.signLabel, copy.make.signPlaceholder, draft.from);
  const songs = el('div', 'songs');
  songs.hidden = true;
  const titleInput = input('song-title', copy.compose.title, copy.make.titlePlaceholder, draft.title);
  const trackRows = el('div', 'track-rows');
  const addSong = el('button', 'add-song');
  addSong.type = 'button';
  addSong.textContent = copy.make.addSong;
  addSong.setAttribute('aria-label', copy.compose.addTrack);
  const dateInput = input('song-date', copy.compose.date, copy.make.datePlaceholder, draft.date);
  songs.append(titleInput, trackRows, addSong, dateInput);
  sheetA.append(toInput, body, signInput, songs);
  const songsLink = el('button', 'songs-link');
  songsLink.type = 'button';
  songsLink.setAttribute('aria-expanded', 'false');
  songsLink.textContent = copy.make.songs;

  // ---- Side B: the telegram slip ----
  const sheetB = el('div', 'telegram');
  const stamp = el('div', 'stamp');
  stamp.textContent = copy.make.stamp;
  stamp.setAttribute('aria-hidden', 'true');
  const msg = el('textarea', 'msg');
  msg.setAttribute('aria-label', copy.make.urgentLabel);
  msg.placeholder = copy.make.urgentPlaceholder(10);
  msg.maxLength = LIMITS.ghostMessageMax;
  msg.value = message;
  sheetB.append(stamp, msg);

  // ---- Messages, Complete, result ----
  const errors = el('div', 'errors');
  errors.setAttribute('role', 'alert');
  const complete = el('button', 'pill', 'complete');
  complete.type = 'button';
  complete.textContent = copy.make.complete;
  const result = el('div', 'result');
  const cassetteHost = el('div', 'cassette-host');
  const rings = el('div', 'rings');
  rings.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 3; i++) {
    const ring = el('i');
    ring.style.setProperty('animation-delay', `${-0.8 * i}s`);
    rings.append(ring);
  }
  const acts = el('div', 'acts');
  const iconButton = (label: string, svg: string): HTMLButtonElement => {
    const b = el('button', 'ico');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.innerHTML = svg;
    return b;
  };
  const sendBtn = iconButton(copy.make.send, ICONS.send);
  const saveBtn = iconButton(copy.make.save, ICONS.save);
  acts.append(sendBtn, saveBtn);
  const onAirBtn = el('button', 'onair');
  onAirBtn.type = 'button';
  onAirBtn.textContent = copy.make.onAir;
  onAirBtn.setAttribute('aria-pressed', 'false');
  result.append(cassetteHost, rings, acts, onAirBtn);

  const mk = el('div', 'mk');
  mk.append(tabs, sheetA, songsLink, sheetB, errors, complete, result);
  o.host.replaceChildren(mk);

  // ---- Helpers ----
  const maxRules = (): number => Math.max(MIN_RULES, Math.floor((win.innerHeight * 0.46) / RULE_PX));
  const grow = (): void => {
    body.style.height = 'auto';
    const rules = rulesFor(body.scrollHeight, maxRules());
    body.style.height = `${rules * RULE_PX}px`;
  };
  const changed = (): void => {
    run += 1; // an edit makes any track in the works out of date
    aTrack = undefined;
    bTrack = undefined;
    o.onChange?.({ draft, message });
  };
  const paintTracks = (): void => {
    trackRows.replaceChildren(
      ...draft.tracks.map((text, i) => {
        const row = el('div', 'track-row');
        const field = input('song', copy.compose.track(i + 1), copy.make.songPlaceholder(i + 1), text);
        field.addEventListener('input', () => {
          const r = convertChars(field.value, { allowNewline: false });
          if (r.text !== field.value) field.value = r.text;
          converted = { ...converted, [`tracks[${i}]`]: r.converted };
          draft = { ...draft, tracks: draft.tracks.map((t, k) => (k === i ? r.text : t)) };
          edited();
        });
        const remove = el('button', 'remove-song');
        remove.type = 'button';
        remove.textContent = copy.make.removeSong;
        remove.setAttribute('aria-label', copy.compose.removeTrack(i + 1));
        remove.addEventListener('click', () => {
          draft = { ...draft, tracks: draft.tracks.filter((_, k) => k !== i) };
          converted = {};
          paintTracks();
          edited();
        });
        row.append(field, remove);
        return row;
      }),
    );
    addSong.disabled = draft.tracks.length >= LIMITS.trackCount;
  };
  let shownErrors = '';
  const paintErrors = (): void => {
    let texts: string[] = [];
    if (touched) {
      if (side === 'A') texts = [...new Set(validateDraft(draft, 'link', converted).errors.map((m) => m.text))];
      else {
        const check = validateGhost(message);
        if (!check.ok && message !== '') texts = [check.text];
      }
    }
    if (extraError !== '') texts = [...texts, extraError];
    errors.replaceChildren(
      ...texts.map((text) => {
        const p = el('p', 'gt-msg');
        p.textContent = text;
        return p;
      }),
    );
    const joined = texts.join(' ');
    if (joined !== shownErrors) {
      shownErrors = joined;
      if (joined !== '') say('error', joined);
    }
  };
  let extraError = '';
  function edited(): void {
    touched = true;
    extraError = '';
    changed();
    paintErrors();
  }
  const showSide = (next: Side): void => {
    side = next;
    sheetA.hidden = side !== 'A';
    songsLink.hidden = side !== 'A';
    sheetB.hidden = side !== 'B';
    tabA.setAttribute('aria-pressed', String(side === 'A'));
    tabB.setAttribute('aria-pressed', String(side === 'B'));
    onAirBtn.hidden = side !== 'B';
    touched = false;
    extraError = '';
    paintErrors();
    if (side === 'A') grow();
  };
  const unfold = (): void => {
    if (foldTimer !== undefined) clearTimeout(foldTimer);
    foldTimer = undefined;
    mk.classList.remove('folded', 'done', 'spinning', 'airing');
  };

  // ---- Fields ----
  const bind = (field: HTMLInputElement | HTMLTextAreaElement, allowNewline: boolean, name: string, apply: (text: string) => void): void => {
    field.addEventListener('input', () => {
      const r = convertChars(field.value, { allowNewline });
      const raw = field.value;
      if (r.text !== raw) {
        const caret = field.selectionStart;
        field.value = r.text;
        // Replacements can shorten the text (CR LF to LF); keep the caret where it was relative to the end.
        if (caret !== null) field.setSelectionRange(Math.max(0, caret - (raw.length - r.text.length)), Math.max(0, caret - (raw.length - r.text.length)));
      }
      converted = { ...converted, [name]: r.converted };
      apply(r.text);
      edited();
    });
  };
  bind(toInput, false, 'to', (t) => (draft = { ...draft, to: t }));
  bind(body, true, 'letter', (t) => {
    draft = { ...draft, letter: t };
    grow();
  });
  bind(signInput, false, 'from', (t) => (draft = { ...draft, from: t }));
  bind(titleInput, false, 'title', (t) => (draft = { ...draft, title: t }));
  bind(dateInput, false, 'date', (t) => (draft = { ...draft, date: t }));
  msg.addEventListener('input', () => {
    message = msg.value;
    edited();
  });
  addSong.addEventListener('click', () => {
    if (draft.tracks.length >= LIMITS.trackCount) return;
    draft = { ...draft, tracks: [...draft.tracks, ''] };
    paintTracks();
    edited();
    (trackRows.querySelector('input:last-of-type') as HTMLInputElement | null)?.focus();
  });
  songsLink.addEventListener('click', () => {
    songs.hidden = !songs.hidden;
    songsLink.textContent = songs.hidden ? copy.make.songs : copy.make.songsHide;
    songsLink.setAttribute('aria-expanded', String(!songs.hidden));
    if (!songs.hidden) titleInput.focus();
  });
  tabA.addEventListener('click', () => switchTo('A'));
  tabB.addEventListener('click', () => switchTo('B'));

  // ---- Recording (side A) and generating (side B) ----
  const recorder: Recorder = createRecorder({ port, onChange: (s) => onRecorder(s) });
  const downloader = createDownloader({ port, save: o.save ?? ((blob, name) => saveBlobInDocument(doc, blob, name)) });
  function onRecorder(s: RecorderState): void {
    if (disposed || side !== 'A') return;
    mk.classList.toggle('spinning', s.phase === 'generating' || s.phase === 'playing');
    if (s.phase === 'failed') {
      unfold();
      extraError = s.message ?? copy.validation.recordFailed;
      paintErrors();
      return;
    }
    if (s.track !== undefined && s.track !== aTrack) {
      aTrack = s.track;
      downloader.reset();
    }
    sendBtn.disabled = saveBtn.disabled = s.track === undefined;
  }
  const generateGhost = async (mine: number): Promise<void> => {
    const fail = (text: string): void => {
      if (mine !== run || disposed) return;
      unfold();
      extraError = text;
      paintErrors();
    };
    const context = await port.ensureContext().catch(() => undefined);
    if (context === undefined || !context.ok) return fail(copy.validation.recordFailed);
    const rate = trackRate(context.value.sampleRate);
    const encoded = await port.encode({ kind: 'ghost', message }, carrierProfile('broadcast'), rate, ENCODE_TIMEOUT_MS).catch(() => undefined);
    if (mine !== run || disposed) return;
    if (encoded === undefined || !encoded.ok) return fail(copy.validation.recordFailed);
    bTrack = { samples: encoded.value.samples, sampleRate: rate, message };
    sendBtn.disabled = saveBtn.disabled = false;
    try {
      const handle = port.play(bTrack.samples, rate);
      const stop = (): void => {
        if (mine === run) mk.classList.remove('spinning');
      };
      void handle.ended.then(stop, stop);
    } catch {
      mk.classList.remove('spinning'); // no audio output: the tape exists, so the flow continues
    }
  };

  // ---- Complete ----
  complete.addEventListener('click', () => {
    touched = true;
    extraError = '';
    if (side === 'A') {
      if (!validateDraft(draft, 'link', converted).canRecord) {
        paintErrors();
        (draft.letter === '' ? body : toInput).focus();
        return;
      }
    } else if (!validateGhost(message).ok) {
      paintErrors();
      msg.focus();
      return;
    }
    paintErrors();
    run += 1;
    const mine = run;
    sendBtn.disabled = saveBtn.disabled = true;
    // The cassette that pops in: red A with "to {name}", or black B with the URGENT stamp.
    const name = labelName(draft.to);
    cassetteHost.innerHTML = cassetteBig(
      side === 'A'
        ? { side: 'A', label: name === '' ? copy.make.labelFallback : copy.make.labelA(name), ariaLabel: copy.make.cassetteLabel }
        : { side: 'B', label: copy.make.stamp, ariaLabel: copy.make.cassetteLabel },
    );
    mk.classList.add('folded', 'spinning');
    // Both start inside the tap, so the audio context resumes in the gesture.
    if (side === 'A') recorder.press(draft);
    else void generateGhost(mine);
    const finishFold = (): void => {
      foldTimer = undefined;
      if (disposed || mine !== run) return;
      mk.classList.add('done');
      mk.classList.remove('folded');
      acts.querySelector('button')?.focus();
    };
    if (reduced()) finishFold();
    else foldTimer = setTimeout(finishFold, FOLD_MS);
  });

  // ---- Send and save ----
  const flash = (button: HTMLButtonElement): void => {
    button.classList.add('ok');
    if (okTimer !== undefined) clearTimeout(okTimer);
    okTimer = setTimeout(() => button.classList.remove('ok'), OK_MS);
  };
  sendBtn.addEventListener('click', () => {
    if (sendBtn.disabled) return;
    const payload = side === 'A' && aTrack ? draftToPayload(aTrack.draft) : bTrack ? ({ kind: 'ghost', message: bTrack.message } as const) : undefined;
    if (payload === undefined) return;
    const link = buildTapeLink(o.sendLinkEnv.origin, payload);
    if (!link.ok) {
      say('link', copy.send.linkTooLong);
      return;
    }
    const url = link.value;
    const env = o.sendLinkEnv;
    if (env.share) {
      // A cancelled share rejects too; nothing to report either way.
      void Promise.resolve(env.share({ url })).then(() => flash(sendBtn), () => undefined);
      return;
    }
    void (async (): Promise<void> => {
      try {
        if (!env.writeText) throw new Error(copy.send.clipboardFailed);
        await env.writeText(url);
        if (disposed) return;
        flash(sendBtn);
        say('link', copy.send.linkCopied);
      } catch {
        if (!disposed) say('link', copy.send.clipboardFailed);
      }
    })();
  });
  saveBtn.addEventListener('click', () => {
    if (saveBtn.disabled) return;
    void (async (): Promise<void> => {
      let ok = false;
      if (side === 'A' && aTrack) ok = (await downloader.download(aTrack)).ok;
      else if (bTrack) {
        const wav = encodeWav(bTrack.samples, bTrack.sampleRate);
        if (wav.ok) {
          try {
            const save = o.save ?? ((blob, name) => saveBlobInDocument(doc, blob, name));
            save(new Blob([wav.value.slice().buffer], { type: 'audio/wav' }), wavFileName(''));
            ok = true;
          } catch {
            ok = false;
          }
        }
      }
      if (disposed) return;
      if (ok) flash(saveBtn);
      else {
        extraError = copy.errors.downloadFailed;
        paintErrors();
        say('download', copy.errors.downloadFailed);
      }
    })();
  });

  // ---- ON AIR (side B) ----
  const air: AirLoop = createAirLoop({
    port,
    onChange: (on) => {
      mk.classList.toggle('airing', on);
      onAirBtn.setAttribute('aria-pressed', String(on));
      onAirBtn.setAttribute('aria-label', on ? copy.make.onAirStop : copy.make.onAir);
      say('air', on ? copy.a11y.broadcastStarted : copy.a11y.broadcastStopped);
    },
    onFail: () => {
      extraError = copy.broadcast.playbackFailed;
      paintErrors();
    },
  });
  onAirBtn.addEventListener('click', () => {
    if (air.on) air.stop();
    else if (bTrack) void air.start(bTrack.samples, bTrack.sampleRate);
  });

  function switchTo(next: Side): void {
    if (next === side) return;
    run += 1;
    recorder.invalidate();
    air.stop();
    aTrack = undefined;
    bTrack = undefined;
    unfold();
    showSide(next);
  }

  // ---- First paint ----
  paintTracks();
  songs.hidden = draft.title === '' && draft.date === '' && draft.tracks.length === 0;
  songsLink.textContent = songs.hidden ? copy.make.songs : copy.make.songsHide;
  songsLink.setAttribute('aria-expanded', String(!songs.hidden));
  sendBtn.disabled = saveBtn.disabled = true;
  showSide(side);

  return {
    getMemory: () => ({ draft, message }),
    getSide: () => side,
    dispose() {
      if (disposed) return;
      disposed = true;
      run += 1;
      if (foldTimer !== undefined) clearTimeout(foldTimer);
      if (okTimer !== undefined) clearTimeout(okTimer);
      air.dispose();
      recorder.dispose();
    },
  };
}
