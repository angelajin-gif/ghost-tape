// The SVG drawings of the redesign, copied from docs/design/prototype.html (the visual source of
// truth) so the app matches it exactly. Every word in a drawing is a parameter filled from copy.ts.
// Exempt from the style scan (see tests/unit/ui/styleScan.test.ts): the drawings carry their own
// colours and sizes in SVG attributes.

/** Shared definitions: torn-paper filter, dot pattern, reel and cassette symbols. Mounted once by the shell. */
export const SHARED_DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
  <filter id="rough"><feTurbulence baseFrequency=".04" numOctaves="2" seed="3"/><feDisplacementMap in="SourceGraphic" scale="9"/></filter>
  <pattern id="dots" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.4" fill="rgba(23,18,31,.18)"/></pattern>
  <g id="reel"><circle r="24" fill="#f3e9d6"/><circle r="8" fill="#17121f"/><g fill="#17121f"><rect x="-3" y="-22" width="6" height="11"/><rect x="-3" y="11" width="6" height="11"/><rect x="-22" y="-3" width="11" height="6"/><rect x="11" y="-3" width="11" height="6"/></g></g>
  <g id="cass"><rect x="0" y="0" width="350" height="220" rx="18" fill="#f3e9d6"/><rect x="0" y="0" width="350" height="220" rx="18" fill="url(#dots)"/><rect x="28" y="22" width="294" height="72" rx="6" fill="#fff" opacity=".9"/><rect x="72" y="118" width="206" height="62" rx="31" fill="#17121f"/><path d="M45 220 L72 190 L278 190 L305 220" fill="none" stroke="#17121f" stroke-width="4"/></g>
