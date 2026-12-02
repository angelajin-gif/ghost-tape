// The Composer's DOM (R16, R18, R19, R20): a J-card of real inputs (jcardView `edit` mode over the
// Darkroom's `jcardLayout`), inline validation, tracks, an instant Flip, the live duration with a
// Cassette, the draft consent checkbox and the REC key. Rendering follows the pure modules in this
// folder; nothing here decides what a message says (validate.ts and copy.ts do).
//
// Accessibility (R32.6): every field is a real input or textarea with a <label>. The card art
// (mirror elements, the cassette) is aria-hidden, so no value is read twice.
import type { Carrier } from '../carriers';
import * as copy from '../copy';
import { jcardLayout, type JCardSlot } from '../jcard/jcardLayout';
import { createJCardView, type JCardFace } from '../jcard/jcardView';
import { LIMITS } from '../../modem/tape';
import { JCARD_CELL_MIN_PX, JCARD_COLS_MAX, REVOKE_DELAY_MS } from '../tokens';
import { createDownloader, createRecorder, wavFacts, type RecordedTrack, type RecorderPort, type RecorderState } from './recorder';
import { createCassetteView, type CassetteView } from './cassetteView';
import { convertChars } from './convert';
import type { Draft } from './draft';
import type { DraftStore } from './draftStore';
import { layoutHintFromDraft } from './layoutFromDraft';
import { createLiveDuration, type LiveDurationState } from './liveDuration';
import { fieldLabel } from './messages';
import { browserSendLinkEnv, createSendLink, type SendLinkEnv } from './sendOptions';
import type { TimerApi } from './timer';
import { validateDraft, type FieldMessage, type TextRange, type ValidationReport } from './validate';

/** Saves a file through a temporary link, then frees the object URL. Throws when the browser cannot. */
export function saveBlobInDocument(doc: Document, blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = doc.createElement('a');
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    doc.body.append(link);
    link.click();
    link.remove();
  } finally {
    // Revoked later: some browsers start the save after the click handler returns.
    globalThis.setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
  }
}

export interface ComposerOptions {
  readonly doc: Document;
  readonly host: HTMLElement;
  readonly port: RecorderPort;
  /** Replaces the browser save for Download audio (tests). */
  readonly save?: (blob: Blob, fileName: string) => void;
  readonly announce: (key: string, text: string) => void;
  readonly store: DraftStore;
  readonly initial: Draft;
  /** Called after every edit by the sender (not for the first render). */
  readonly onDraft?: (draft: Draft) => void;
  /** Called when REC is activated; REC is enabled only while no error remains. */
  readonly onRec?: (draft: Draft) => void;
  readonly carrier?: Carrier;
  readonly timer?: TimerApi;
  readonly debounceMs?: number;
  /** Origin, clipboard and share for "Send a link"; the browser's own when omitted (tests inject fakes). */
  readonly sendLinkEnv?: SendLinkEnv;
  /** "Make it a broadcast" was chosen; without this the control is not shown. */
  readonly onBroadcast?: (draft: Draft) => void;
}

export interface ComposerHandle {
  getDraft(): Draft;
  readonly cassette: CassetteView;
  /** Container for the sending options; shown as soon as generation succeeded. `sendSlot` holds "Send a link". */
  readonly sendOptions: HTMLElement;
  /** Empty slot inside `sendOptions`, above Download audio, for "Send a link" (task 5.5). */
  readonly sendSlot: HTMLElement;
  /** Shows the "will not be saved" notice (the store calls back here when a write fails). */
  showDraftBlocked(): void;
  dispose(): void;
}

interface Field {
  readonly name: string;
  readonly element: HTMLInputElement | HTMLTextAreaElement;
  readonly mirror: HTMLElement;
  readonly counter: HTMLElement;
  readonly messages: HTMLElement;
  readonly root: HTMLElement;
}

const DRAFT_GROUP = 'draft';
const TRACK_FIELD = /^tracks\[(\d+)\]$/;
const DEFAULT_CARD_WIDTH_PX = JCARD_COLS_MAX * JCARD_CELL_MIN_PX;

function valueOf(draft: Draft, name: string): string {
  const track = TRACK_FIELD.exec(name);
  if (track) return draft.tracks[Number(track[1])] ?? '';
  switch (name) {
    case 'title':
      return draft.title;
    case 'from':
      return draft.from;
    case 'to':
      return draft.to;
    case 'date':
      return draft.date;
    default:
      return draft.letter;
  }
}

