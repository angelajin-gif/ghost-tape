// QR canvas painter (R24.1, R24.5, R24.6, R24.7). Whole-pixel modules so edges stay crisp.
import * as copy from './copy';
import { encodeQr } from './qr';
import { QR_DARK, QR_LIGHT, QR_MODULE_PX_MAX, QR_QUIET_MODULES } from './tokens';

/** CSS px per module: as large as fits `widthPx` with the quiet zone, capped, never below 1. */
export function modulePx(size: number, widthPx: number): number {
  return Math.max(1, Math.min(QR_MODULE_PX_MAX, Math.floor(widthPx / (size + 2 * QR_QUIET_MODULES))));
}

export interface QrShown {
  readonly ok: boolean;
  /** CSS px per module, 0 when no QR is shown. */
  readonly modulePx: number;
  /** Total width in CSS px including the quiet zone, 0 when no QR is shown. */
  readonly widthPx: number;
}

/**
 * Puts a QR of `url` into `parent`, or the URL as text when it cannot be encoded (R24.5).
 * `devicePixelRatio` scales the backing store so each module is a whole number of device pixels.
 */
export function mountQr(parent: HTMLElement, url: string, widthPx: number, devicePixelRatio: number): QrShown {
  const qr = encodeQr(url);
  const doc = parent.ownerDocument;
  if (!qr.ok) {
    const text = doc.createElement('p');
    text.className = 'gt-qr-url';
    text.textContent = url;
    parent.append(text);
    return { ok: false, modulePx: 0, widthPx: 0 };
  }
  const { size, modules } = qr.value;
  const px = modulePx(size, widthPx);
  const deviceModule = Math.max(1, Math.round(px * devicePixelRatio));
  const cells = size + 2 * QR_QUIET_MODULES;
  const canvas = doc.createElement('canvas');
  canvas.className = 'gt-qr';
  canvas.width = cells * deviceModule;
  canvas.height = cells * deviceModule;
  canvas.style.width = `${cells * px}px`;
  canvas.style.height = `${cells * px}px`;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', copy.qr.label);
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = QR_LIGHT;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = QR_DARK;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (modules[y * size + x]) ctx.fillRect((x + QR_QUIET_MODULES) * deviceModule, (y + QR_QUIET_MODULES) * deviceModule, deviceModule, deviceModule);
      }
    }
  }
  parent.append(canvas);
  return { ok: true, modulePx: px, widthPx: cells * px };
}
