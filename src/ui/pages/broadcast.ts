// Broadcast route, Side B (R28, R29, R26.1 to R26.5): one message looped from the speaker.
//
// One pass is encoded (the `broadcast` Carrier) and single passes are scheduled on the audio
// clock, period = pass + 1 s of silence, so the gap is exact and the pass counter is read from
// the clock, not from a timer (passClock.ts). A tick every BROADCAST_TICK_MS keeps the current
// and the next pass queued. An edit to another valid message is encoded, then scheduled at the
// next pass boundary, where the counter restarts at 1.
import { LOOP_GAP_SECONDS } from '../../modem/modulate';
import { LIMITS } from '../../modem/tape';
import { getAudioPort } from '../appPort';
import type { AudioPort } from '../audioPort';
import { carrierProfile } from '../carriers';
import { validateGhost } from '../composer/validateGhost';
import { takeBroadcastSeed } from '../composer/prefill';
import * as copy from '../copy';
import { passIndexAt, passPeriodSec } from '../passClock';
import { receiveUrl } from '../receiveUrl';
import type { RouteContext, RouteModule } from '../routes';
import { BROADCAST_LEAD_SEC, BROADCAST_STALL_TICKS, BROADCAST_TICK_MS, ENCODE_TIMEOUT_MS } from '../tokens';
import './broadcast.css';

export interface BroadcastExample {
  readonly label: string;
  readonly text: string;
}

export interface BroadcastDeps {
  readonly getPort: () => AudioPort;
  /** The one-tap examples; defaults to the three from copy.ts. Tests inject a bad one. */
  readonly examples?: readonly BroadcastExample[];
}

const DEFAULT_EXAMPLES: readonly BroadcastExample[] = [copy.examples.partySecret, copy.examples.exhibitionLabel, copy.examples.publicNotice];

type Phase = 'off' | 'starting' | 'on';

interface Plan {
  readonly t0Sec: number;
  readonly periodSec: number;
  readonly samples: Float32Array;
  readonly sampleRate: number;
  /** Index of the last pass handed to the scheduler. */
  lastK: number;
  readonly queued: { readonly k: number; readonly cancel: () => void }[];
}

/** The modem renders at 44100 or 48000 Hz only; any other context rate gets 48000 and is resampled on play. */
const pickRate = (contextRate: number): number => (contextRate === 44100 ? 44100 : 48000);

