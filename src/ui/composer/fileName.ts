// File name of the downloaded Ghost track (R25.3, R25.4, Property 23).
// Not a user-visible string: it is a file-system name, so it lives here and not in copy.ts.

export const DEFAULT_WAV_NAME = 'ghost-tape.wav';
export const WAV_BASE_MAX = 40;

/**
 * Every character outside A-Z, a-z, 0-9 becomes one hyphen (hyphens already there stay), the base
 * is cut to 40 characters, and ".wav" is added. A title with no letter or digit gets the default.
 * Characters are counted by code point so an emoji is one hyphen, not two.
 */
export function wavFileName(title: string): string {
  const base = [...title]
    .map((c) => (/^[A-Za-z0-9]$/.test(c) ? c : '-'))
    .slice(0, WAV_BASE_MAX)
    .join('');
  return /[A-Za-z0-9]/.test(base) ? `${base}.wav` : DEFAULT_WAV_NAME;
}
