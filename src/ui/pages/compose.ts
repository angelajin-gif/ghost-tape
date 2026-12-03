// Compose route (`/compose`): the redesigned Composer, a ruled letter (side A) or a telegram slip
// (side B) that folds into a cassette. The view is composer/makeView.ts; the checks, the recorder,
// the link and the WAV are the existing logic of R16 to R22 and R25.
//
// Which work opens: a pending reply prefill (swapped names only, consumed once), else what this page
// object kept in memory (so leaving and coming back keeps it, R26.6), else an empty sheet. The
// side comes from `?side=B` (the choice screen sets it) and defaults to A. Nothing is stored on disk.
import { getAudioPort } from '../appPort';
import { EMPTY_DRAFT } from '../composer/draft';
import { mountMake, type MakeHandle, type MakeMemory, type MakePort, type Side } from '../composer/makeView';
import { draftFromPrefill, takePrefill } from '../composer/prefill';
import { browserSendLinkEnv, type SendLinkEnv } from '../composer/sendOptions';
import type { RouteModule } from '../routes';
import { createBrowserReducedMotionStore } from '../tokens';

export interface MakePageDeps {
  readonly getPort: () => MakePort;
  /** Replaces the browser save (tests). */
  readonly save?: (blob: Blob, fileName: string) => void;
  /** Origin, clipboard and share for the send icon (tests); the browser's own when omitted. */
  readonly sendLinkEnv?: SendLinkEnv;
  readonly reducedMotion?: () => boolean;
}

/** `?side=B` opens the telegram; anything else is the letter. */
export function sideFromSearch(search: string): Side {
  return new URLSearchParams(search).get('side') === 'B' ? 'B' : 'A';
}

export function createMakePage(deps: MakePageDeps): RouteModule {
  let memory: MakeMemory | undefined;
  let teardown: (() => void) | undefined;
  return {
    mount(host, context) {
      teardown?.();
      const doc = host.ownerDocument;
      const win = doc.defaultView as Window & typeof globalThis;
      const prefill = takePrefill();
      const initial: MakeMemory = prefill ? { draft: draftFromPrefill(prefill), message: memory?.message ?? '' } : (memory ?? { draft: EMPTY_DRAFT, message: '' });
      const store = deps.reducedMotion ? undefined : createBrowserReducedMotionStore();
      const handle: MakeHandle = mountMake({
        doc,
        host,
        port: deps.getPort(),
        announce: context?.announce ?? ((): void => undefined),
        initial,
        side: sideFromSearch(win.location.search),
        sendLinkEnv: deps.sendLinkEnv ?? browserSendLinkEnv(doc),
        ...(deps.save === undefined ? {} : { save: deps.save }),
        reducedMotion: deps.reducedMotion ?? ((): boolean => store!.get()),
        onChange: (m) => {
          memory = m;
        },
      });
      memory = handle.getMemory();
      teardown = (): void => {
        memory = handle.getMemory();
        handle.dispose();
        teardown = undefined;
      };
    },
    unmount() {
      teardown?.();
    },
  };
}

export const route: RouteModule = createMakePage({ getPort: getAudioPort });

// The J-card Composer page, kept for its tests; the route is the page above.
export { createComposePage, type ComposeDeps } from './composeLegacy';
