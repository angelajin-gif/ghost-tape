// @vitest-environment jsdom
// Task 5.4: REC and Download audio in jsdom against FakeAudioPort.
// Validates: Requirements 21.1, 21.2, 21.4, 21.5, 21.8, 25.1, 25.3, 25.5, 25.6, 25.7, 27.3
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CASSETTE_SPIN_CLASS } from '../../../src/ui/composer/cassetteView';
import { messageForReason } from '../../../src/ui/composer/messages';
import { trackRate, wavFacts } from '../../../src/ui/composer/recorder';
import type { TimerApi } from '../../../src/ui/composer/timer';
import * as copy from '../../../src/ui/copy';
import { createComposePage } from '../../../src/ui/pages/compose';
import type { RouteModule } from '../../../src/ui/routes';
import { FakeAudioPort } from '../../support/fakeAudioPort';

const idleTimer: TimerApi = { set: () => 0, clear: () => undefined };

let host: HTMLElement;
let port: FakeAudioPort;
let page: RouteModule;
let saved: { blob: Blob; name: string }[];
let saveFails: boolean;

function mount(options: ConstructorParameters<typeof FakeAudioPort>[0] = {}): void {
  port = new FakeAudioPort(options);
  page = createComposePage({
    getPort: () => port,
    getStorage: () => null,
    timer: idleTimer,
    save: (blob, name) => {
      if (saveFails) throw new Error('blocked');
      saved.push({ blob, name });
    },
  });
  page.mount(host, { announce: () => undefined, navigate: () => undefined });
}

beforeEach(() => {
  document.body.replaceChildren();
  host = document.createElement('div');
  document.body.append(host);
  saved = [];
  saveFails = false;
});
afterEach(() => {
  page?.unmount();
  page = undefined as unknown as RouteModule;
});

function type(name: string, text: string): void {
  const node = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
  node.value = text;
  node.dispatchEvent(new Event('input', { bubbles: true }));
}
const fillValid = (): void => {
  type('title', 'A tape');
  type('from', 'Ann');
  type('to', 'Bo');
  type('letter', 'Dear Bo,\nhello');
};
const buttonByLabel = (label: string): HTMLButtonElement => [...host.querySelectorAll('button')].find((b) => b.textContent === label)!;
const rec = (): HTMLButtonElement => buttonByLabel(copy.rec.key);
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
const spinning = (): boolean => host.querySelector('.gt-cassette')!.classList.contains(CASSETTE_SPIN_CLASS);
const sendOptions = (): HTMLElement => host.querySelector<HTMLElement>('.gt-send-options')!;
const status = (): HTMLElement => host.querySelector<HTMLElement>('.gt-rec-status')!;

/** Manual port: lets the test hold generation open. */
async function pressRecManually(): Promise<void> {
  rec().click();
  port.ensureContextCalls[0]!.resolve({ ok: true, value: { sampleRate: port.sampleRate } });
  await settle();
}

describe('wavFacts and trackRate (pure)', () => {
  it('rounds seconds and megabytes to one decimal from the exact byte length', () => {
    expect(wavFacts(48000, 48000)).toEqual({ seconds: 1, megabytes: 0.1 });
    expect(wavFacts(48000 * 30, 48000)).toEqual({ seconds: 30, megabytes: 2.9 });
  });
  it('uses 44100 and 48000 as they are and 48000 for any other rate', () => {
    expect([trackRate(44100), trackRate(48000), trackRate(22050), trackRate(96000)]).toEqual([44100, 48000, 48000, 48000]);
  });
});

