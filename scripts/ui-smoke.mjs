// Headless-browser smoke test of the redesigned UI: headless Chrome driven over the DevTools protocol,
// no test framework, no dependencies. Start the dev server yourself first:
//
//   npx vite --port 5199 --strictPort
//   node scripts/ui-smoke.mjs [--fast]
//
// It runs at 1280x800 and at 390x844 and checks, with real clicks and the real worker and decoder:
//   /         headline, clothesline with three prints, ENTER to /start, the torch, no sideways scroll
//   /start    the cassette flips A and B and links to the side showing; the player opens /receive
//   /compose  type a letter, Complete folds it into the cassette, send and save icons, a real WAV is
//             saved (RIFF header); on /receive that WAV is uploaded and the letter develops (the chain)
//             and side B: the stamp cassette, ON AIR starts rings and passes
//   /receive  one power button; the demo WAV as a fake microphone: speakers pulse, the hand loads the
//             cassette, the paper prints, the letter fixes, the radio slides out, save appears
// --fast skips the compose to receive upload at 390 px (it takes the length of the track).
//
// Env: CHROME (browser binary), GT_URL (base URL, default http://localhost:5199), GT_CDP_PORT.
// Exits 0 when every check passed, 1 otherwise, and prints one line per check.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const fast = process.argv.includes('--fast');
const base = (process.env.GT_URL ?? 'http://localhost:5199').replace(/\/$/, '');
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = Number(process.env.GT_CDP_PORT ?? 9444);
const demoWavPath = '/src/ui/assets/ghost-tape-demo.wav';
const profile = mkdtempSync(join(tmpdir(), 'gt-ui-smoke-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let width = 0;
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${width}] ${name}${detail ? `  (${detail})` : ''}`);
};
const browser = spawn(
  chrome,
  ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--autoplay-policy=no-user-gesture-required', '--no-first-run', 'about:blank'],
  { stdio: 'ignore' },
);
let socket;
let nextId = 0;
const waiting = new Map();
let consoleErrors = [];
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++nextId;
    waiting.set(id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (reply.result?.exceptionDetails) throw new Error(`page evaluation failed: ${reply.result.exceptionDetails.exception?.description ?? reply.result.exceptionDetails.text}`);
  return reply.result?.result?.value;
};
async function waitFor(expression, timeoutMs, label) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await evaluate(`Boolean(${expression})`)) return true;
    await sleep(100);
  }
  console.log(`      timed out waiting for ${label ?? expression}`);
  return false;
}
/** Loads the route on a fresh page and exposes copy.ts (served by Vite) as window.__copy. */
async function open(path, beforeLoad) {
  consoleErrors = [];
  await send('Page.navigate', { url: 'about:blank' });
  await send('Page.navigate', { url: `${base}${path}` });
  await waitFor(`document.readyState === 'complete' && document.querySelector('h1')`, 15000, 'page load');
  await evaluate(`import('/src/ui/copy.ts').then((m) => { window.__copy = m; return true; })`);
  if (beforeLoad) await evaluate(beforeLoad);
}
const noSideways = async (name) => {
  const w = await evaluate(`({ doc: document.documentElement.scrollWidth, win: innerWidth, main: document.querySelector('.gt-main').scrollWidth })`);
  check(`${name}: no sideways scroll`, w.doc <= w.win && w.main <= w.win, JSON.stringify(w));
};
const noConsoleErrors = (name) => {
  const errors = consoleErrors.filter((e) => !/favicon/i.test(e));
  check(`${name}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
};
const typeInto = (selector, text) =>
  evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