</defs></svg>`;

export interface LandingLabels {
  readonly edgePrint: string;
  readonly caption: string;
  readonly letterGreeting: string;
  readonly letterLines: readonly string[];
  readonly letterCaption: string;
  readonly ariaLabel: string;
}

const escapeXml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The clothesline with a film strip and two prints (landing). */
export function landingLine(labels: LandingLabels): string {
  const sprockets = Array.from({ length: 15 }, (_, i) => `<rect x="115" y="${50 + i * 20}" width="7" height="10" rx="1" fill="#0c0705"/><rect x="210" y="${50 + i * 20}" width="7" height="10" rx="1" fill="#0c0705"/>`).join('');
  const lines = labels.letterLines.map((line, i) => `<text x="722" y="${136 + i * 24}">${escapeXml(line)}</text>`).join('');
  return `<svg id="lineSvg" viewBox="0 0 1100 360" role="img" aria-label="${escapeXml(labels.ariaLabel)}">
    <path d="M-40 22 Q550 58 1140 22" stroke="#5a3a30" stroke-width="2" fill="none"/>
    <g class="sway"><rect x="160" y="22" width="12" height="28" rx="2" fill="#9a7458"/>
      <rect x="112" y="44" width="108" height="300" fill="#2a1a12"/>
      <g>${sprockets}</g>
      <rect x="126" y="56" width="80" height="62" fill="#c98f5e" opacity=".55"/><rect x="126" y="124" width="80" height="62" fill="#c98f5e" opacity=".55"/><rect x="126" y="192" width="80" height="62" fill="#c98f5e" opacity=".55"/><rect x="126" y="260" width="80" height="62" fill="#c98f5e" opacity=".55"/>
      <rect x="146" y="72" width="40" height="28" rx="4" fill="#2a1a12"/><path d="M130 158 q10 -18 18 0 t18 0 t18 0 t18 0" fill="none" stroke="#2a1a12" stroke-width="3"/><rect x="140" y="204" width="52" height="38" fill="#2a1a12"/><circle cx="166" cy="291" r="14" fill="#2a1a12"/>
      <text x="0" y="0" transform="translate(116 340) rotate(-90)" font-family="Inter" font-size="9" font-weight="600" fill="#d9923c" letter-spacing="2">${escapeXml(labels.edgePrint)}</text></g>
    <g class="sway b"><rect x="470" y="34" width="12" height="28" rx="2" fill="#9a7458"/>
      <rect x="360" y="56" width="232" height="270" fill="#efe6d6"/><rect x="376" y="72" width="200" height="200" fill="#2b1916"/>
      <g transform="translate(400 120) scale(.43)"><use href="#cass"/></g><g transform="translate(445 186)"><use href="#reel" transform="scale(.45)"/></g><g transform="translate(507 186)"><use href="#reel" transform="scale(.45)"/></g>
      <text x="380" y="304" font-family="Caveat" font-size="22" fill="#5a3a30">${escapeXml(labels.caption)}</text></g>
    <g class="sway c"><rect x="800" y="26" width="12" height="28" rx="2" fill="#9a7458"/>
      <rect x="690" y="48" width="240" height="290" fill="#efe6d6"/><rect x="706" y="64" width="208" height="222" fill="#c99a85"/>
      <g font-family="Courier Prime" font-size="15" fill="#3a1f18"><text x="722" y="100" font-family="Caveat" font-size="26">${escapeXml(labels.letterGreeting)}</text>${lines}</g>
      <text x="710" y="318" font-family="Caveat" font-size="22" fill="#5a3a30">${escapeXml(labels.letterCaption)}</text></g>
  </svg>`;
}

/** The small flashlight that replaces the cursor on the landing. */
export const TORCH_LAMP = `<svg id="lamp" viewBox="0 0 46 46" aria-hidden="true"><g transform="rotate(-40 23 23)"><rect x="17" y="16" width="12" height="26" rx="3" fill="#2a1a16" stroke="#6a4a42"/><path d="M14 6 L32 6 L29 16 L17 16 Z" fill="#3a2420" stroke="#6a4a42"/><rect x="14" y="3" width="18" height="4" rx="1" fill="#ff6a50"/></g></svg>`;

export interface CassetteLabels {
  readonly sideA: string;
  readonly labelA: string;
  readonly sideB: string;
  readonly stamp: string;
}

/** Side A of the cassette on a red torn backing (choice screen, front face). */
export function cassetteSideA(l: CassetteLabels): string {
  return `<svg class="front" viewBox="0 0 420 300" aria-hidden="true"><rect x="10" y="10" width="400" height="280" fill="#ff4a2e" filter="url(#rough)" transform="rotate(-3 210 150)"/><g transform="rotate(-3 210 150) translate(35 40)"><use href="#cass"/><text x="44" y="78" font-family="Anton" font-size="46" fill="#ff4a2e">${escapeXml(l.sideA)}</text><text x="100" y="72" font-family="Caveat" font-size="34" fill="#17121f">${escapeXml(l.labelA)}</text><g transform="translate(118 149)"><use href="#reel" class="spin"/></g><g transform="translate(232 149)"><use href="#reel" class="spin"/></g></g></svg>`;
}

/** Side B with the red URGENT stamp on a paper backing (choice screen, back face). */
export function cassetteSideB(l: CassetteLabels): string {
  return `<svg class="back" viewBox="0 0 420 300" aria-hidden="true"><rect x="10" y="10" width="400" height="280" fill="#e2d2b3" filter="url(#rough)" transform="rotate(3 210 150)"/><g transform="rotate(3 210 150) translate(35 40)"><use href="#cass"/><text x="44" y="78" font-family="Anton" font-size="46" fill="#17121f">${escapeXml(l.sideB)}</text><g transform="rotate(-6 200 58)"><rect x="104" y="34" width="190" height="46" fill="none" stroke="#ff4a2e" stroke-width="4"/><text x="116" y="70" font-family="Anton" font-size="34" fill="#ff4a2e" letter-spacing="4">${escapeXml(l.stamp)}</text></g><g transform="translate(118 149)"><use href="#reel" class="spin"/></g><g transform="translate(232 149)"><use href="#reel" class="spin"/></g></g></svg>`;
}

/** The flipping cassette of the choice screen: both faces inside one 3D flip container. */
export function flippingCassette(l: CassetteLabels): string {
  return `<div class="obj"><div class="flip">${cassetteSideA(l)}${cassetteSideB(l)}</div></div>`;
}

/** The small boombox object of the choice screen. */
export function boomboxObject(): string {
  return `<div class="obj">${BOOMBOX_SMALL}</div>`;
}

/** The small boombox on its paper backing (choice screen). */
export const BOOMBOX_SMALL = `<svg viewBox="0 0 420 300" aria-hidden="true"><rect x="10" y="20" width="400" height="270" fill="#e2d2b3" filter="url(#rough)" transform="rotate(3 210 150)"/><g transform="rotate(3 210 150)">
      <path d="M140 70 Q210 30 280 70" fill="none" stroke="#17121f" stroke-width="8" stroke-linecap="round"/><line x1="330" y1="70" x2="370" y2="20" stroke="#17121f" stroke-width="5" stroke-linecap="round"/>
      <rect x="40" y="70" width="340" height="190" rx="26" fill="#f3e9d6" stroke="#17121f" stroke-width="6"/><circle cx="105" cy="170" r="48" fill="#17121f"/><circle cx="105" cy="170" r="16" fill="#ff4a2e"/><circle cx="315" cy="170" r="48" fill="#17121f"/><circle cx="315" cy="170" r="16" fill="#ff4a2e"/>
      <rect x="165" y="130" width="90" height="70" rx="6" fill="#2b1916"/><g transform="translate(190 168) scale(.4)"><use href="#reel" class="spin"/></g><g transform="translate(230 168) scale(.4)"><use href="#reel" class="spin"/></g>
      <rect x="170" y="216" width="22" height="14" rx="3" fill="#17121f"/><rect x="199" y="216" width="22" height="14" rx="3" fill="#ff4a2e"/><rect x="228" y="216" width="22" height="14" rx="3" fill="#17121f"/></g></svg>`;

export interface BigCassetteLabels {
  readonly side: 'A' | 'B';
  /** Handwritten label on side A ("to Sam"), the stamp word on side B. */
  readonly label: string;
  readonly ariaLabel: string;
}

/** The finished cassette shown after Complete; side A is red with a handwritten label, side B is black with the stamp. */
export function cassetteBig(l: BigCassetteLabels): string {
  const a = l.side === 'A';
  return `<svg class="cassBig" viewBox="0 0 420 300" role="img" aria-label="${escapeXml(l.ariaLabel)}"><rect x="10" y="10" width="400" height="280" fill="${a ? '#ff4a2e' : '#e2d2b3'}" filter="url(#rough)" transform="rotate(-3 210 150)"/><g transform="rotate(-3 210 150) translate(35 40)"><use href="#cass"/><text x="44" y="78" font-family="Anton" font-size="46" fill="${a ? '#ff4a2e' : '#17121f'}">${l.side}</text><text x="100" y="72" font-family="${a ? 'Caveat' : 'Anton'}" font-size="32" fill="${a ? '#17121f' : '#ff4a2e'}">${escapeXml(l.label)}</text><g transform="translate(118 149)"><use href="#reel" class="spin"/></g><g transform="translate(232 149)"><use href="#reel" class="spin"/></g></g></svg>`;
}

/** The big boombox with its cassette window and the gloved hand (receive screen). */
export function radioSvg(brand: string, ariaLabel: string): string {
  return `<svg class="box" viewBox="0 0 600 340" role="img" aria-label="${escapeXml(ariaLabel)}">
        <defs><pattern id="grille" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="4.5" cy="4.5" r="2" fill="#17121f"/></pattern></defs>
        <line x1="512" y1="70" x2="584" y2="-46" stroke="#17121f" stroke-width="7" stroke-linecap="round"/><line x1="512" y1="70" x2="584" y2="-46" stroke="#b9a587" stroke-width="2.5" stroke-linecap="round"/><circle cx="586" cy="-49" r="8" fill="#ff4a2e" stroke="#17121f" stroke-width="4"/>
        <rect x="150" y="44" width="24" height="26" rx="5" fill="#17121f"/><rect x="426" y="44" width="24" height="26" rx="5" fill="#17121f"/>
        <path d="M162 50 Q162 16 200 16 L400 16 Q438 16 438 50" fill="none" stroke="#17121f" stroke-width="16" stroke-linecap="round"/>
        <path d="M162 50 Q162 16 200 16 L400 16 Q438 16 438 50" fill="none" stroke="#f3e9d6" stroke-width="5" stroke-linecap="round"/>
        <rect x="74" y="318" width="70" height="20" rx="6" fill="#17121f"/><rect x="456" y="318" width="70" height="20" rx="6" fill="#17121f"/>
        <rect x="30" y="68" width="560" height="270" rx="36" fill="#17121f"/>
        <rect x="20" y="58" width="560" height="270" rx="36" fill="#f3e9d6" stroke="#17121f" stroke-width="8"/><rect x="20" y="58" width="560" height="270" rx="36" fill="url(#dots)"/>
        <path d="M24 112 V96 Q24 62 58 62 H542 Q576 62 576 96 V112 Z" fill="#e2d2b3"/><line x1="24" y1="112" x2="576" y2="112" stroke="#17121f" stroke-width="4"/>
        <rect x="64" y="76" width="96" height="22" rx="5" fill="#17121f"/><g fill="#f3e9d6"><circle cx="80" cy="87" r="3"/><circle cx="96" cy="87" r="3"/><circle cx="112" cy="87" r="3"/></g><rect x="124" y="82" width="28" height="10" rx="3" fill="#ff4a2e"/>
        <rect x="440" y="76" width="96" height="22" rx="5" fill="#17121f"/><g class="tuner"><g stroke="#f3e9d6" stroke-width="2"><line x1="452" y1="80" x2="452" y2="88"/><line x1="464" y1="80" x2="464" y2="85"/><line x1="476" y1="80" x2="476" y2="88"/><line x1="488" y1="80" x2="488" y2="85"/><line x1="500" y1="80" x2="500" y2="88"/><line x1="512" y1="80" x2="512" y2="85"/><line x1="524" y1="80" x2="524" y2="88"/></g><line class="needle" x1="470" y1="78" x2="470" y2="96" stroke="#ff4a2e" stroke-width="3"/></g>
        <g class="spk"><circle cx="118" cy="214" r="82" fill="#17121f"/><circle cx="118" cy="214" r="70" fill="#f3e9d6"/><circle cx="118" cy="214" r="70" fill="url(#grille)"/><circle cx="118" cy="214" r="34" fill="#17121f"/><circle cx="118" cy="214" r="26" fill="#ff4a2e"/><circle cx="118" cy="214" r="9" fill="#17121f"/></g>
        <g class="spk"><circle cx="482" cy="214" r="82" fill="#17121f"/><circle cx="482" cy="214" r="70" fill="#f3e9d6"/><circle cx="482" cy="214" r="70" fill="url(#grille)"/><circle cx="482" cy="214" r="34" fill="#17121f"/><circle cx="482" cy="214" r="26" fill="#ff4a2e"/><circle cx="482" cy="214" r="9" fill="#17121f"/></g>
        <g fill="#17121f"><circle cx="46" cy="132" r="4"/><circle cx="554" cy="132" r="4"/><circle cx="46" cy="306" r="4"/><circle cx="554" cy="306" r="4"/></g>
        <rect x="208" y="122" width="184" height="136" rx="14" fill="#17121f"/>
        <rect x="218" y="130" width="164" height="120" rx="10" fill="#2b1916"/>
        <g><rect x="232" y="272" width="22" height="24" rx="4" fill="#17121f"/><rect x="260" y="272" width="22" height="24" rx="4" fill="#17121f"/><rect x="288" y="272" width="24" height="24" rx="4" fill="#ff4a2e" stroke="#17121f" stroke-width="3"/><rect x="318" y="272" width="22" height="24" rx="4" fill="#17121f"/><rect x="346" y="272" width="22" height="24" rx="4" fill="#17121f"/></g>
        <text x="300" y="316" text-anchor="middle" font-family="Anton" font-size="14" letter-spacing="3" fill="#17121f">${escapeXml(brand)}</text>
        <g class="incass"><g transform="translate(232 150) scale(.39)"><use href="#cass"/></g><g transform="translate(278 208) scale(.36)"><use href="#reel" class="spin2"/></g><g transform="translate(322.5 208) scale(.36)"><use href="#reel" class="spin2"/></g></g>
        <rect x="218" y="130" width="164" height="120" rx="10" fill="rgba(255,255,255,.1)" stroke="#17121f" stroke-width="5"/>
        <g id="handG">
          <g id="handCass"><g transform="translate(232 150) scale(.39)"><use href="#cass"/></g><g transform="translate(278 208)"><use href="#reel" transform="scale(.36)"/></g><g transform="translate(322.5 208)"><use href="#reel" transform="scale(.36)"/></g></g>
          <g id="handOnly" stroke="#17121f" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round">
            <path d="M488 196 C540 190 600 210 1200 230" fill="none" stroke="#17121f" stroke-width="30"/>
            <path d="M488 196 C540 190 600 210 1200 230" fill="none" stroke="#ff4a2e" stroke-width="21"/>
            <rect x="452" y="166" width="40" height="64" rx="12" fill="#fbf6ec"/>
            <path d="M462 182 h22 M462 198 h22 M462 214 h22" fill="none" stroke-width="3"/>
            <path d="M386 168 C392 150 430 148 452 166 L456 230 C432 248 396 246 386 228 Z" fill="#fbf6ec"/>
            <path d="M408 190 q8 -2 16 0 M408 202 q8 -2 16 0 M408 214 q8 -2 16 0" fill="none" stroke-width="3"/>
            <path d="M398 162 C384 140 360 134 352 144 C346 154 362 164 380 172" fill="#fbf6ec"/>
            <rect x="346" y="172" width="54" height="19" rx="9.5" fill="#fbf6ec"/>
            <rect x="342" y="191" width="58" height="19" rx="9.5" fill="#fbf6ec"/>
            <rect x="346" y="210" width="54" height="19" rx="9.5" fill="#fbf6ec"/>
          </g>
        </g>
      </svg>`;
}

/** Icon paths used on round buttons. 24x24 viewBox, stroked with currentColor. */
export const ICONS = {
  power: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 12l16-8-6 16-3-7z"/></svg>',
  save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 4v11m-4-4 4 4 4-4M6 19h12"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>',
} as const;
