// The sender's draft: plain strings as typed, and its conversion to a modem Tape.
import type { Tape } from '../../modem/types';

export interface Draft {
  readonly title: string;
  readonly from: string;
  readonly to: string;
  /** Year-month-day, or '' when the sender left it empty. */
  readonly date: string;
  readonly tracks: readonly string[];
  readonly letter: string;
}

export const EMPTY_DRAFT: Draft = { title: '', from: '', to: '', date: '', tracks: [], letter: '' };

/** An empty date is an absent date; every other field goes through unchanged. */
export function draftToPayload(draft: Draft): Tape {
  return {
    kind: 'tape',
    title: draft.title,
    from: draft.from,
    to: draft.to,
    ...(draft.date === '' ? {} : { date: draft.date }),
    tracks: [...draft.tracks],
    letter: draft.letter,
  };
}
