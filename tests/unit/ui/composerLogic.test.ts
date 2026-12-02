// Task 5.3: the new pure logic of the Composer page, as plain unit tests.
// Validates: Requirements 14.3, 16.1, 16.5, 18.9, 18.13, 20.1, 20.2, 20.5, 20.6, 34.6, 34.7
import { describe, expect, it } from 'vitest';
import { layoutFromPayload } from '../../../src/ui/darkroom/layoutHint';
import { packRadius, PACK_RADIUS_MAX, PACK_RADIUS_MIN } from '../../../src/ui/composer/cassette';
import { draftToPayload, EMPTY_DRAFT, type Draft } from '../../../src/ui/composer/draft';
import { CONSENT_KEY, createDraftStore, DRAFT_KEY, parseDraft, type StorageLike } from '../../../src/ui/composer/draftStore';
import { layoutHintFromDraft } from '../../../src/ui/composer/layoutFromDraft';
import { createLiveDuration, type LiveDurationState } from '../../../src/ui/composer/liveDuration';
import { appState, draftFromPrefill, replyPrefill, setPrefill, takePrefill } from '../../../src/ui/composer/prefill';
import type { TimerApi } from '../../../src/ui/composer/timer';
import { TAPE_MAX_SEC, TAPE_MIN_SEC } from '../../../src/ui/tokens';
import { FakeAudioPort } from '../../support/fakeAudioPort';

class ManualTimer implements TimerApi {
  private next = 1;
  readonly pending = new Map<number, () => void>();
  set(callback: () => void): unknown {
    const id = this.next++;
    this.pending.set(id, callback);
    return id;
  }
  clear(handle: unknown): void {
    this.pending.delete(handle as number);
  }
  /** Runs every pending callback once. */
  fire(): void {
    const due = [...this.pending.values()];
    this.pending.clear();
    for (const callback of due) callback();
  }
}

class FakeStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failWrites = false;
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrites) throw new Error('blocked');
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

const draft: Draft = { title: 'Hello', from: 'Ann', to: 'Bo', date: '2026-10-31', tracks: ['One', 'Two'], letter: 'Dear Bo,\nhi' };

describe('reply prefill (R14.3, R16)', () => {
  it('swaps from and to exactly, keeps case, spacing and empties', () => {
    expect(replyPrefill({ from: ' Ann  B ', to: 'bo' })).toEqual({ from: 'bo', to: ' Ann  B ' });
    expect(replyPrefill({ from: '', to: 'bo' })).toEqual({ from: 'bo', to: '' });
  });

  it('starts every other field empty (R16.5)', () => {
    expect(draftFromPrefill({ from: 'bo', to: 'Ann' })).toEqual({ ...EMPTY_DRAFT, from: 'bo', to: 'Ann' });
  });

  it('is consumed once', () => {
    setPrefill({ from: 'Ann', to: 'Bo' });
    expect(takePrefill()).toEqual({ from: 'Bo', to: 'Ann' });
    expect(takePrefill()).toBeUndefined();
    expect(appState.prefill).toBeUndefined();
  });
});

describe('cassette pack radius (R20.1)', () => {
  it('is clamped between the shortest and the longest tape', () => {
    expect(packRadius(0)).toBe(PACK_RADIUS_MIN);
    expect(packRadius(TAPE_MIN_SEC)).toBe(PACK_RADIUS_MIN);
    expect(packRadius(TAPE_MAX_SEC)).toBe(PACK_RADIUS_MAX);
    expect(packRadius(1000)).toBe(PACK_RADIUS_MAX);
    expect(packRadius(Number.NaN)).toBe(PACK_RADIUS_MIN);
  });

  it('never shrinks as the duration grows', () => {
    let last = -Infinity;
    for (let s = 0; s <= 80; s += 0.5) {
      const r = packRadius(s);
      expect(r).toBeGreaterThanOrEqual(last);
      last = r;
    }
  });
});

describe('layoutHintFromDraft (R18.12)', () => {
  it('equals the hint read back from the serialized tape', () => {
    const fromBytes = layoutFromPayload(draftToPayload(draft));
    expect(fromBytes).toBeDefined();
    expect(layoutHintFromDraft(draft)).toEqual(fromBytes);
  });
});

