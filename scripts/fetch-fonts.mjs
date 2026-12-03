// One-off: downloads the Latin subset of the redesign fonts from Google Fonts into src/ui/fonts and
// writes src/ui/fonts/fonts.css with @font-face rules. Self-hosted so the app needs no network for type.
//   node scripts/fetch-fonts.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const api =
  'https://fonts.googleapis.com/css2?family=Anton&family=Patrick+Hand&family=Courier+Prime:wght@400;700&family=Caveat:wght@600&family=Inter:wght@400;500;600&display=swap';
const css = await (await fetch(api, { headers: { 'user-agent': ua } })).text();
mkdirSync('src/ui/fonts', { recursive: true });
const blocks = [...css.matchAll(/\/\* ([\w-]+) \*\/\s*(@font-face \{[^}]*\})/g)].filter((m) => m[1] === 'latin');
let out = '/* Latin subsets of Anton, Patrick Hand, Caveat, Courier Prime and Inter (SIL OFL). Written by scripts/fetch-fonts.mjs. */\n';
for (const [, , face] of blocks) {
  const family = /font-family: '([^']+)'/.exec(face)[1];
  const weight = /font-weight: (\d+)/.exec(face)[1];
  const url = /url\((https:[^)]+\.woff2)\)/.exec(face)[1];
  const file = `${family.toLowerCase().replace(/\s+/g, '-')}-${weight}.woff2`;
  writeFileSync(`src/ui/fonts/${file}`, Buffer.from(await (await fetch(url)).arrayBuffer()));
  out += face.replace(url, `./${file}`).replace(/\n\s*/g, ' ') + '\n';
  console.log(file);
}
writeFileSync('src/ui/fonts/fonts.css', out);