/** The microphone replaced by the demo WAV played through Web Audio, looped with 1 s gaps. */
const fakeMic = `(async () => {
  const ctx = new AudioContext({ sampleRate: 48000 });
  const track = await ctx.decodeAudioData(await (await fetch(${JSON.stringify(demoWavPath)})).arrayBuffer());
  const looped = ctx.createBuffer(1, track.length + ctx.sampleRate, ctx.sampleRate);
  looped.copyToChannel(track.getChannelData(0), 0);
  navigator.mediaDevices.getUserMedia = async () => {
    await ctx.resume();
    const src = ctx.createBufferSource();
    src.buffer = looped;
    src.loop = true;
    const out = ctx.createMediaStreamDestination();
    src.connect(out);
    src.start();
    return out.stream;
  };
  return true;
})()`;

async function scenarioLanding() {
  console.log('-- /');
  await open('/');
  check('landing: one h1', await waitFor(`document.querySelectorAll('h1').length === 1`, 5000));
  check('landing: headline above the line, three prints', await evaluate(`(() => {
    const h = document.querySelector('.headline').getBoundingClientRect(), l = document.querySelector('.line').getBoundingClientRect();
    return h.bottom <= l.top + 2 && document.querySelectorAll('.line .sway').length === 3;
  })()`));
  check('landing: torch overlay present, room dark', await evaluate(`Boolean(document.querySelector('.torch') && !document.querySelector('.gt-shell').classList.contains('lit'))`));
  check('landing: ENTER goes to /start', await evaluate(`document.querySelector('a.enter').getAttribute('href') === '/start'`));
  await noSideways('landing');
  noConsoleErrors('landing');
  await evaluate(`document.querySelector('a.enter').click()`);
  check('landing: ENTER lights the room and opens /start', await waitFor(`location.pathname === '/start' && document.querySelector('.gt-shell').classList.contains('lit')`, 5000));
  check('landing: the torch is gone on the next screen', await waitFor(`!document.querySelector('.torch')`, 3000));
}

async function scenarioStart() {
  console.log('-- /start');
  await open('/start');
  check('start: two objects', await waitFor(`document.querySelectorAll('.pick').length === 2`, 5000));
  check('start: side A first', await evaluate(`document.querySelector('#goMake').getAttribute('href') === '/compose'`));
  check('start: the cassette flips to B and the link follows', await waitFor(`document.querySelector('.flip').classList.contains('b') && document.querySelector('#goMake').getAttribute('href') === '/compose?side=B'`, 6000));
  await noSideways('start');
  noConsoleErrors('start');
  await evaluate(`document.querySelector('#goPlay').click()`);
  check('start: Play a tape opens /receive', await waitFor(`location.pathname === '/receive'`, 5000));
  await open('/start');
  await waitFor(`document.querySelector('.flip').classList.contains('b')`, 6000);
  await evaluate(`document.querySelector('#goMake').click()`);
  check('start: clicking the flipped cassette opens side B', await waitFor(`location.pathname === '/compose' && document.querySelector('.telegram') && !document.querySelector('.telegram').hidden`, 5000));
}

