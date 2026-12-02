// @vitest-environment jsdom
// Task 5.5: Send a link in jsdom, with a fake clipboard and share against FakeAudioPort.
// Validates: Requirements 21.4, 22.1, 22.4 to 22.8
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SendLinkEnv } from '../../../src/ui/composer/sendOptions';
import type { TimerApi } from '../../../src/ui/composer/timer';
import * as copy from '../../../src/ui/copy';
import { decodeFragment, MAX_LINK_LENGTH } from '../../../src/ui/fragment';
import { createComposePage } from '../../../src/ui/pages/compose';
import type { RouteModule } from '../../../src/ui/routes';
import { FakeAudioPort } from '../../support/fakeAudioPort';

const idleTimer: TimerApi = { set: () => 0, clear: () => undefined };

let host: HTMLElement;
let page: RouteModule | undefined;
let announced: string[];
let written: string[];
let shared: string[];

function mount(env: SendLinkEnv): FakeAudioPort {
  const port = new FakeAudioPort({});
  page = createComposePage({ getPort: () => port, getStorage: () => null, timer: idleTimer, sendLinkEnv: env });
  page.mount(host, { announce: (_key, text) => void announced.push(text), navigate: () => undefined });
  return port;
}

beforeEach(() => {
  document.body.replaceChildren();
  host = document.createElement('div');
  document.body.append(host);
  announced = [];
  written = [];
  shared = [];
});
afterEach(() => {
  page?.unmount();
  page = undefined;
});

function type(name: string, text: string): void {
  const node = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
  node.value = text;
  node.dispatchEvent(new Event('input', { bubbles: true }));
}
const buttonByLabel = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

/** Types a valid tape, presses REC and lets the fake encoder succeed. */
async function recordTape(letter = 'Dear Bo,\nhello'): Promise<void> {
  type('title', 'A tape');
  type('from', 'Ann');
  type('to', 'Bo');
  type('letter', letter);
  buttonByLabel(copy.rec.key)!.click();
  await settle();
}
const slot = (): HTMLElement => host.querySelector<HTMLElement>('.gt-send-slot')!;

const goodEnv = (extra: Partial<SendLinkEnv> = {}): SendLinkEnv => ({
  origin: 'https://tape.example',
  writeText: (text) => {
    written.push(text);
    return Promise.resolve();
  },
  ...extra,
});

describe('Send a link (R22)', () => {
  it('offers the link as soon as generation succeeded, with exactly the recorded draft in the fragment', async () => {
    mount(goodEnv());
    await recordTape();
    buttonByLabel(copy.send.sendLink)!.click();
    const text = slot().querySelector('.gt-link-text')!.textContent!;
    expect(text.startsWith('https://tape.example/play#1')).toBe(true);
    expect(text.length).toBeLessThan(MAX_LINK_LENGTH);
    const decoded = decodeFragment(text.slice(text.indexOf('#')));
    expect(decoded).toMatchObject({ ok: true, value: { kind: 'tape', title: 'A tape', from: 'Ann', to: 'Bo', letter: 'Dear Bo,\nhello' } });
  });

  it('copies the link and confirms through the polite region', async () => {
    mount(goodEnv());
    await recordTape();
    buttonByLabel(copy.send.sendLink)!.click();
    buttonByLabel(copy.send.copyLink)!.click();
    await settle();
    expect(written).toEqual([slot().querySelector('.gt-link-text')!.textContent]);
    expect(announced).toContain(copy.send.linkCopied);
    expect(slot().querySelector('.gt-link-failure')!.hasAttribute('hidden')).toBe(true);
  });

  it('shows the selectable link and a failure message when the clipboard refuses', async () => {
    mount(goodEnv({ writeText: () => Promise.reject(new Error('denied')) }));
    await recordTape();
    buttonByLabel(copy.send.sendLink)!.click();
    buttonByLabel(copy.send.copyLink)!.click();
    await settle();
    expect(slot().querySelector('.gt-link-failure')!.textContent).toBe(copy.send.clipboardFailed);
    expect(announced).toContain(copy.send.clipboardFailed);
    expect(slot().querySelector<HTMLElement>('.gt-link-text')!.hidden).toBe(false);
  });

  it('treats a missing clipboard as a failure', async () => {
    const { writeText: _unused, ...noClipboard } = goodEnv();
    mount(noClipboard);
    await recordTape();
    buttonByLabel(copy.send.sendLink)!.click();
    buttonByLabel(copy.send.copyLink)!.click();
    await settle();
    expect(slot().querySelector('.gt-link-failure')!.textContent).toBe(copy.send.clipboardFailed);
  });

  it('offers Share only where the browser has it', async () => {
    mount(goodEnv({ share: (data) => (shared.push(data.url), Promise.resolve()) }));
    await recordTape();
    buttonByLabel(copy.send.sendLink)!.click();
    buttonByLabel(copy.send.share)!.click();
    expect(shared).toEqual([slot().querySelector('.gt-link-text')!.textContent]);
    page!.unmount();

    document.body.replaceChildren();
    host = document.createElement('div');
    document.body.append(host);
    mount(goodEnv());
    await recordTape();
    buttonByLabel(copy.send.sendLink)!.click();
    expect(buttonByLabel(copy.send.share)).toBeUndefined();
  });

  it('too long for a link: no link, a message that points to Download audio, audio kept', async () => {
    mount(goodEnv({ origin: `https://${'a'.repeat(MAX_LINK_LENGTH)}.example` }));
    await recordTape();
    expect(slot().querySelector('.gt-link-too-long')!.textContent).toBe(copy.send.linkTooLong);
    expect(copy.send.linkTooLong).toContain(copy.send.download);
    expect(buttonByLabel(copy.send.sendLink)).toBeUndefined();
    expect(buttonByLabel(copy.send.download)).toBeDefined();
    expect(host.querySelector<HTMLElement>('.gt-send-options')!.hidden).toBe(false);
  });

  it('removes the link when the card is edited', async () => {
    mount(goodEnv());
    await recordTape();
    expect(buttonByLabel(copy.send.sendLink)).toBeDefined();
    type('letter', 'changed');
    expect(host.querySelector<HTMLElement>('.gt-send-options')!.hidden).toBe(true);
    expect(slot().children).toHaveLength(0);
  });
});
