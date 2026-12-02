// QR encoder (R24): byte mode, error correction level M, versions 1 to 6, pure (no DOM).
// Parity comes from the modem's Reed-Solomon encoder: QR uses the same field (0x11D) and the same
// generator roots (alpha^0 upward), see the header of src/modem/reedSolomon.ts.
import { rsEncode } from '../modem/reedSolomon';
import type { Result } from '../modem/types';
import { QR_MAX_CHARS } from './tokens';

export interface QrMatrix {
  readonly version: 1 | 2 | 3 | 4 | 5 | 6;
  /** Modules per side: 17 + 4 * version. */
  readonly size: number;
  /** size * size, row-major, 1 = dark. Without the quiet zone. */
  readonly modules: Uint8Array;
}

// ISO/IEC 18004, level M. Index = version - 1. All blocks of a version have the same length here.
const DATA_CODEWORDS = [16, 28, 44, 64, 86, 108] as const;
const EC_PER_BLOCK = [10, 16, 26, 18, 24, 16] as const;
const BLOCKS = [1, 1, 1, 2, 2, 4] as const;
/** Alignment pattern centre for versions 2 to 6 (version 1 has none). */
const ALIGN_CENTRE = [0, 18, 22, 26, 30, 34] as const;

/** Appends `count` bits of `value`, most significant first. */
function pushBits(bits: number[], value: number, count: number): void {
  for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

/** Mode 0100 (bytes), 8-bit count, data, terminator, byte padding, then alternating 0xEC 0x11. */
function dataCodewords(bytes: Uint8Array, totalData: number): Uint8Array {
  const bits: number[] = [];
  pushBits(bits, 0b0100, 4);
  pushBits(bits, bytes.length, 8);
  for (const b of bytes) pushBits(bits, b, 8);
  const capacityBits = totalData * 8;
  pushBits(bits, 0, Math.min(4, capacityBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const out = new Uint8Array(totalData);
  for (let i = 0; i < bits.length; i++) out[i >> 3]! |= bits[i]! << (7 - (i & 7));
  // The standard pads with 0xEC and 0x11 in turn so long runs of zero bits do not appear.
  for (let i = bits.length >> 3, odd = false; i < totalData; i++, odd = !odd) out[i] = odd ? 0x11 : 0xec;
  return out;
}

/** Splits into blocks, adds parity per block, then interleaves data and parity column by column. */
function interleavedCodewords(data: Uint8Array, versionIndex: number): Uint8Array {
  const blocks = BLOCKS[versionIndex]!;
  const ec = EC_PER_BLOCK[versionIndex]!;
  const per = data.length / blocks;
  const dataBlocks: Uint8Array[] = [];
  const parityBlocks: Uint8Array[] = [];
  for (let b = 0; b < blocks; b++) {
    const block = data.slice(b * per, (b + 1) * per);
    const coded = rsEncode(block, ec);
    // Sizes are fixed by the table above, so rsEncode cannot fail; an empty parity would fail the tests.
    dataBlocks.push(block);
    parityBlocks.push(coded.ok ? coded.value.slice(per) : new Uint8Array(ec));
  }
  const out: number[] = [];
  for (let i = 0; i < per; i++) for (const block of dataBlocks) out.push(block[i]!);
  for (let i = 0; i < ec; i++) for (const block of parityBlocks) out.push(block[i]!);
  return Uint8Array.from(out);
}

interface Grid {
  readonly size: number;
  readonly dark: Uint8Array;
  /** 1 where a function pattern or format area sits: data bits and masks skip these. */
  readonly fixed: Uint8Array;
}

function setFixed(g: Grid, x: number, y: number, dark: boolean): void {
  g.dark[y * g.size + x] = dark ? 1 : 0;
  g.fixed[y * g.size + x] = 1;
}

function drawFinder(g: Grid, cx: number, cy: number): void {
  // 7x7 finder plus its one-module light separator (dx, dy from -4 to 4 around the centre).
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= g.size || y >= g.size) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      setFixed(g, x, y, d !== 4 && d !== 2);
    }
  }
}