let savedWav = '';
async function scenarioCompose() {
  console.log('-- /compose side A');
  await open('/compose');
  // Capture the file the Save icon makes.
  await evaluate(`(() => { const make = URL.createObjectURL.bind(URL); window.__blobs = []; URL.createObjectURL = (b) => { window.__blobs.push(b); return make(b); }; HTMLAnchorElement.prototype.click = function () { window.__download = this.download; }; return true; })()`);
  check('compose: tabs and a ruled letter with exactly Dear, the letter and the signature (no songs)', await evaluate(`document.querySelectorAll('.tabs button').length === 2 && !document.querySelector('.sheet').hidden && !document.querySelector('.songs-link') && !document.querySelector('.songs') && [...document.querySelectorAll('.sheet input, .sheet textarea')].map((e) => e.className).join() === 'to,body,sign'`));
  check('compose: every line of the letter sits on a rule', await evaluate(`(() => {
    const row = parseFloat(getComputedStyle(document.querySelector('.body')).lineHeight);
    const inputs = [...document.querySelectorAll('.sheet > input, .sheet > textarea')];
    return row === 34 && inputs.every((e) => e.offsetHeight % 34 === 0);
  })()`));
  await noSideways('compose');
  await typeInto('.to', 'Dear Sam,');
  await typeInto('.body', window_letter());
  await typeInto('.sign', '— Angela');
  check('compose: Complete is enabled with a valid letter', await evaluate(`!document.querySelector('.complete').disabled`));
  await evaluate(`document.querySelector('.complete').click()`);
  check('compose: the paper folds', await waitFor(`document.querySelector('.mk').classList.contains('folded') || document.querySelector('.mk').classList.contains('done')`, 2000));
  check('compose: the cassette pops in, red A, "to Sam"', await waitFor(`document.querySelector('.mk').classList.contains('done') && document.querySelector('.cassBig').textContent.includes(window.__copy.make.labelA('Sam'))`, 5000));
  check('compose: exactly two round icons under the cassette', await evaluate(`document.querySelectorAll('.acts .ico').length === 2 && [...document.querySelectorAll('.acts .ico')].every((b) => b.textContent.trim() === '')`));
  check('compose: save becomes available once the real track exists', await waitFor(`!document.querySelector('.acts .ico:last-child').disabled`, 20000, 'encode'));
  await evaluate(`document.querySelector('.acts .ico:last-child').click()`);
  check('compose: Save downloads a WAV', await waitFor(`window.__blobs.length > 0 && /\\.wav$/.test(window.__download ?? '')`, 10000));
  const wav = await evaluate(`(async () => {
    const buf = new Uint8Array(await window.__blobs[0].arrayBuffer());
    let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { riff: String.fromCharCode(...buf.subarray(0, 4)), size: buf.length, b64: btoa(bin) };
  })()`);
  check('compose: the saved file is a RIFF WAV', wav.riff === 'RIFF' && wav.size > 100000, `${wav.size} bytes`);
  savedWav = join(tmpdir(), `gt-smoke-${Date.now()}.wav`);
  writeFileSync(savedWav, Buffer.from(wav.b64, 'base64'));
  check('compose: ON AIR is only on side B', await evaluate(`document.querySelector('.onair').hidden`));
  noConsoleErrors('compose A');

  console.log('-- /compose side B');
  await open('/compose?side=B');
  check('compose B: the telegram, 140 characters', await evaluate(`!document.querySelector('.telegram').hidden && document.querySelector('.msg').maxLength === 140`));
  await typeInto('.msg', 'Shelter open at Sayles Hall. Water and blankets until 10 pm.');
  await evaluate(`document.querySelector('.complete').click()`);
  check('compose B: black B cassette with the stamp and ON AIR', await waitFor(`document.querySelector('.mk').classList.contains('done') && document.querySelector('.cassBig').textContent.includes(window.__copy.make.stamp) && !document.querySelector('.onair').hidden`, 5000));
  check('compose B: save becomes available', await waitFor(`!document.querySelector('.acts .ico:last-child').disabled`, 20000, 'encode'));
  await evaluate(`document.querySelector('.onair').click()`);
  check('compose B: ON AIR starts the rings', await waitFor(`document.querySelector('.mk').classList.contains('airing')`, 5000));
  await evaluate(`document.querySelector('.onair').click()`);
  check('compose B: pressing again stops it', await waitFor(`!document.querySelector('.mk').classList.contains('airing')`, 3000));
  noConsoleErrors('compose B');
}
const window_letter = () => 'Hello from the static. I made you this tape on the last night of October.';

