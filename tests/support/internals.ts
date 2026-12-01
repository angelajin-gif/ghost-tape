/** What a message shown to the sender must never contain: modem reason text, code points, field ids, byte counts of internals, profile names (R19.1, R27.6). */
export const INTERNALS = /U\+|tracks\[|\bbytes?\b|\bcap\b|\bprofile\b|\brobust\b|\bstandard\b|\bmaximum\b|charset|encoded size|0x[0-9a-f]/i;