function functionPatterns(version: number): Grid {
  const size = 17 + 4 * version;
  const g: Grid = { size, dark: new Uint8Array(size * size), fixed: new Uint8Array(size * size) };
  for (let i = 0; i < size; i++) {
    setFixed(g, 6, i, i % 2 === 0); // vertical timing
    setFixed(g, i, 6, i % 2 === 0); // horizontal timing
  }
  drawFinder(g, 3, 3);
  drawFinder(g, size - 4, 3);
  drawFinder(g, 3, size - 4);
  if (version >= 2) {
    const c = ALIGN_CENTRE[version - 1]!;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFixed(g, c + dx, c + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  // Format areas are reserved now and written per mask later; the dark module is always dark.
  const reserve = (x: number, y: number): void => {
    if (!g.fixed[y * size + x]) setFixed(g, x, y, false); // the timing modules at (6, 8) and (8, 6) stay
  };
  for (let i = 0; i < 9; i++) {
    reserve(8, i);
    reserve(i, 8);
  }
  for (let i = 0; i < 8; i++) reserve(size - 1 - i, 8);
  for (let i = 0; i < 7; i++) reserve(8, size - 1 - i);
  setFixed(g, 8, size - 8, true);
  return g;
}

/** Zig-zag over column pairs from the right, skipping the vertical timing column. */
function placeData(g: Grid, codewords: Uint8Array): void {
  const total = codewords.length * 8;
  let i = 0;
  for (let right = g.size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // column 6 is the timing pattern
    const upward = ((right + 1) & 2) === 0; // pairs alternate up and down, the first pair goes up
    for (let v = 0; v < g.size; v++) {
      const y = upward ? g.size - 1 - v : v;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (g.fixed[y * g.size + x]) continue;
        // Remainder bits (after the last codeword) stay light.
        g.dark[y * g.size + x] = i < total ? (codewords[i >> 3]! >>> (7 - (i & 7))) & 1 : 0;
        i++;
      }
    }
  }
}

function maskApplies(mask: number, i: number, j: number): boolean {
  switch (mask) {
    case 0: return (i + j) % 2 === 0;
    case 1: return i % 2 === 0;
    case 2: return j % 3 === 0;
    case 3: return (i + j) % 3 === 0;
    case 4: return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
    case 5: return ((i * j) % 2) + ((i * j) % 3) === 0;
    case 6: return (((i * j) % 2) + ((i * j) % 3)) % 2 === 0;
    default: return (((i + j) % 2) + ((i * j) % 3)) % 2 === 0;
  }
}

/** 15 format bits: level M (00) and the mask, BCH(15,5) with generator 0x537, XOR 0x5412. */
function formatBits(mask: number): number {
  const data = mask; // (level bits 00 << 3) | mask
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function writeFormat(dark: Uint8Array, size: number, mask: number): void {
  const bits = formatBits(mask);
  const put = (x: number, y: number, i: number): void => {
    dark[y * size + x] = (bits >>> i) & 1;
  };
  for (let i = 0; i <= 5; i++) put(8, i, i);
  put(8, 7, 6);
  put(8, 8, 7);
  put(7, 8, 8);
  for (let i = 9; i < 15; i++) put(14 - i, 8, i);
  for (let i = 0; i < 8; i++) put(size - 1 - i, 8, i);
  for (let i = 8; i < 15; i++) put(8, size - 15 + i, i);
}

/** The four standard penalty rules; the lowest total wins (lower = easier for a camera to read). */
function penalty(dark: Uint8Array, size: number): number {
  const at = (x: number, y: number): number => dark[y * size + x]!;
  let score = 0;
  let darkCount = 0;
  for (let line = 0; line < 2; line++) {
    for (let a = 0; a < size; a++) {
      let run = 1;
      let hist = 0; // last 11 modules, newest in bit 0, to spot 1011101 with four light on a side
      for (let b = 0; b < size; b++) {
        const v = line === 0 ? at(b, a) : at(a, b);
        if (b > 0) {
          const prev = line === 0 ? at(b - 1, a) : at(a, b - 1);
          if (v === prev) {
            run++;
            if (run === 5) score += 3;
            else if (run > 5) score += 1;
          } else run = 1;
        }
        hist = ((hist << 1) | v) & 0x7ff;
        if (b >= 10 && (hist === 0b10111010000 || hist === 0b00001011101)) score += 40;
      }
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      darkCount += at(x, y);
      if (x + 1 < size && y + 1 < size) {
        const v = at(x, y);
        if (v === at(x + 1, y) && v === at(x, y + 1) && v === at(x + 1, y + 1)) score += 3;
      }
    }
  }
  const total = size * size;
  score += 10 * (Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1);
  return score;
}

/** Encodes `text` (UTF-8, byte mode, level M) in the smallest of versions 1 to 6. Never throws. */
export function encodeQr(text: string): Result<QrMatrix> {
  if (text.length === 0) return { ok: false, reason: 'empty' };
  if (text.length > QR_MAX_CHARS) return { ok: false, reason: 'too-long' };
  const bytes = new TextEncoder().encode(text);
  const versionIndex = DATA_CODEWORDS.findIndex((d) => bytes.length <= d - 2);
  if (versionIndex < 0) return { ok: false, reason: 'too-many-bytes' };
  const version = (versionIndex + 1) as QrMatrix['version'];
  const codewords = interleavedCodewords(dataCodewords(bytes, DATA_CODEWORDS[versionIndex]!), versionIndex);
  const base = functionPatterns(version);
  placeData(base, codewords);

  let best: Uint8Array | undefined;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const dark = base.dark.slice();
    for (let y = 0; y < base.size; y++) {
      for (let x = 0; x < base.size; x++) {
        if (!base.fixed[y * base.size + x] && maskApplies(mask, y, x)) dark[y * base.size + x]! ^= 1;
      }
    }
    writeFormat(dark, base.size, mask);
    const score = penalty(dark, base.size);
    if (score < bestScore) {
      bestScore = score;
      best = dark;
    }
  }
  return { ok: true, value: { version, size: base.size, modules: best! } };
}