async function scenarioReceive() {
  console.log('-- /receive (fake microphone)');
  await open('/receive', fakeMic);
  check('receive: one power button and an icon-only file opener', await evaluate(`(() => { const b = [...document.querySelectorAll('.gt-receive button')].filter((x) => !x.hidden); return b.length === 2 && b.every((x) => x.textContent === ''); })()`));
  await noSideways('receive');
  check('receive: the power button breathes and a ring spreads out until it is pressed', await evaluate(`(() => { const p = document.querySelector('.power'); return getComputedStyle(p).animationName === 'power-breathe' && getComputedStyle(p, '::after').animationName === 'power-ring'; })()`));
  await evaluate(`document.querySelector('.power').click()`);
  check('receive: pressed, the power button is green and still', await waitFor(`(() => { const p = document.querySelector('.power'); return document.querySelector('.pw').classList.contains('on') && getComputedStyle(p).animationName === 'none' && getComputedStyle(p, '::after').animationName === 'none'; })()`, 5000));
  check('receive: power turns green (listening)', await waitFor(`document.querySelector('.pw').classList.contains('on')`, 5000));
  check('receive: signal-detected pulses the speakers', await waitFor(`document.querySelector('.pw').classList.contains('signal')`, 15000));
  check('receive: the hand loads the cassette at the header', await waitFor(`document.querySelector('.pw').classList.contains('loaded')`, 15000));
  check('receive: the paper prints and pushes the radio down', await waitFor(`document.querySelector('.pw').classList.contains('printing') && document.querySelector('.letter').getBoundingClientRect().height > 0`, 15000));
  check('receive: only "Developing" is shown while it prints, never "not developed"', await evaluate(`(() => { const t = document.querySelector('.pw .status').textContent; return t === window.__copy.darkroom.developing && !/not\\s+(yet\\s+)?developed/i.test(document.body.textContent); })()`));
  check('receive: the letter fixes, warm light, text verified', await waitFor(`document.querySelector('.pw').classList.contains('fixed') && document.querySelector('.final').textContent.includes(window.__copy.demoTape.letter)`, 40000, 'complete'));
  check('receive: the radio slides out and save appears', await waitFor(`document.querySelector('.pw').classList.contains('gone') && document.querySelector('.radio').hidden && !document.querySelector('.save').hidden`, 10000));
  // The letter and its save button move to the middle of the screen (0.9 s), the button fades in after (1.2 s + 0.5 s).
  await waitFor(`getComputedStyle(document.querySelector('.save')).opacity === '1'`, 6000, 'save fade-in');
  const where = await evaluate(`(() => { const l = document.querySelector('.letter').getBoundingClientRect(), s = document.querySelector('.save').getBoundingClientRect(); return { cy: (l.top + s.bottom) / 2, cx: (l.left + l.right) / 2, sx: (s.left + s.right) / 2, h: innerHeight, w: innerWidth, top: l.top, bottom: s.bottom, scale: getComputedStyle(document.querySelector('.pw')).transform }; })()`);
  const centred = Math.abs(where.cy - where.h / 2) <= 8 && Math.abs(where.cx - where.w / 2) <= 4;
  const tall = where.bottom - where.top > where.h - 2 * 80;
  check('receive: the finished letter and its button are centred in the viewport (or top-aligned when taller than the screen)', centred || tall, JSON.stringify(where));
  check('receive: the save button is centred directly under the letter', Math.abs(where.sx - where.cx) <= 1, `${where.sx} vs ${where.cx}`);
  await noSideways('receive developed');
  noConsoleErrors('receive');
}

