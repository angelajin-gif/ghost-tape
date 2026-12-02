// The Cassette drawing beside the J-card (R20.1): two reels, a tape pack whose radius follows the
// duration, and a spin hook. Decoration only (aria-hidden); the duration text carries the meaning.
// `setSpinning` toggles a CSS class that task 5.4 uses while recording; under reduced motion the
// spin duration token is 0 ms, so the cassette stays still (R32.1).
import { packRadius, PACK_RADIUS_MIN } from './cassette';

const SVG_NS = 'http://www.w3.org/2000/svg';
export const CASSETTE_SPIN_CLASS = 'gt-cassette--spin';

export interface CassetteView {
  readonly element: SVGSVGElement;
  /** `undefined` draws the empty pack. */
  setDuration(durationSec: number | undefined): void;
  setSpinning(spinning: boolean): void;
}

export function createCassetteView(doc: Document): CassetteView {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'gt-cassette');
  svg.setAttribute('viewBox', '0 0 120 76');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  const shape = <K extends keyof SVGElementTagNameMap>(tag: K, className: string, attrs: Record<string, string>): SVGElementTagNameMap[K] => {
    const node = doc.createElementNS(SVG_NS, tag);
    node.setAttribute('class', className);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    return node;
  };

  const body = shape('rect', 'gt-cassette-body', { x: '2', y: '2', width: '116', height: '72', rx: '6' });
  const label = shape('rect', 'gt-cassette-label', { x: '14', y: '8', width: '92', height: '22', rx: '3' });
  const window_ = shape('rect', 'gt-cassette-window', { x: '30', y: '36', width: '60', height: '26', rx: '13' });
  const pack = shape('circle', 'gt-cassette-pack', { cx: '42', cy: '49', r: String(PACK_RADIUS_MIN) });
  const reel = (cx: string): SVGGElement => {
    const g = shape('g', 'gt-cassette-reel', {});
    g.append(
      shape('circle', 'gt-cassette-hub', { cx, cy: '49', r: '4' }),
      shape('line', 'gt-cassette-spoke', { x1: cx, y1: '45', x2: cx, y2: '53' }),
      shape('line', 'gt-cassette-spoke', { x1: String(Number(cx) - 4), y1: '49', x2: String(Number(cx) + 4), y2: '49' }),
    );
    return g;
  };
  // The pack sits behind the left reel; the right reel keeps the empty hub.
  svg.append(body, label, window_, pack, reel('42'), reel('78'));

  return {
    element: svg,
    setDuration(durationSec) {
      pack.setAttribute('r', String(durationSec === undefined ? PACK_RADIUS_MIN : packRadius(durationSec)));
    },
    setSpinning(spinning) {
      svg.classList.toggle(CASSETTE_SPIN_CLASS, spinning);
    },
  };
}
