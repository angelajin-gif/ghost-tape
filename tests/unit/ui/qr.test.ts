// @vitest-environment jsdom
// Task 6.1: QR encoder and view (R24.3 to R24.9), checked with jsqr as an independent decoder.
// Validates: Requirements 24.4, 24.5, 24.6, 24.7, 24.8, 24.9
import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { encodeQr } from '../../../src/ui/qr';
import { modulePx, mountQr } from '../../../src/ui/qrView';

const QUIET = 4;

/** Black on white RGBA with a quiet zone, `px` pixels per module. */
function render(size: number, modules: Uint8Array, px: number): { data: Uint8ClampedArray; width: number } {
  const width = (size + 2 * QUIET) * px;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!modules[y * size + x]) continue;
      for (let dy = 0; dy < px; dy++) {
        for (let dx = 0; dx < px; dx++) {
          const o = (((y + QUIET) * px + dy) * width + (x + QUIET) * px + dx) * 4;
          data[o] = data[o + 1] = data[o + 2] = 0;
        }
      }
    }
  }
  return { data, width };
}

function decode(data: Uint8ClampedArray, width: number): string | undefined {
  return jsQR(data, width, width)?.data;
}

/** A URL of exactly `length` characters. */
function urlOf(length: number): string {
  const head = 'https://ghost-tape.pages.dev/receive';
  if (length <= head.length) return head.slice(0, length);
  return head + '/x'.repeat(Math.ceil((length - head.length) / 2)).slice(0, length - head.length);
}

// Smallest version per length (byte capacity 14, 26, 42, 62, 84, 106).
const CASES: readonly [number, number][] = [
  [1, 1], [14, 1], [15, 2], [26, 2], [27, 3], [36, 3], [42, 3], [43, 4], [62, 4], [63, 5], [84, 5], [85, 6], [100, 6],
];

describe('encodeQr', () => {
  it.each(CASES)('length %i decodes with jsqr and uses version %i', (length, version) => {
    const text = urlOf(length);
    expect(text).toHaveLength(length);
    const r = encodeQr(text);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.version).toBe(version);
    expect(r.value.size).toBe(17 + 4 * version);
    const img = render(r.value.size, r.value.modules, 4);
    expect(decode(img.data, img.width)).toBe(text);
  });

  it('decodes 20 different URLs exactly', () => {
    for (let i = 0; i < 20; i++) {
      const text = `https://example.org/${'abcdefghij'.repeat(10)}`.slice(0, 20 + i * 3) + `?q=${i}`;
      expect(text.length).toBeLessThanOrEqual(100);
      const r = encodeQr(text);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      const img = render(r.value.size, r.value.modules, 4);
      expect(decode(img.data, img.width)).toBe(text);
    }
  });

  it('fails without throwing for empty and for 101 characters', () => {
    expect(encodeQr('')).toEqual({ ok: false, reason: expect.any(String) });
    expect(encodeQr('a'.repeat(101))).toEqual({ ok: false, reason: expect.any(String) });
    expect(encodeQr('a'.repeat(100)).ok).toBe(true);
  });

  it('is deterministic', () => {
    const a = encodeQr(urlOf(36));
    const b = encodeQr(urlOf(36));
    expect(a).toEqual(b);
  });
});

describe('modulePx', () => {
  it.each([1, 2, 3, 4, 5, 6])('version %i at 328 px has modules of at least 6 px and a symbol of at least 200 px', (version) => {
    const size = 17 + 4 * version;
    const px = modulePx(size, 328);
    expect(px).toBeGreaterThanOrEqual(6);
    expect(px).toBeLessThanOrEqual(10);
    expect(px * size).toBeGreaterThanOrEqual(200);
    expect((size + 2 * QUIET) * px).toBeLessThanOrEqual(328);
  });

  it('matches the design table', () => {
    expect([21, 25, 29, 33, 37, 41].map((n) => modulePx(n, 328))).toEqual([10, 9, 8, 8, 7, 6]);
  });
});

describe('mountQr', () => {
  /** A canvas context that paints into an RGBA buffer, so jsqr can read what the view drew. */
  function stubCanvas(canvas: HTMLCanvasElement): () => { data: Uint8ClampedArray; width: number } {
    let data = new Uint8ClampedArray(0);
    let fill = '#000000';
    const ctx = {
      set fillStyle(v: string) {
        fill = v;
      },
      fillRect(x: number, y: number, w: number, h: number): void {
        if (data.length === 0) data = new Uint8ClampedArray(canvas.width * canvas.height * 4);
        const v = fill === '#ffffff' ? 255 : 0;
        for (let yy = y; yy < y + h; yy++) {
          for (let xx = x; xx < x + w; xx++) {
            const o = (yy * canvas.width + xx) * 4;
            data[o] = data[o + 1] = data[o + 2] = v;
            data[o + 3] = 255;
          }
        }
      },
    };
    canvas.getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
    return () => ({ data, width: canvas.width });
  }

  it('paints a canvas that decodes back to the URL, with whole-pixel modules', () => {
    const url = urlOf(36);
    const parent = document.createElement('div');
    const original = document.createElement.bind(document);
    let read: ReturnType<typeof stubCanvas> | undefined;
    document.createElement = ((tag: string) => {
      const el = original(tag);
      if (tag === 'canvas') read = stubCanvas(el as HTMLCanvasElement);
      return el;
    }) as typeof document.createElement;
    try {
      const shown = mountQr(parent, url, 328, 2);
      expect(shown.ok).toBe(true);
      expect(shown.modulePx).toBe(8);
      expect(shown.widthPx).toBe(296);
      const canvas = parent.querySelector('canvas')!;
      expect(canvas.width).toBe(37 * 16);
      expect(canvas.getAttribute('role')).toBe('img');
      const img = read!();
      expect(decode(img.data, img.width)).toBe(url);
    } finally {
      document.createElement = original;
    }
  });

  it('shows the URL as text and no canvas when it cannot be encoded', () => {
    const parent = document.createElement('div');
    const url = 'h'.repeat(101);
    expect(mountQr(parent, url, 328, 1).ok).toBe(false);
    expect(parent.querySelector('canvas')).toBeNull();
    expect(parent.textContent).toBe(url);
  });
});
