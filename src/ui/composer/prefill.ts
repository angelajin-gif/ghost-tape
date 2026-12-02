// Reply prefill (R14.3, R16): the received names, swapped, handed to the Composer in memory only.
import { EMPTY_DRAFT, type Draft } from './draft';

export interface ReplyPrefill {
  readonly from: string;
  readonly to: string;
}

/** The recipient becomes the sender and the sender the recipient. Exact copies; nothing else is carried (R16.5). */
export function replyPrefill(received: { readonly from: string; readonly to: string }): ReplyPrefill {
  return { from: received.to, to: received.from };
}

/** A reply starts with an empty title, date, tracklist and letter. */
export function draftFromPrefill(prefill: ReplyPrefill): Draft {
  return { ...EMPTY_DRAFT, from: prefill.from, to: prefill.to };
}

/** Module-level hand-over between pages; never serialized and never sent anywhere (R16.2). */
export const appState: { prefill: ReplyPrefill | undefined } = { prefill: undefined };

/** "Make it a broadcast" hand-over (R26.5): in memory only, consumed once by the Broadcaster. */
export interface BroadcastSeed {
  readonly text: string;
  readonly truncated: boolean;
}
export const broadcastState: { seed: BroadcastSeed | undefined } = { seed: undefined };

export function setBroadcastSeed(seed: BroadcastSeed): void {
  broadcastState.seed = seed;
}

export function takeBroadcastSeed(): BroadcastSeed | undefined {
  const pending = broadcastState.seed;
  broadcastState.seed = undefined;
  return pending;
}

export function setPrefill(received: { readonly from: string; readonly to: string }): void {
  appState.prefill = replyPrefill(received);
}

/** Returns the pending prefill once; a second call (or a remount) gets nothing. */
export function takePrefill(): ReplyPrefill | undefined {
  const pending = appState.prefill;
  appState.prefill = undefined;
  return pending;
}
