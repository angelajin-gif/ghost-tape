// Cassette tape length (R20.1): the visible tape pack grows with the Ghost track duration.
import { TAPE_MAX_SEC, TAPE_MIN_SEC } from '../tokens';

/** Radii of the tape pack in the cassette drawing's own units (the SVG viewBox), not CSS px. */
export const PACK_RADIUS_MIN = 6;
export const PACK_RADIUS_MAX = 13;

/**
 * Non-decreasing in `durationSec`, clamped between the shortest valid Standard tape and the
 * longest. Anything that is not a finite number draws the empty pack.
 */
export function packRadius(durationSec: number): number {
  if (!Number.isFinite(durationSec)) return PACK_RADIUS_MIN;
  const t = (durationSec - TAPE_MIN_SEC) / (TAPE_MAX_SEC - TAPE_MIN_SEC);
  const clamped = Math.min(1, Math.max(0, t));
  return PACK_RADIUS_MIN + clamped * (PACK_RADIUS_MAX - PACK_RADIUS_MIN);
}
