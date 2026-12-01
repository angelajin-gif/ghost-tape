// Character conversion (R19.5, R19.6): the fixed table of close equivalents, as one pure function.
// Code points are written as numbers so no look-alike character sits in the source as a literal.

const TABLE: ReadonlyMap<number, number> = new Map([
  [0x00a0, 0x0020], // no-break space -> space
  [0x201a, 0x2019], // single low quote -> right single quote
  [0x2032, 0x2019], // prime -> right single quote
  [0x201e, 0x201d], // double low quote -> right double quote
  [0x2033, 0x201d], // double prime -> right double quote
  [0x2012, 0x2014], // figure dash -> em dash
  [0x2015, 0x2014], // horizontal bar -> em dash
  [0x2010, 0x002d], // hyphen -> hyphen-minus
  [0x2011, 0x002d], // non-breaking hyphen -> hyphen-minus
]);

const CR = 0x0d;
const LF = 0x0a;

export interface ConvertResult {
  readonly text: string;
  /** Number of replacements; a CR LF pair counts once. */
  readonly converted: number;
}

/**
 * Replaces characters that have a close equivalent in the charset. Line endings are normalised
 * to LF only when `allowNewline` (the letter); elsewhere a CR is left for the validator to flag.
 * Idempotent: the output contains no source character of the table.
 */
export function convertChars(text: string, options: { readonly allowNewline: boolean }): ConvertResult {
  let out = '';
  let converted = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (options.allowNewline && code === CR) {
      // CR LF and a lone CR both become one LF (pasted Windows and old Mac text).
      if (text.charCodeAt(i + 1) === LF) i += 1;
      out += String.fromCharCode(LF);
      converted += 1;
      continue;
    }
    const replacement = TABLE.get(code);
    if (replacement === undefined) {
      out += text[i];
    } else {
      out += String.fromCharCode(replacement);
      converted += 1;
    }
  }
  return { text: out, converted };
}