function withField(draft: Draft, name: string, text: string): Draft {
  const track = TRACK_FIELD.exec(name);
  if (track) {
    const tracks = [...draft.tracks];
    tracks[Number(track[1])] = text;
    return { ...draft, tracks };
  }
  switch (name) {
    case 'title':
      return { ...draft, title: text };
    case 'from':
      return { ...draft, from: text };
    case 'to':
      return { ...draft, to: text };
    case 'date':
      return { ...draft, date: text };
    default:
      return { ...draft, letter: text };
  }
}

export function mountComposer(o: ComposerOptions): ComposerHandle {
  const { doc } = o;
  const carrier: Carrier = o.carrier ?? 'link';
  let draft = o.initial;
  /** Characters converted per field; kept until that field next changes (R19.5). */
  let converted: Record<string, number> = {};
  let report: ValidationReport = validateDraft(draft, carrier);
  let face: JCardFace = 'front';
  let announceSeq = 0;
  /** A fresh key per announcement: the announcer drops repeated keys, and a changed message must be heard. */
  const eventKey = (group: string): string => {
    announceSeq += 1;
    return ['compose', group, String(announceSeq)].join(':');
  };
  let disposed = false;
  const fields = new Map<string, Field>();
  const lastMessage = new Map<string, string>();

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, ...classes: string[]): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.classList.add(...classes);
    return node;
  };

  // ---- Fields ----
  const makeField = (name: string, multiline: boolean): Field => {
    const id = `gt-field-${name.replace(/[^a-z0-9]+/gi, '-')}`;
    const root = el('div', 'gt-field');
    root.dataset.field = name;

    const label = el('label', 'gt-field-label');
    label.htmlFor = id;
    label.textContent = fieldLabel(name);

    const box = el('div', 'gt-field-box');
    const mirror = multiline ? el('div', 'gt-mirror', 'gt-mirror--multiline') : el('div', 'gt-mirror');
    mirror.setAttribute('aria-hidden', 'true');
    const element = multiline ? el('textarea', 'gt-input', 'gt-input--multiline') : el('input', 'gt-input');
    element.id = id;
    element.name = name;
    if (element instanceof HTMLInputElement) element.type = 'text';
    else element.rows = 8;
    if (name === 'title') element.placeholder = copy.compose.titlePlaceholder;
    if (name === 'from') element.placeholder = copy.compose.fromPlaceholder;
    if (name === 'to') element.placeholder = copy.compose.toPlaceholder;
    if (name === 'date') element.placeholder = copy.compose.datePlaceholder;
    if (name === 'letter') element.placeholder = copy.compose.letterPlaceholder;
    element.value = valueOf(draft, name);
    box.append(mirror, element);

    const counter = el('span', 'gt-counter');
    counter.id = `${id}-count`;
    const messages = el('div', 'gt-messages');
    messages.id = `${id}-msg`;
    const meta = el('div', 'gt-field-meta');
    meta.append(counter, messages);
    element.setAttribute('aria-describedby', `${counter.id} ${messages.id}`);

    root.append(label, box, meta);
    const field: Field = { name, element, mirror, counter, messages, root };
    fields.set(name, field);

    const syncScroll = (): void => {
      mirror.scrollLeft = element.scrollLeft;
      mirror.scrollTop = element.scrollTop;
    };
    element.addEventListener('scroll', syncScroll);
    element.addEventListener('input', () => {
      const raw = element.value;
      const result = convertChars(raw, { allowNewline: multiline });
      if (result.text !== raw) {
        const caret = element.selectionStart;
        element.value = result.text;
        if (caret !== null) {
          const at = Math.max(0, caret - (raw.length - result.text.length));
          element.setSelectionRange(at, at);
        }
      }
      converted = { ...converted, [name]: result.converted };
      draft = withField(draft, name, result.text);
      changed(true);
      syncScroll();
    });
    return field;
  };

  const editSlot = (slot: JCardSlot): HTMLElement => {
    switch (slot.kind) {
      case 'title':
      case 'from':
      case 'to':
      case 'date':
        return makeField(slot.kind, false).root;
      case 'letter':
        return makeField('letter', true).root;
      case 'track': {
        const row = el('div', 'gt-track');
        const field = makeField(`tracks[${slot.index}]`, false);
        const remove = el('button', 'gt-button', 'gt-remove');
        remove.type = 'button';
        remove.textContent = copy.compose.remove;
        remove.setAttribute('aria-label', copy.compose.removeTrack(slot.index + 1));
        remove.addEventListener('click', () => removeTrack(slot.index));
        row.append(field.root, remove);
        return row;
      }
    }
  };

  const card = createJCardView(doc, 'edit', { editSlot });
  card.element.classList.add('gt-card');

  // ---- Controls ----
  const button = (label: string, onClick: () => void, ...classes: string[]): HTMLButtonElement => {
    const b = el('button', ...classes);
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };

  const tracksMessages = el('div', 'gt-messages');
  tracksMessages.id = 'gt-tracks-msg';
  const maxNote = el('p', 'gt-note');
  maxNote.id = 'gt-tracks-max';
  maxNote.textContent = copy.compose.maxTracks;
  const addBtn = button(copy.compose.addTrack, () => addTrack(), 'gt-button', 'gt-add');
  addBtn.setAttribute('aria-describedby', maxNote.id);
  const frontActions = el('div', 'gt-front-actions');
  frontActions.append(tracksMessages, addBtn, maxNote);

  const flipBtn = button(
    copy.compose.flipToBack,
    () => {
      face = face === 'front' ? 'back' : 'front';
      card.setFace(face);
      frontActions.hidden = face === 'back';
      flipBtn.textContent = face === 'front' ? copy.compose.flipToBack : copy.compose.flipToFront;
    },
    'gt-button',
    'gt-flip',
  );

  const cassette = createCassetteView(doc);
  const durationEl = el('p', 'gt-duration');
  durationEl.hidden = true;

  const consentId = 'gt-draft-consent';
  const consentLabel = el('label', 'gt-check');
  consentLabel.htmlFor = consentId;
  const consentBox = el('input', 'gt-check-box');
  consentBox.type = 'checkbox';
  consentBox.id = consentId;
  const consentText = doc.createElement('span');
  consentText.textContent = copy.compose.saveDraft;
  consentLabel.append(consentBox, consentText);
  const draftStatus = el('p', 'gt-note', 'gt-draft-status');
  draftStatus.hidden = true;

  const recMessages = el('div', 'gt-messages');
  recMessages.id = 'gt-rec-msg';
  const recBtn = button(
    copy.rec.key,
    () => {
      if (recBtn.disabled) return;
      o.onRec?.(draft);
      recorder.press(draft);
    },
    'gt-button',
    'gt-rec',
  );
  recBtn.setAttribute('aria-describedby', recMessages.id);
  // "recording" and "done" as text, for reduced motion and for anyone who cannot see the Cassette (R21.6, R21.9).
  const recStatus = el('p', 'gt-rec-status');
  recStatus.hidden = true;
  const recFailure = el('p', 'gt-msg', 'gt-msg-error', 'gt-rec-failure');
  recFailure.hidden = true;

  // Sending options (R21.4): the container and the slot for task 5.5, then Download audio (R25).
  const sendOptions = el('section', 'gt-send-options');
  sendOptions.hidden = true;
  const sendHeading = el('h2', 'gt-send-heading');
  sendHeading.textContent = copy.send.heading;
  const sendSlot = el('div', 'gt-send-slot');
  const fileFacts = el('p', 'gt-file-facts');
  const downloadError = el('p', 'gt-msg', 'gt-msg-error', 'gt-download-error');
  downloadError.hidden = true;
  const downloadBtn = button(copy.send.download, () => void runDownload(), 'gt-button', 'gt-download');
  // "Make it a broadcast" (R26.1): hands the letter and title to the Broadcaster, which prefills its field.
  const broadcastBtn = button(copy.send.broadcastHandoff, () => o.onBroadcast?.(draft), 'gt-button', 'gt-broadcast-handoff');
  broadcastBtn.hidden = o.onBroadcast === undefined;
  sendOptions.append(sendHeading, sendSlot, fileFacts, downloadBtn, downloadError, broadcastBtn);

  const main = el('div', 'gt-compose-main');
  main.append(card.element, frontActions, flipBtn);
  const side = el('div', 'gt-compose-side');
  side.append(cassette.element, durationEl);
  const draftBox = el('div', 'gt-compose-draft');
  draftBox.append(consentLabel, draftStatus);
  const recBox = el('div', 'gt-compose-rec');
  recBox.append(recBtn, recMessages, recStatus, recFailure, sendOptions);
  const view = el('div', 'gt-compose-view');
  view.append(main, side, draftBox, recBox);
  o.host.replaceChildren(view);

  // ---- Rendering ----
  const paintMessages = (target: HTMLElement, errors: readonly FieldMessage[], notices: readonly FieldMessage[]): void => {
    const line = (text: string, kind: string): HTMLElement => {
      const p = el('p', 'gt-msg', kind);
      p.textContent = text;
      return p;
    };
    target.replaceChildren(...errors.map((m) => line(m.text, 'gt-msg-error')), ...notices.map((m) => line(m.text, 'gt-msg-notice')));
  };

  const paintMirror = (field: Field, ranges: readonly TextRange[]): void => {
    const text = field.element.value;
    const sorted = [...ranges].sort((a, b) => a.start - b.start);
    const nodes: Node[] = [];
    let at = 0;
    for (const r of sorted) {
      if (r.start < at) continue;
      nodes.push(doc.createTextNode(text.slice(at, r.start)));
      const mark = doc.createElement('mark');
      mark.textContent = text.slice(r.start, r.end);
      nodes.push(mark);
      at = r.end;
    }
    nodes.push(doc.createTextNode(text.slice(at)));
    field.mirror.replaceChildren(...nodes);
  };

  /** Announces a group's messages once when they are new or changed (R19.12). */
  const reportGroup = (group: string, errors: readonly FieldMessage[], notices: readonly FieldMessage[]): void => {
    const text = [...errors.map((m) => m.text), ...notices.map((m) => [fieldLabel(group), m.text].join('. '))].join(' ');
    if ((lastMessage.get(group) ?? '') === text) return;
    lastMessage.set(group, text);
    if (text !== '') {
      o.announce(eventKey(group), text);
    }
  };

  const renderReport = (): void => {
    report = validateDraft(draft, carrier, converted);
    const own = (name: string): { errors: FieldMessage[]; notices: FieldMessage[] } => ({
      errors: report.errors.filter((m) => m.field === name),
      notices: report.notices.filter((m) => m.field === name),
    });
    const known = (name: string): boolean => fields.has(name) || name === 'tracks';
    for (const field of fields.values()) {
      const { errors, notices } = own(field.name);
      paintMessages(field.messages, errors, notices);
      paintMirror(field, errors.flatMap((m) => m.ranges));
      const counter = report.counters.find((c) => c.field === field.name);
      field.counter.textContent = counter?.text ?? '';
      field.counter.classList.toggle('gt-counter--over', counter?.over === true);
      field.counter.hidden = counter === undefined;
      reportGroup(field.name, errors, notices);
    }
    const tracks = own('tracks');
    paintMessages(tracksMessages, tracks.errors, []);
    reportGroup('tracks', tracks.errors, []);
    // Errors for fields that do not exist on screen (and the modem backstop) sit beside REC.
    const recErrors = report.errors.filter((m) => !known(m.field));
    paintMessages(recMessages, recErrors, []);
    reportGroup('rec', recErrors, []);
    recBtn.disabled = !report.canRecord;
    const atMax = draft.tracks.length >= LIMITS.trackCount;
    addBtn.disabled = atMax;
    maxNote.hidden = !atMax;
  };

  const renderDuration = (state: { seconds: number | undefined; outdated: boolean }): void => {
    cassette.setDuration(state.seconds);
    if (state.seconds === undefined) {
      durationEl.hidden = true;
      durationEl.textContent = '';
      return;
    }
    const whole = Math.round(state.seconds);
    durationEl.hidden = false;
    durationEl.textContent = state.outdated ? copy.compose.tapeLengthOutdated(whole) : copy.compose.tapeLength(whole);
    durationEl.classList.toggle('gt-duration--outdated', state.outdated);
  };

  const duration = createLiveDuration({
    port: o.port,
    carrier,
    onChange: (state: LiveDurationState) => renderDuration(state),
    ...(o.timer === undefined ? {} : { timer: o.timer }),
    ...(o.debounceMs === undefined ? {} : { debounceMs: o.debounceMs }),
  });

  const renderLayout = (): void => {
    card.layout(jcardLayout(layoutHintFromDraft(draft), card.element.clientWidth || DEFAULT_CARD_WIDTH_PX));
    // Editors of removed tracks are gone from the card; forget them.
    for (const name of [...fields.keys()]) {
      const track = TRACK_FIELD.exec(name);
      if (track && Number(track[1]) >= draft.tracks.length) fields.delete(name);
    }
    for (const field of fields.values()) {
      const want = valueOf(draft, field.name);
      if (field.element.value !== want) field.element.value = want;
    }
  };

  // ---- REC and Download audio (R21, R25) ----
  const downloader = createDownloader({ port: o.port, save: o.save ?? ((blob, name) => saveBlobInDocument(doc, blob, name)) });
  const sendLink = createSendLink({
    doc,
    slot: sendSlot,
    env: o.sendLinkEnv ?? browserSendLinkEnv(doc),
    announce: (text) => o.announce(eventKey('send-link'), text),
  });
  let shownTrack: RecordedTrack | undefined;
  let shownStatus = '';
  let downloading = false;

  function renderRecorder(s: RecorderState): void {
    if (disposed) return;
    const busy = s.phase === 'generating' || s.phase === 'playing';
    // The class toggles a CSS transform; its duration token is 0 under reduced motion (static Cassette).
    cassette.setSpinning(busy);
    recBtn.setAttribute('aria-busy', String(s.phase === 'generating'));
    const status = busy ? copy.rec.recording : s.phase === 'done' ? copy.rec.done : '';
    recStatus.hidden = status === '';
    recStatus.textContent = status;
    if (status !== shownStatus) {
      shownStatus = status;
      if (status !== '') o.announce(eventKey('rec-status'), status);
    }
    recFailure.hidden = s.message === undefined;
    recFailure.textContent = s.message ?? '';
    if (s.message !== undefined) o.announce(eventKey('rec-failure'), s.message);
    if (s.track !== shownTrack) {
      shownTrack = s.track;
      downloader.reset();
      downloadError.hidden = true;
      sendLink.show(s.track?.draft);
      if (s.track) {
        const facts = wavFacts(s.track.samples.length, s.track.sampleRate);
        const length = el('span', 'gt-file-length');
        length.textContent = copy.send.fileLength(facts.seconds);
        const size = el('span', 'gt-file-size');
        size.textContent = copy.send.fileSize(facts.megabytes);
        fileFacts.replaceChildren(length, size);
      } else {
        fileFacts.replaceChildren();
      }
    }
    // Shown as soon as generation succeeded, without waiting for playback to end (R21.4).
    sendOptions.hidden = s.track === undefined;
  }

  async function runDownload(): Promise<void> {
    const track = recorder.state.track;
    if (!track || downloading || disposed) return;
    downloading = true;
    downloadBtn.setAttribute('aria-busy', 'true');
    const result = await downloader.download(track);
    downloading = false;
    downloadBtn.removeAttribute('aria-busy');
    if (disposed) return;
    downloadError.hidden = result.ok;
    downloadError.textContent = result.ok ? '' : copy.errors.downloadFailed;
    if (!result.ok) o.announce(eventKey('download-failure'), copy.errors.downloadFailed);
  }

  const recorder = createRecorder({ port: o.port, onChange: renderRecorder });

  function changed(fromSender: boolean): void {
    if (disposed) return;
    renderLayout();
    renderReport();
    duration.update(draft, report.canRecord);
    if (fromSender) {
      recorder.invalidate();
      o.store.save(draft);
      o.onDraft?.(draft);
    }
  }

  // ---- Tracks (R18.5 to R18.7) ----
  function addTrack(): void {
    if (draft.tracks.length >= LIMITS.trackCount) return;
    draft = { ...draft, tracks: [...draft.tracks, ''] };
    changed(true);
    fields.get(`tracks[${draft.tracks.length - 1}]`)?.element.focus();
  }

  function removeTrack(index: number): void {
    draft = { ...draft, tracks: draft.tracks.filter((_, i) => i !== index) };
    // Conversion notices follow their track; the removed track's notice goes with it.
    const shifted: Record<string, number> = {};
    for (const [name, count] of Object.entries(converted)) {
      const track = TRACK_FIELD.exec(name);
      if (!track) shifted[name] = count;
      else if (Number(track[1]) < index) shifted[name] = count;
      else if (Number(track[1]) > index) shifted[`tracks[${Number(track[1]) - 1}]`] = count;
    }
    converted = shifted;
    changed(true);
    (fields.get(`tracks[${index}]`)?.element ?? addBtn).focus();
  }

  // ---- Draft consent (R18.9, R18.13, R34.6, R34.7) ----
  const say = (text: string): void => {
    draftStatus.hidden = text === '';
    draftStatus.textContent = text;
    if (text !== '') {
      o.announce(eventKey(DRAFT_GROUP), text);
    }
  };
  consentBox.checked = o.store.consent;
  consentBox.addEventListener('change', () => {
    const outcome = o.store.setConsent(consentBox.checked, draft);
    if (outcome === 'deleted') say(copy.compose.draftDeleted);
    else if (outcome === 'blocked') {
      consentBox.checked = false;
      say(copy.compose.draftNotSaved);
    } else say('');
  });

  changed(false);

  return {
    getDraft: () => draft,
    cassette,
    sendOptions,
    sendSlot,
    showDraftBlocked() {
      if (disposed) return;
      consentBox.checked = false;
      say(copy.compose.draftNotSaved);
    },
    dispose() {
      if (disposed) return;
      o.store.flush();
      disposed = true;
      sendLink.dispose();
      recorder.dispose();
      duration.dispose();
    },
  };
}