async function scenarioChain() {
  console.log('-- compose to receive: the saved WAV is uploaded');
  await open('/receive');
  const root = await send('DOM.getDocument', { depth: 1 });
  const input = await send('DOM.querySelector', { nodeId: root.result.root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { files: [savedWav], nodeId: input.result.nodeId });
  check('chain: the letter composed here develops from its own audio', await waitFor(`document.querySelector('.pw').classList.contains('fixed') && document.querySelector('.final').textContent.includes('Hello from the static')`, 60000, 'develop'));
  check('chain: the signature and name came through', await evaluate(`document.querySelector('.final').textContent.includes('Dear Sam,') && document.querySelector('.final').textContent.includes('Angela')`));
  check('chain: the paper holds only Dear, the letter and the signature', await evaluate(`[...document.querySelectorAll('.final p')].map((p) => p.className).join() === 'to,l,fr' && !document.querySelector('.final .sg')`));
  // The real text shows only after the fixing moment; measure then, not while the glyphs still fade out.
  await waitFor(`!document.querySelector('.final').hidden && document.querySelector('.final').getBoundingClientRect().height > 0`, 10000, 'revealed text');
  const gap = await evaluate(`(() => { const lin = document.querySelector('.lin').getBoundingClientRect(); const last = [...document.querySelectorAll('.final p')].at(-1).getBoundingClientRect(); return Math.round(lin.bottom - last.bottom); })()`);
  check('chain: no blank gap under the signature on the paper', gap <= 34, `${gap}px, the paper's own padding is 34px`);
  // Save as image: the PNG the button makes, measured in the page.
  await evaluate(`(() => { const make = URL.createObjectURL.bind(URL); window.__png = undefined; URL.createObjectURL = (b) => { window.__png = b; return make(b); }; HTMLAnchorElement.prototype.click = function () { window.__pngName = this.download; }; return true; })()`);
  await evaluate(`document.querySelector('.save').click()`);
  check('chain: Save as image makes a PNG', await waitFor(`window.__png && window.__png.type === 'image/png' && /\\.png$/.test(window.__pngName ?? '')`, 10000));
  const png = await evaluate(`(async () => {
    const bmp = await createImageBitmap(window.__png);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let first = -1, last = -1;
    for (let y = 0; y < c.height; y++) {
      let dark = false;
      for (let px = 0; px < c.width; px++) { const i = (y * c.width + px) * 4; if (d[i] + d[i + 1] + d[i + 2] < 270) { dark = true; break; } }
      if (dark) { if (first < 0) first = y; last = y; }
    }
    return { w: c.width, h: c.height, top: first / 2, bottom: (c.height - 1 - last) / 2 };
  })()`);
  check('chain: the saved image ends on the signature, no blank gap', png.top > 0 && png.bottom < 51, `top ${png.top}px, bottom ${png.bottom}px (a blank row would add 34px), ${png.w}x${png.h}`);
  noConsoleErrors('chain');
  console.log('-- a text file is not audio');
  await open('/receive');
  const txt = join(tmpdir(), `gt-smoke-${Date.now()}.txt`);
  writeFileSync(txt, 'not audio');
  const root2 = await send('DOM.getDocument', { depth: 1 });
  const input2 = await send('DOM.querySelector', { nodeId: root2.result.root.nodeId, selector: 'input[type=file]' });
  await send('DOM.setFileInputFiles', { files: [txt], nodeId: input2.result.nodeId });
  check('receive: an unreadable file is reported', await waitFor(`!document.querySelector('.radio-msg').hidden && document.querySelector('.radio-msg').textContent === window.__copy.receive.fileUnreadable`, 10000));
  rmSync(txt, { force: true });
}

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try {
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
    } catch {
      // Chrome is still starting
    }
  }
  if (!target) throw new Error('Chrome did not start');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => ((socket.onopen = r), (socket.onerror = j)));
  socket.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && waiting.has(msg.id)) waiting.get(msg.id)(msg);
    if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('DOM.enable');
  for (const [w, h] of [
    [1280, 800],
    [390, 844],
  ]) {
    width = w;
    console.log(`\n=== ${w}x${h} ===`);
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 });
    await scenarioLanding();
    await scenarioStart();
    await scenarioCompose();
    await scenarioReceive();
    if (w === 1280 || !fast) await scenarioChain();
  }
} catch (error) {
  check('script ran to the end', false, error instanceof Error ? error.message : String(error));
} finally {
  socket?.close();
  browser.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
  if (savedWav) rmSync(savedWav, { force: true });
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exitCode = failed.length === 0 && results.length > 0 ? 0 : 1;
