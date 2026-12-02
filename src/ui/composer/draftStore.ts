// Draft storage (R18.8 to R18.10, R18.13, R34.6, R34.7). The draft lives in memory (the caller
// holds it). Only after the sender consents is it written to storage; withdrawing consent deletes
// it at once. Every storage access is guarded: a failure never throws and is reported as blocked.
import { LIMITS } from '../../modem/tape';
import type { Draft } from './draft';
import { realTimer, type TimerApi } from './timer';

export const DRAFT_KEY = 'gt.draft.v1';
export const CONSENT_KEY = 'gt.draftConsent';
export const DRAFT_WRITE_DEBOUNCE_MS = 500;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** A stored draft is trusted only if every field has the right type (the file may be edited by hand). */
export function parseDraft(text: string | null): Draft | undefined {
  if (text === null) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const tracks = v.tracks;
  if (typeof v.title !== 'string' || typeof v.from !== 'string' || typeof v.to !== 'string') return undefined;
  if (typeof v.date !== 'string' || typeof v.letter !== 'string') return undefined;
  if (!Array.isArray(tracks) || tracks.length > LIMITS.trackCount || !tracks.every((t) => typeof t === 'string')) return undefined;
  return { title: v.title, from: v.from, to: v.to, date: v.date, tracks: tracks as string[], letter: v.letter };
}

export type ConsentOutcome = 'saved' | 'deleted' | 'blocked';

export interface DraftStoreOptions {
  /** May throw or return null (storage disabled); both count as blocked. */
  readonly getStorage: () => StorageLike | null;
  /** Called when a write fails after consent was given. */
  readonly onBlocked?: () => void;
  readonly timer?: TimerApi;
  readonly debounceMs?: number;
}

export interface DraftStore {
  readonly consent: boolean;
  readonly blocked: boolean;
  /** Reads the stored consent and draft. Returns the draft only when consent is stored. */
  load(): Draft | undefined;
  /** Turning on writes the choice and `current` now; turning off deletes both now. */
  setConsent(on: boolean, current: Draft): ConsentOutcome;
  /** Debounced write; does nothing without consent. */
  save(draft: Draft): void;
  /** Writes a pending draft at once (the page is closing). */
  flush(): void;
}

export function createDraftStore(options: DraftStoreOptions): DraftStore {
  const timer = options.timer ?? realTimer;
  const debounceMs = options.debounceMs ?? DRAFT_WRITE_DEBOUNCE_MS;
  let consent = false;
  let blocked = false;
  let pending: { handle: unknown; draft: Draft } | undefined;

  const storage = (): StorageLike | null => {
    try {
      return options.getStorage();
    } catch {
      return null;
    }
  };

  const write = (draft: Draft): boolean => {
    try {
      const s = storage();
      if (s === null) return false;
      s.setItem(DRAFT_KEY, JSON.stringify(draft));
      return true;
    } catch {
      return false;
    }
  };

  const cancelPending = (): void => {
    if (pending) timer.clear(pending.handle);
    pending = undefined;
  };

  const fail = (): void => {
    blocked = true;
    options.onBlocked?.();
  };

  return {
    get consent() {
      return consent;
    },
    get blocked() {
      return blocked;
    },
    load() {
      try {
        const s = storage();
        if (s === null || s.getItem(CONSENT_KEY) !== '1') return undefined;
        consent = true;
        return parseDraft(s.getItem(DRAFT_KEY));
      } catch {
        consent = false;
        return undefined;
      }
    },
    setConsent(on, current) {
      cancelPending();
      if (on) {
        try {
          const s = storage();
          if (s === null) throw new Error();
          s.setItem(CONSENT_KEY, '1');
        } catch {
          consent = false;
          blocked = true;
          return 'blocked';
        }
        consent = true;
        if (!write(current)) {
          consent = false;
          blocked = true;
          return 'blocked';
        }
        blocked = false;
        return 'saved';
      }
      consent = false;
      try {
        const s = storage();
        if (s === null) throw new Error();
        s.removeItem(DRAFT_KEY);
        s.removeItem(CONSENT_KEY);
      } catch {
        blocked = true;
        return 'blocked';
      }
      blocked = false;
      return 'deleted';
    },
    save(draft) {
      if (!consent) return;
      cancelPending();
      const handle = timer.set(() => {
        pending = undefined;
        if (consent && !write(draft)) fail();
      }, debounceMs);
      pending = { handle, draft };
    },
    flush() {
      const p = pending;
      if (!p) return;
      cancelPending();
      if (consent && !write(p.draft)) fail();
    },
  };
}
