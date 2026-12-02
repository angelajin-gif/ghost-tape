// Compose route (R16, R18 to R20): the J-card Composer. This task covers writing, validation,
// the live duration and the draft, plus REC and Download audio (task 5.4) and the Send a link
// options (task 5.5, composer/sendOptions.ts) in the `sendSlot` of the composer.
//
// Which draft opens: a pending reply prefill (swapped names only, consumed once), else the draft
// kept in memory by this page object (so leaving and coming back keeps it, R26.6), else the
// stored draft when the sender allowed saving, else an empty card.
import { getAudioPort } from '../appPort';
import { EMPTY_DRAFT, type Draft } from '../composer/draft';
import { createDraftStore, type StorageLike } from '../composer/draftStore';
import { mountComposer, type ComposerHandle } from '../composer/composerView';
import { suggestBroadcast } from '../composer/broadcastSuggest';
import { draftFromPrefill, setBroadcastSeed, takePrefill } from '../composer/prefill';
import type { RecorderPort } from '../composer/recorder';
import type { SendLinkEnv } from '../composer/sendOptions';
import type { TimerApi } from '../composer/timer';
import type { RouteModule } from '../routes';
import './compose.css';

export interface ComposeDeps {
  readonly getPort: () => RecorderPort;
  /** Replaces the browser save for Download audio (tests). */
  readonly save?: (blob: Blob, fileName: string) => void;
  /** May throw or return null when storage is blocked. */
  readonly getStorage: () => StorageLike | null;
  readonly timer?: TimerApi;
  readonly debounceMs?: number;
  /** Origin, clipboard and share for "Send a link" (tests); the browser's own when omitted. */
  readonly sendLinkEnv?: SendLinkEnv;
}

export function createComposePage(deps: ComposeDeps): RouteModule {
  let memoryDraft: Draft | undefined;
  let teardown: (() => void) | undefined;

  return {
    mount(host, context) {
      teardown?.();
      const doc = host.ownerDocument;
      let composer: ComposerHandle | undefined;
      const store = createDraftStore({
        getStorage: deps.getStorage,
        onBlocked: () => composer?.showDraftBlocked(),
        ...(deps.timer === undefined ? {} : { timer: deps.timer }),
      });
      const stored = store.load();
      const prefill = takePrefill();
      const initial = prefill ? draftFromPrefill(prefill) : (memoryDraft ?? stored ?? EMPTY_DRAFT);
      composer = mountComposer({
        doc,
        host,
        port: deps.getPort(),
        announce: context?.announce ?? ((): void => undefined),
        store,
        initial,
        ...(deps.save === undefined ? {} : { save: deps.save }),
        ...(deps.sendLinkEnv === undefined ? {} : { sendLinkEnv: deps.sendLinkEnv }),
        onBroadcast: (draft) => {
          // In memory only [R26.5]; the draft stays in memoryDraft, so coming back keeps it [R26.6].
          memoryDraft = draft;
          setBroadcastSeed(suggestBroadcast(draft.letter, draft.title));
          context?.navigate('/broadcast');
        },
        onDraft: (draft) => {
          memoryDraft = draft;
        },
        ...(deps.timer === undefined ? {} : { timer: deps.timer }),
        ...(deps.debounceMs === undefined ? {} : { debounceMs: deps.debounceMs }),
      });
      memoryDraft = composer.getDraft();
      teardown = (): void => {
        composer?.dispose();
        composer = undefined;
        teardown = undefined;
      };
    },
    unmount() {
      teardown?.();
    },
  };
}

function browserStorage(): StorageLike | null {
  return globalThis.localStorage ?? null;
}

export const route: RouteModule = createComposePage({ getPort: getAudioPort, getStorage: browserStorage });
