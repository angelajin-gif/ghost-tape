// Layout hint of a draft: the same offsets `parseLayoutHint` reads from a serialized tape, worked
// out from the field lengths so the Composer can use the Darkroom's `jcardLayout` while the text
// is still being typed (R18.12). Lengths are code points, as the modem counts them.
import type { LayoutHint } from '../darkroom/layoutHint';
import type { Draft } from './draft';

const length = (text: string): number => [...text].length;

export function layoutHintFromDraft(draft: Draft): LayoutHint {
  const titleLen = length(draft.title);
  const fromLen = length(draft.from);
  const toLen = length(draft.to);
  const letterLen = length(draft.letter);
  const trackLens = draft.tracks.map(length);

  const title = 2;
  const fromLenPos = title + titleLen;
  const to = fromLenPos + 1 + fromLen + 1;
  const date = to + toLen;
  const trackCountPos = date + 3;
  let pos = trackCountPos + 1;
  const trackLenPos: number[] = [];
  const tracks: number[] = [];
  for (const len of trackLens) {
    trackLenPos.push(pos);
    tracks.push(pos + 1);
    pos += 1 + len;
  }
  const letter = pos + 2;
  return {
    titleLen,
    fromLen,
    toLen,
    trackLens,
    letterLen,
    offsets: {
      titleLenPos: 1,
      title,
      fromLenPos,
      from: fromLenPos + 1,
      toLenPos: to - 1,
      to,
      date,
      trackCountPos,
      trackLenPos,
      tracks,
      letterLenPos: pos,
      letter,
      doodleFlagPos: letter + letterLen,
    },
  };
}
