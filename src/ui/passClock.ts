// Side B pass counter from the audio clock (R28.6). Pure: no timers, no DOM.

/** Seconds from the start of one pass to the start of the next: the pass plus its silent gap. */
export function passPeriodSec(passSamples: number, sampleRate: number, gapSec: number): number {
  return (passSamples + Math.round(gapSec * sampleRate)) / sampleRate;
}

/**
 * 1-based number of the pass playing at `nowSec` when pass 1 starts at `t0Sec` and a pass starts
 * every `periodSec`. 0 before the first pass starts. It comes from the audio clock, so it
 * rises by exactly 1 at each pass start however busy the main thread is.
 */
export function passIndexAt(t0Sec: number, periodSec: number, nowSec: number): number {
  if (!(periodSec > 0) || nowSec < t0Sec) return 0;
  return Math.floor((nowSec - t0Sec) / periodSec) + 1;
}