describe('REC (R21)', () => {
  it('calls encode once per press, with the link profile, and ignores presses while generating', async () => {
    mount({ manual: true });
    fillValid();
    rec().click();
    rec().click();
    expect(spinning()).toBe(true);
    expect(status().textContent).toBe(copy.rec.recording);
    port.ensureContextCalls[0]!.resolve({ ok: true, value: { sampleRate: 44100 } });
    await settle();
    rec().click(); // still generating: ignored
    expect(port.ensureContextCalls).toHaveLength(1);
    expect(port.encodeCalls).toHaveLength(1);
    expect(port.encodeCalls[0]).toMatchObject({ profile: 'standard', sampleRate: 44100 });
    expect(port.encodeCalls[0]!.payload).toMatchObject({ kind: 'tape', title: 'A tape', from: 'Ann' });
  });

  it('generates at 48000 Hz when the context runs at another rate', async () => {
    mount({ manual: true, sampleRate: 22050 });
    fillValid();
    await pressRecManually();
    expect(port.encodeCalls[0]!.sampleRate).toBe(48000);
  });

  it('plays the track from its start, shows the sending options at once, and stops the cassette when playback ends', async () => {
    mount({ manual: true });
    fillValid();
    await pressRecManually();
    expect(sendOptions().hidden).toBe(true);
    const samples = new Float32Array(48000 * 2);
    port.encodeCalls[0]!.result.resolve({ ok: true, value: { samples, durationSec: 2 } });
    await settle();
    expect(port.playCalls).toHaveLength(1);
    expect(port.playCalls[0]!.samples).toBe(samples);
    expect(port.playCalls[0]!.sampleRate).toBe(48000);
    expect(sendOptions().hidden).toBe(false); // before playback ends
    expect(spinning()).toBe(true);
    expect(status().textContent).toBe(copy.rec.recording);
    port.playCalls[0]!.ended.resolve();
    await settle();
    expect(spinning()).toBe(false);
    expect(status().textContent).toBe(copy.rec.done);
    expect(host.querySelector('.gt-send-slot')).not.toBeNull();
  });

  it('on failure stops the cassette, shows the mapped message and keeps the content', async () => {
    mount({ manual: true });
    fillValid();
    await pressRecManually();
    const reason = 'encoded size 1300 bytes exceeds the 1024-byte cap of the standard profile';
    port.encodeCalls[0]!.result.resolve({ ok: false, reason });
    await settle();
    expect(spinning()).toBe(false);
    expect(host.querySelector('.gt-rec-failure')!.textContent).toBe(messageForReason(reason).text);
    expect(host.textContent).not.toContain('standard');
    expect(sendOptions().hidden).toBe(true);
    expect(host.querySelector<HTMLInputElement>('[name="title"]')!.value).toBe('A tape');
    expect(host.querySelector<HTMLTextAreaElement>('[name="letter"]')!.value).toBe('Dear Bo,\nhello');
    expect(rec().disabled).toBe(false);
  });

  it('drops the track and hides the options when the card is edited afterwards', async () => {
    mount();
    fillValid();
    rec().click();
    await settle();
    expect(sendOptions().hidden).toBe(false);
    type('title', 'Another');
    expect(sendOptions().hidden).toBe(true);
    expect(port.playCalls[0]!.stopCalls).toBe(1);
  });
});

describe('Download audio (R25)', () => {
  async function recorded(): Promise<void> {
    mount();
    fillValid();
    rec().click();
    await settle();
  }

  it('shows length and size first, then saves a 44-byte-header WAV named from the title', async () => {
    await recorded();
    expect(host.querySelector('.gt-file-length')!.textContent).toBe(copy.send.fileLength(1));
    expect(host.querySelector('.gt-file-size')!.textContent).toBe(copy.send.fileSize(0.1));
    expect(host.querySelector('.gt-file-length')!.textContent).toBe('1.0 s long');
    buttonByLabel(copy.send.download).click();
    await settle();
    expect(saved).toHaveLength(1);
    expect(saved[0]!.name).toBe('A-tape.wav');
    expect(saved[0]!.blob.type).toBe('audio/wav');
    expect(saved[0]!.blob.size).toBe(44 + 2 * 48000);
    const head = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String.fromCharCode(...new Uint8Array(reader.result as ArrayBuffer).slice(0, 4)));
      reader.readAsArrayBuffer(saved[0]!.blob.slice(0, 4));
    });
    expect(head).toBe('RIFF');
    expect(port.encodeCalls).toHaveLength(1); // the file profile equals the link profile: no second render
  });

  it('keeps the button after a blocked save and retries without generating again', async () => {
    await recorded();
    saveFails = true;
    buttonByLabel(copy.send.download).click();
    await settle();
    const error = host.querySelector<HTMLElement>('.gt-download-error')!;
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe(copy.errors.downloadFailed);
    expect(saved).toHaveLength(0);
    expect(buttonByLabel(copy.send.download).disabled).toBe(false);
    saveFails = false;
    buttonByLabel(copy.send.download).click();
    await settle();
    expect(saved).toHaveLength(1);
    expect(error.hidden).toBe(true);
    expect(port.encodeCalls).toHaveLength(1);
    expect(port.playCalls).toHaveLength(1);
  });
});