export function createBroadcastPage(deps: BroadcastDeps): RouteModule {
  let teardown: (() => void) | undefined;

  return {
    mount(host, context?: RouteContext) {
      teardown?.();
      const doc = host.ownerDocument;
      const win = doc.defaultView as Window & typeof globalThis;
      const port = deps.getPort();
      const seed = takeBroadcastSeed();

      const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] => {
        const node = doc.createElement(tag);
        node.className = className;
        return node;
      };
      const say = (key: string, text: string): void => context?.announce(key, text);

      // ---- Markup ----
      const page = el('div', 'gt-broadcast');
      const label = el('label', 'gt-broadcast-label');
      label.htmlFor = 'gt-broadcast-message';
      label.textContent = copy.broadcast.messageLabel;
      const field = el('input', 'gt-broadcast-field');
      field.type = 'text';
      field.id = 'gt-broadcast-message';
      field.name = 'message';
      field.autocomplete = 'off';
      field.placeholder = copy.broadcast.messagePlaceholder;
      field.value = seed?.text ?? '';
      const charCount = el('p', 'gt-broadcast-chars');
      const errorEl = el('p', 'gt-broadcast-error');
      errorEl.id = 'gt-broadcast-error';
      errorEl.setAttribute('role', 'alert');
      field.setAttribute('aria-describedby', errorEl.id);
      const cutNotice = el('p', 'gt-broadcast-notice');
      cutNotice.textContent = copy.send.onlyBeginningFits;
      cutNotice.hidden = seed?.truncated !== true;
      const changeNotice = el('p', 'gt-broadcast-notice');
      changeNotice.textContent = copy.broadcast.changeAtNextPass;
      changeNotice.hidden = true;
      const failedEl = el('p', 'gt-broadcast-error');
      failedEl.setAttribute('role', 'alert');
      failedEl.textContent = copy.broadcast.playbackFailed;
      failedEl.hidden = true;
      const genericEl = el('p', 'gt-broadcast-error');
      genericEl.setAttribute('role', 'alert');
      genericEl.hidden = true;

      const examplesBox = el('section', 'gt-broadcast-examples');
      const examplesHeading = el('h2', 'gt-broadcast-subheading');
      examplesHeading.textContent = copy.broadcast.examplesHeading;
      const exampleRow = el('div', 'gt-broadcast-example-row');
      examplesBox.append(examplesHeading, exampleRow);

      const light = el('span', 'gt-air-light');
      light.setAttribute('aria-hidden', 'true');
      light.dataset.on = 'false';
      light.textContent = copy.broadcast.onAir;
      const passEl = el('p', 'gt-broadcast-pass');
      passEl.hidden = true;
      const wakeNote = el('p', 'gt-broadcast-notice');
      wakeNote.textContent = copy.broadcast.wakeLockHint;
      wakeNote.hidden = true;

      const onAirBtn = el('button', 'gt-button');
      onAirBtn.classList.add('gt-broadcast-onair');
      onAirBtn.type = 'button';
      onAirBtn.textContent = copy.broadcast.onAir;
      const stopBtn = el('button', 'gt-button');
      stopBtn.classList.add('gt-broadcast-stop');
      stopBtn.type = 'button';
      stopBtn.textContent = copy.broadcast.stop;
      stopBtn.hidden = true;
      const controls = el('div', 'gt-broadcast-controls');
      controls.append(onAirBtn, stopBtn, light);

      const qrBlock = el('section', 'gt-broadcast-qr');
      const qrHost = el('div', 'gt-broadcast-qr-host');
      qrBlock.append(qrHost);

      page.append(label, field, charCount, cutNotice, errorEl, examplesBox, controls, passEl, changeNotice, wakeNote, failedEl, genericEl, qrBlock);
      host.replaceChildren(page);

      // ---- State ----
      let disposed = false;
      let phase: Phase = 'off';
      let touched = seed !== undefined;
      let cur: Plan | undefined;
      let upcoming: Plan | undefined;
      let timer: ReturnType<typeof setInterval> | undefined;
      let lock: { release(): void } | undefined;
      let editSeq = 0;
      let lastNow = Number.NaN;
      let frozenTicks = 0;

      const cancelPlan = (plan: Plan | undefined, fromK = 0): void => {
        if (!plan) return;
        for (const q of plan.queued.filter((x) => x.k >= fromK)) q.cancel();
        const keep = plan.queued.filter((x) => x.k < fromK);
        plan.queued.length = 0;
        plan.queued.push(...keep);
        plan.lastK = Math.min(plan.lastK, fromK - 1);
      };
      const queuePass = (plan: Plan, k: number): void => {
        const handle = port.schedule(plan.samples, plan.sampleRate, plan.t0Sec + k * plan.periodSec);
        plan.queued.push({ k, cancel: () => handle.cancel() });
        plan.lastK = k;
      };

      const render = (): void => {
        const check = validateGhost(field.value);
        const length = [...field.value].length;
        charCount.textContent = copy.broadcast.counter(length, LIMITS.ghostMessageMax);
        const showError = !check.ok && (touched || field.value !== '');
        errorEl.textContent = !check.ok && showError ? check.text : '';
        errorEl.hidden = !showError;
        field.setAttribute('aria-invalid', String(!check.ok));
        onAirBtn.disabled = !check.ok || phase !== 'off';
        onAirBtn.hidden = phase === 'on';
        stopBtn.hidden = phase !== 'on';
        light.dataset.on = String(phase === 'on');
        passEl.hidden = phase !== 'on';
      };

      const releaseAll = (): void => {
        if (timer !== undefined) clearInterval(timer);
        timer = undefined;
        cancelPlan(cur);
        cancelPlan(upcoming);
        cur = undefined;
        upcoming = undefined;
        lock?.release();
        lock = undefined;
        phase = 'off';
        changeNotice.hidden = true;
        wakeNote.hidden = true;
      };

      const stop = (): void => {
        if (phase === 'off') return;
        releaseAll();
        render();
        say('broadcast:stopped', copy.a11y.broadcastStopped);
      };
      const fail = (): void => {
        const wasOn = phase !== 'off';
        releaseAll();
        failedEl.hidden = false;
        render();
        if (wasOn) say('broadcast:failed', copy.broadcast.playbackFailed);
      };

      // ---- Scheduler tick: audio clock in, queue and counter out ----
      const tick = (): void => {
        if (disposed || phase !== 'on' || !cur) return;
        const now = port.nowSec;
        frozenTicks = now === lastNow ? frozenTicks + 1 : 0;
        lastNow = now;
        if (frozenTicks >= BROADCAST_STALL_TICKS) {
          fail();
          return;
        }
        if (upcoming && now >= upcoming.t0Sec) {
          cur = upcoming;
          upcoming = undefined;
          changeNotice.hidden = true;
        }
        const tail = upcoming ?? cur;
        try {
          // Queue the pass after the next once the clock is past the middle of the pass before it.
          if (now > tail.t0Sec + tail.lastK * tail.periodSec - tail.periodSec / 2) queuePass(tail, tail.lastK + 1);
        } catch {
          fail();
          return;
        }
        for (const plan of [cur, upcoming]) {
          if (!plan) continue;
          const stale = plan.queued.filter((q) => plan.t0Sec + (q.k + 1) * plan.periodSec < now);
          for (const q of stale) plan.queued.splice(plan.queued.indexOf(q), 1);
        }
        const n = Math.max(1, passIndexAt(cur.t0Sec, cur.periodSec, now));
        passEl.textContent = copy.broadcast.passCount(n);
      };

      const makePlan = (samples: Float32Array, sampleRate: number, t0Sec: number): Plan => ({
        t0Sec,
        periodSec: passPeriodSec(samples.length, sampleRate, LOOP_GAP_SECONDS),
        samples,
        sampleRate,
        lastK: -1,
        queued: [],
      });

      // ---- ON AIR ----
      const start = async (): Promise<void> => {
        if (phase !== 'off' || !validateGhost(field.value).ok) return;
        const message = field.value;
        phase = 'starting';
        failedEl.hidden = true;
        genericEl.hidden = true;
        render();
        // Inside the tap, before any await: iOS needs the gesture to start the audio context.
        const contextPending = port.ensureContext();
        try {
          const ctx = await contextPending;
          if (disposed || phase !== 'starting') return;
          if (!ctx.ok) return fail();
          const rate = pickRate(ctx.value.sampleRate);
          const encoded = await port.encode({ kind: 'ghost', message }, carrierProfile('broadcast'), rate, ENCODE_TIMEOUT_MS);
          if (disposed || phase !== 'starting') return;
          if (!encoded.ok) return fail();
          const plan = makePlan(encoded.value.samples, rate, port.nowSec + BROADCAST_LEAD_SEC);
          queuePass(plan, 0);
          queuePass(plan, 1);
          cur = plan;
          phase = 'on';
          lastNow = Number.NaN;
          frozenTicks = 0;
          passEl.textContent = copy.broadcast.passCount(1);
          wakeNote.hidden = 'wakeLock' in win.navigator;
          render();
          timer = setInterval(tick, BROADCAST_TICK_MS);
          say('broadcast:started', copy.a11y.broadcastStarted);
          void port.keepAwake().then(
            (l) => {
              if (phase === 'on' && !disposed) lock = l;
              else l.release();
            },
            () => undefined,
          );
          // Edits made while the first pass was being encoded.
          if (field.value !== message) onEdit();
        } catch {
          if (!disposed) fail();
        }
      };

      // ---- Edit while on air ----
      const onEdit = (): void => {
        if (phase !== 'on' || !cur) return;
        const check = validateGhost(field.value);
        editSeq += 1;
        if (!check.ok) return; // keep looping the last valid message; the error is shown by render()
        const message = field.value;
        const mySeq = editSeq;
        genericEl.hidden = true;
        void port.encode({ kind: 'ghost', message }, carrierProfile('broadcast'), cur.sampleRate, ENCODE_TIMEOUT_MS).then(
          (encoded) => {
            if (disposed || phase !== 'on' || mySeq !== editSeq || !cur) return;
            if (!encoded.ok) {
              genericEl.textContent = copy.errors.generic;
              genericEl.hidden = false;
              return;
            }
            try {
              tick();
              if (phase !== 'on' || !cur) return;
              const now = port.nowSec;
              const k = Math.max(0, Math.floor((now - cur.t0Sec) / cur.periodSec) + 1);
              const boundary = cur.t0Sec + k * cur.periodSec;
              cancelPlan(cur, k);
              cancelPlan(upcoming);
              const plan = makePlan(encoded.value.samples, cur.sampleRate, boundary);
              queuePass(plan, 0);
              queuePass(plan, 1);
              upcoming = plan;
              changeNotice.hidden = false;
              say('broadcast:change', copy.broadcast.changeAtNextPass);
            } catch {
              fail();
            }
          },
          () => undefined,
        );
      };

      // ---- Events ----
      const onInput = (): void => {
        touched = true;
        genericEl.hidden = true;
        render();
        onEdit();
      };
      field.addEventListener('input', onInput);
      onAirBtn.addEventListener('click', () => void start());
      stopBtn.addEventListener('click', stop);

      for (const example of deps.examples ?? DEFAULT_EXAMPLES) {
        const b = el('button', 'gt-button');
        b.classList.add('gt-broadcast-example');
        b.type = 'button';
        b.textContent = example.label;
        b.addEventListener('click', () => {
          // An example that fails the modem's text rules or the broadcast profile's size cap leaves
          // the field alone and never starts anything (R29.7). validateGhost runs both checks.
          if (!validateGhost(example.text).ok) {
            genericEl.textContent = copy.broadcast.exampleLoadFailed;
            genericEl.hidden = false;
            return;
          }
          genericEl.hidden = true;
          field.value = example.text;
          onInput();
        });
        exampleRow.append(b);
      }

      render();

      // The QR opens the Receive page only; it holds no message (R28.7). Loaded on demand.
      void import('../qrView').then(({ mountQr }) => {
        if (disposed) return;
        mountQr(qrHost, receiveUrl(win.location.origin), Math.floor((win.innerWidth * 3) / 4), win.devicePixelRatio || 1);
      });

      teardown = (): void => {
        if (disposed) return;
        disposed = true;
        releaseAll();
        teardown = undefined;
      };
    },
    unmount() {
      teardown?.();
    },
  };
}

export const route: RouteModule = createBroadcastPage({ getPort: getAudioPort });