describe('draft store (R18.9, R18.10, R18.13, R34.6, R34.7)', () => {
  const make = (storage: FakeStorage | null, timer = new ManualTimer(), onBlocked?: () => void) =>
    createDraftStore({ getStorage: () => storage, timer, ...(onBlocked ? { onBlocked } : {}) });

  it('writes nothing before consent', () => {
    const storage = new FakeStorage();
    const timer = new ManualTimer();
    const store = make(storage, timer);
    store.save(draft);
    timer.fire();
    expect(storage.data.size).toBe(0);
  });

  it('stores the draft after consent, debounced, and restores it on load', () => {
    const storage = new FakeStorage();
    const timer = new ManualTimer();
    const store = make(storage, timer);
    expect(store.setConsent(true, draft)).toBe('saved');
    expect(storage.data.get(CONSENT_KEY)).toBe('1');
    store.save({ ...draft, title: 'Changed' });
    expect(parseDraft(storage.data.get(DRAFT_KEY) ?? null)?.title).toBe('Hello'); // not yet written
    timer.fire();
    expect(parseDraft(storage.data.get(DRAFT_KEY) ?? null)?.title).toBe('Changed');

    const reopened = make(storage);
    expect(reopened.load()).toEqual({ ...draft, title: 'Changed' });
    expect(reopened.consent).toBe(true);
  });

  it('deletes the draft and the choice at once when consent is withdrawn, and drops a pending write', () => {
    const storage = new FakeStorage();
    const timer = new ManualTimer();
    const store = make(storage, timer);
    store.setConsent(true, draft);
    store.save(draft);
    expect(store.setConsent(false, draft)).toBe('deleted');
    expect(storage.data.size).toBe(0);
    timer.fire();
    expect(storage.data.size).toBe(0);
    expect(store.consent).toBe(false);
  });

  it('does not restore a draft when no consent is stored', () => {
    const storage = new FakeStorage();
    storage.setItem(DRAFT_KEY, JSON.stringify(draft));
    expect(make(storage).load()).toBeUndefined();
  });

  it('reports blocked storage and keeps working (no throw)', () => {
    const storage = new FakeStorage();
    storage.failWrites = true;
    const store = make(storage);
    expect(store.setConsent(true, draft)).toBe('blocked');
    expect(store.consent).toBe(false);
    expect(store.blocked).toBe(true);
    expect(make(null).setConsent(true, draft)).toBe('blocked');
    const thrower = createDraftStore({
      getStorage: () => {
        throw new Error('SecurityError');
      },
    });
    expect(thrower.load()).toBeUndefined();
    expect(thrower.setConsent(true, draft)).toBe('blocked');
  });

  it('calls onBlocked when a later write fails', () => {
    const storage = new FakeStorage();
    const timer = new ManualTimer();
    let blocked = 0;
    const store = make(storage, timer, () => (blocked += 1));
    store.setConsent(true, draft);
    storage.failWrites = true;
    store.save(draft);
    timer.fire();
    expect(blocked).toBe(1);
    expect(store.blocked).toBe(true);
  });

  it('rejects stored drafts of the wrong shape', () => {
    expect(parseDraft('not json')).toBeUndefined();
    expect(parseDraft(JSON.stringify({ ...draft, tracks: 'x' }))).toBeUndefined();
    expect(parseDraft(JSON.stringify({ ...draft, tracks: Array(11).fill('a') }))).toBeUndefined();
    expect(parseDraft(JSON.stringify(draft))).toEqual(draft);
  });
});

describe('live duration (R20.2, R20.5, R20.6)', () => {
  const setup = () => {
    const port = new FakeAudioPort({ manual: true });
    const timer = new ManualTimer();
    const states: LiveDurationState[] = [];
    const live = createLiveDuration({ port, carrier: 'link', timer, onChange: (s) => states.push(s) });
    return { port, timer, states, live };
  };
  const ok = (durationSec: number) => ({ ok: true as const, value: { samples: new Float32Array(1), durationSec } });

  it('debounces: only the last edit of a burst is encoded, with the link carrier profile', () => {
    const { port, timer, live } = setup();
    live.update(draft, true);
    live.update({ ...draft, title: 'B' }, true);
    live.update({ ...draft, title: 'C' }, true);
    expect(port.encodeCalls).toHaveLength(0);
    timer.fire();
    expect(port.encodeCalls).toHaveLength(1);
    expect(port.encodeCalls[0]!.payload).toMatchObject({ kind: 'tape', title: 'C' });
    expect(port.encodeCalls[0]!.profile).toBe('standard');
  });

  it('shows the latest result and ignores a stale one', async () => {
    const { port, timer, states, live } = setup();
    live.update(draft, true);
    timer.fire();
    live.update({ ...draft, title: 'B' }, true);
    timer.fire();
    port.encodeCalls[1]!.result.resolve(ok(20));
    await Promise.resolve();
    port.encodeCalls[0]!.result.resolve(ok(10)); // older request finishing late
    await Promise.resolve();
    expect(live.state).toEqual({ seconds: 20, outdated: false });
    expect(states).toEqual([{ seconds: 20, outdated: false }]);
  });

  it('marks the last duration outdated for invalid content and clears it when valid again', async () => {
    const { port, timer, live } = setup();
    live.update(draft, true);
    timer.fire();
    port.encodeCalls[0]!.result.resolve(ok(12));
    await Promise.resolve();
    live.update({ ...draft, title: 'x'.repeat(50) }, false);
    expect(live.state).toEqual({ seconds: 12, outdated: true });
    expect(timer.pending.size).toBe(0); // invalid content is never encoded
    live.update(draft, true);
    timer.fire();
    port.encodeCalls[1]!.result.resolve(ok(13));
    await Promise.resolve();
    expect(live.state).toEqual({ seconds: 13, outdated: false });
  });

  it('shows no duration for invalid content before any valid one, and marks outdated on encode failure', async () => {
    const { port, timer, live } = setup();
    live.update(draft, false);
    expect(live.state).toEqual({ seconds: undefined, outdated: false });
    live.update(draft, true);
    timer.fire();
    port.encodeCalls[0]!.result.resolve(ok(9));
    await Promise.resolve();
    live.update({ ...draft, title: 'B' }, true);
    timer.fire();
    port.encodeCalls[1]!.result.resolve({ ok: false, reason: 'timeout' });
    await Promise.resolve();
    expect(live.state).toEqual({ seconds: 9, outdated: true });
  });
});
