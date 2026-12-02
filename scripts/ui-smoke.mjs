// Headless-browser smoke test of the real UI (not the old dev harness): headless Chrome driven
// over the DevTools protocol, no test framework, no dependencies. It starts nothing but Chrome;
// start the dev server yourself first:
//
//   npx vite --port 5199 --strictPort
//   node scripts/ui-smoke.mjs [routePath] [--fast]
//
// Route `/` (home) runs four scenarios:
//   A. mount: h1, nav, Darkroom, demo control present; no uncaught console errors
//   D. direct: "Decode the demo file instead" is offered on first load; one click (no microphone
//      request, no explanation panel) develops the demo via Skip
//   B. file path: microphone denied, "Decode the demo file instead" develops the demo through
//      the real decoder (once with Skip, once paced at 1x unless --fast), the letter text from
//      copy.ts appears and the Fixing moment finishes
//   C. listen path: getUserMedia is replaced by the served demo WAV (as scripts/browser-smoke.mjs
//      does), the page plays and listens, and the Darkroom reaches `complete`
// Route `/receive` runs scenario A's generic checks plus a real file upload (the file input is set
// with DOM.setFileInputFiles): a text file must give "could not be read as audio", the demo WAV
// must develop to the final state with the letter in the DOM (paced at 1x, or via Skip with --fast).
// Route `/compose` runs scenario A's generic checks plus the Composer: labelled inputs, typing the
// demo tape with real input events (Input.insertText), the live duration from the real encoder in
// the worker, REC enabled, an emoji highlighted with REC disabled, and no draft in localStorage
// until the consent checkbox is used (then deleted again on withdrawal). Then (task 5.4) a real
// click on REC: the Cassette spins and later stops, "Download audio" shows seconds and MB, the saved
// WAV blob is captured, checked (44-byte header, mono 16-bit, shown size equals real size) and
// uploaded on /receive, where the same letter must develop (compose -> audio -> receive).
// Other routes only get scenario A's generic checks (h1, nav, no console errors).
//
// Env: CHROME (browser binary), GT_URL (base URL, default http://localhost:5199), GT_CDP_PORT.
// Exits 0 when every check passed, 1 otherwise, and prints one line per check.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jsQR from 'jsqr';

const args = process.argv.slice(2);
const fast = args.includes('--fast');
const routePath = args.find((a) => a.startsWith('/')) ?? '/';
const base = (process.env.GT_URL ?? 'http://localhost:5199').replace(/\/$/, '');
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = Number(process.env.GT_CDP_PORT ?? 9444);
const demoWavPath = '/src/ui/assets/ghost-tape-demo.wav';
const profile = mkdtempSync(join(tmpdir(), 'gt-ui-smoke-'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The Tape link the compose scenario produced with a real click on "Send a link". */
let composedLink = '';
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
};

const browser = spawn(
  chrome,
  ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--window-size=420,900', 'about:blank'],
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

const buttonState = (label) =>
  `(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === ${label}); return b ? { hidden: b.hidden, disabled: b.disabled } : null; })()`;
const clickButton = (label) =>
  evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === ${label}); b?.click(); return Boolean(b); })()`);
const waitButtonEnabled = (label, ms) =>
  waitFor(`(() => { const s = ${buttonState(label)}; return s && !s.hidden && !s.disabled; })()`, ms, `button ${label}`);

const developed = `(() => {
  const dr = document.querySelector('.gt-dr');
  const paper = document.querySelector('.gt-dr-paper');
  return Boolean(dr && paper && paper.dataset.revealed === 'true' && dr.textContent.includes(window.__copy.demoTape.letter) && dr.textContent.includes(window.__copy.darkroom.developed));
})()`;

function noConsoleErrors(name) {
  const errors = consoleErrors.filter((e) => !/favicon/i.test(e));
  check(name, errors.length === 0, errors.slice(0, 3).join(' | '));
}

async function scenarioMount(isHome) {
  console.log(`-- mount ${routePath}`);
  await open(routePath);
  check('h1 present', await waitFor(`document.querySelectorAll('h1').length === 1`, 5000));
  check('nav present', await evaluate(`Boolean(document.querySelector('nav a[href="/receive"]') && document.querySelector('nav a[href="/compose"]'))`));
  if (isHome) {
    check('Darkroom mounted', await waitFor(`document.querySelector('.gt-dr')`, 2000));
    check('empty tray shown', await evaluate(`document.body.textContent.includes(window.__copy.darkroom.waiting)`));
    check('demo card titled', await evaluate(`document.body.textContent.includes(window.__copy.demoTape.title)`));
    check('demo control present', await evaluate(`[...document.querySelectorAll('button')].some((b) => b.textContent === window.__copy.home.demoPrompt && !b.hidden)`));
    check('file link present from first load', await evaluate(`[...document.querySelectorAll('button')].some((b) => b.textContent === window.__copy.actions.decodeDemoFile && !b.hidden)`));
  }
  await sleep(500);
  noConsoleErrors('no console errors on mount');
}

/** Microphone denied, so the file path is the way in. */
const denyMic = `navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied by smoke test', 'NotAllowedError'))`;

/** The secondary link works on first load: no microphone request, no explanation panel [R1.1, R1.5]. */
async function scenarioDirect() {
  console.log('-- direct click on the file link (first load)');
  await open('/', `window.__gum = 0; const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (c) => { window.__gum += 1; return g(c); }`);
  check('file link offered on first load', await waitButtonEnabled('window.__copy.actions.decodeDemoFile', 5000));
  check('file link is secondary', await evaluate(`[...document.querySelectorAll('button')].find((b) => b.textContent === window.__copy.actions.decodeDemoFile).classList.contains('gt-home-secondary')`));
  const started = Date.now();
  await clickButton('window.__copy.actions.decodeDemoFile');
  check('Skip offered', await waitButtonEnabledOrVisible('window.__copy.actions.skip', 5000));
  check('no explanation panel and no microphone request', await evaluate(`document.querySelector('.gt-home-panel').hidden && window.__gum === 0`));
  await clickButton('window.__copy.actions.skip');
  check('demo develops to the final state (direct)', await waitFor(developed, 30000, 'developed letter'), `${((Date.now() - started) / 1000).toFixed(1)} s`);
  check('no replay control after complete (direct)', await evaluate(`[window.__copy.home.demoPrompt, window.__copy.actions.decodeDemoFile].every((l) => [...document.querySelectorAll('button')].filter((b) => b.textContent === l).every((b) => b.hidden))`));
  noConsoleErrors('no console errors (direct)');
}

async function scenarioFile(mode) {
  console.log(`-- file path (${mode})`);
  await open('/', denyMic);
  await clickButton('window.__copy.home.demoPrompt');
  await clickButton('window.__copy.permission.confirm');
  check('denied message shown', await waitFor(`document.body.textContent.includes(window.__copy.micErrors.denied)`, 5000));
  check('file path offered', await waitButtonEnabled('window.__copy.actions.decodeDemoFile', 5000));
  const started = Date.now();
  await clickButton('window.__copy.actions.decodeDemoFile');
  if (mode === 'skip') {
    check('Skip offered', await waitButtonEnabledOrVisible('window.__copy.actions.skip', 5000));
    await clickButton('window.__copy.actions.skip');
  }
  const done = await waitFor(developed, mode === 'skip' ? 30000 : 60000, 'developed letter');
  check(`demo develops to the final state (${mode})`, done, `${((Date.now() - started) / 1000).toFixed(1)} s`);
  check('Fixing moment finished', await evaluate(`document.querySelector('.gt-dr-paper').dataset.revealed === 'true' && document.querySelector('.gt-dr-status').textContent === window.__copy.darkroom.developed`));
  check('call to action links to Compose', await evaluate(`(() => { const c = document.querySelector('.gt-home-cta'); return Boolean(c && !c.hidden && c.textContent.includes(window.__copy.home.callToAction) && c.querySelector('a').getAttribute('href') === '/compose'); })()`));
  check('no replay control after complete', await evaluate(`[window.__copy.home.demoPrompt, window.__copy.actions.playAgain, window.__copy.actions.decodeDemoFile, window.__copy.actions.skip].every((l) => [...document.querySelectorAll('button')].filter((b) => b.textContent === l).every((b) => b.hidden))`));
  noConsoleErrors(`no console errors (${mode})`);
}

const waitButtonEnabledOrVisible = (label, ms) =>
  waitFor(`(() => { const s = ${buttonState(label)}; return s && !s.hidden; })()`, ms, `button ${label}`);

// The microphone becomes the demo WAV, looped with 1 s of silence, through Web Audio into a MediaStream.
// Shared by the `/` Listen scenario and the player's "Open it here" scenarios (the demo tape is the
// tape those links carry, so the microphone hears the letter the link promises).
const fakeMic = `(async () => {
    const ctx = new AudioContext({ sampleRate: 48000 });
    const data = await (await fetch(${JSON.stringify(demoWavPath)})).arrayBuffer();
    const track = await ctx.decodeAudioData(data);
    const looped = ctx.createBuffer(1, track.length + ctx.sampleRate, ctx.sampleRate);
    looped.copyToChannel(track.getChannelData(0), 0);
    window.__constraints = null;
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.__constraints = constraints;
      await ctx.resume();
      const src = ctx.createBufferSource();
      src.buffer = looped;
      src.loop = true;
      const out = ctx.createMediaStreamDestination();
      src.connect(out);
      src.start();
      window.__fakeTracks = out.stream.getAudioTracks();
      return out.stream;
    };
    return true;
  })()`;

async function scenarioListen() {
  console.log('-- listen path (fake microphone)');
  await open('/', fakeMic);
  await clickButton('window.__copy.home.demoPrompt');
  check('explanation shown before the microphone is asked', await evaluate(`document.body.textContent.includes(window.__copy.permission.explanation) && window.__constraints === null`));
  await clickButton('window.__copy.permission.confirm');
  const done = await waitFor(developed, 60000, 'developed letter from the microphone');
  check('Listen path reaches complete', done);
  const audio = await evaluate(`window.__constraints && window.__constraints.audio`);
  check('microphone requested with processing off', Boolean(audio) && audio.echoCancellation === false && audio.noiseSuppression === false && audio.autoGainControl === false);
  noConsoleErrors('no console errors (listen)');
}

/** Chooses a real file in the page's file input through the DevTools protocol (fires `change`). */
async function chooseFileInPage(filePath) {
  const { result: doc } = await send('DOM.getDocument', { depth: 0 });
  const { result: found } = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type="file"]' });
  if (!found.nodeId) throw new Error('no file input on the page');
  await send('DOM.setFileInputFiles', { nodeId: found.nodeId, files: [filePath] });
}

async function scenarioReceive() {
  console.log('-- receive page: real file upload');
  await open('/receive');
  check('Listen and Upload offered together', await evaluate(`[window.__copy.actions.listen, window.__copy.actions.upload].every((l) => [...document.querySelectorAll('button')].some((b) => b.textContent === l && !b.hidden))`));
  check('Darkroom mounted', await waitFor(`document.querySelector('.gt-dr')`, 2000));

  // A text file is not audio: the browser cannot decode it.
  const notAudio = join(profile, 'notes.txt');
  writeFileSync(notAudio, 'this is not audio\n');
  await chooseFileInPage(notAudio);
  check('non-audio file gives the "could not be read as audio" message', await waitFor(`document.querySelector('.gt-receive-message')?.textContent.includes('could not be read as audio')`, 10000));
  check('message comes from copy.ts', await evaluate(`document.querySelector('.gt-receive-message').textContent === window.__copy.receive.fileUnreadable`));
  check('both ways in still offered after the error', await evaluate(`[window.__copy.actions.listen, window.__copy.actions.upload].every((l) => [...document.querySelectorAll('button')].some((b) => b.textContent === l && !b.hidden && !b.disabled))`));
  noConsoleErrors('no console errors (non-audio file)');

  // The demo track, uploaded for real: decodeAudioData at 48000 Hz, worker decoder, paced feed.
  const started = Date.now();
  await chooseFileInPage(join(process.cwd(), demoWavPath.slice(1)));
  check('message cleared when the next file starts', await waitFor(`document.querySelector('.gt-receive-message').hidden`, 5000));
  if (fast) {
    check('Skip offered while the file is paced', await waitButtonEnabledOrVisible('window.__copy.actions.skip', 15000));
    await clickButton('window.__copy.actions.skip');
  }
  const done = await waitFor(developed, fast ? 30000 : 60000, 'developed letter from the uploaded file');
  check(`uploaded demo develops to the final state${fast ? ' (Skip)' : ' (paced)'}`, done, `${((Date.now() - started) / 1000).toFixed(1)} s`);
  check('letter text is in the DOM', await evaluate(`document.body.textContent.includes(window.__copy.demoTape.letter)`));
  check('no "no ghost track" message after a good file', await evaluate(`!document.body.textContent.includes(window.__copy.notices.noGhostTrack)`));
  check('Skip gone after the feed', await evaluate(`[...document.querySelectorAll('button')].filter((b) => b.textContent === window.__copy.actions.skip).every((b) => b.hidden)`));
  await waitButtonEnabled('window.__copy.actions.startOver', 5000);
  await clickButton('window.__copy.actions.startOver');
  // Scoped to the Darkroom: the shell's live region keeps the announced letter for a while by design.
  const emptied = await waitFor(`(() => { const t = document.querySelector('.gt-dr').textContent; return t.includes(window.__copy.darkroom.waiting) && !t.includes(window.__copy.demoTape.letter); })()`, 3000);
  check('Start over empties the tray', emptied);
  noConsoleErrors('no console errors (receive)');
}

/** Real keyboard-level input: focus the field, optionally select its text, insert text (fires beforeinput and input). */
async function typeInto(name, text, replace = false) {
  const found = await evaluate(`(() => { const f = document.querySelector('[name="${name}"]'); if (!f) return false; f.focus(); ${replace ? 'f.select();' : 'f.setSelectionRange(f.value.length, f.value.length);'} return document.activeElement === f; })()`);
  if (!found) throw new Error(`cannot focus field ${name}`);
  await send('Input.insertText', { text });
}

/** A real mouse click (pressed and released at the element's centre), not element.click(). */
async function realClick(label) {
  const point = await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent === ${label});
    if (!b) return null;
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  if (!point) throw new Error(`no button ${label}`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  return point;
}

/**
 * Task 5.4, on the page that already holds the typed demo tape: REC with a real click spins the
 * Cassette and later stops it; Download audio shows length and size, saves a WAV (the blob handed
 * to the browser is captured), and that WAV is uploaded on /receive where the same letter develops.
 */
async function scenarioRecAndDownload(tape) {
  console.log('-- compose page: REC, cassette, Download audio, then the WAV on /receive');
  await send('Browser.setDownloadBehavior', { behavior: 'deny' }); // no stray files; the blob is captured in the page
  await evaluate(`(() => {
    window.__blobs = [];
    const original = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => { window.__blobs.push(blob); return original(blob); };
    return true;
  })()`);
  check('sending options hidden before REC', await evaluate(`document.querySelector('.gt-send-options').hidden`));
  const key = await realClick('window.__copy.rec.key');
  check('REC key is at least 56 px in its smaller dimension', Math.min(key.w, key.h) >= 56, `${key.w} x ${key.h}`);
  const spinStart = Date.now();
  const spun = await waitFor(`document.querySelector('.gt-cassette').classList.contains('gt-cassette--spin')`, 1500, 'cassette spin class');
  check('cassette spins after a real click', spun, `${Date.now() - spinStart} ms`);
  check('"recording" text shown while it spins', await evaluate(`document.querySelector('.gt-rec-status').textContent === window.__copy.rec.recording`));
  check('Download audio appears once generation succeeded', await waitFor(`(() => { const o = document.querySelector('.gt-send-options'); return !o.hidden && [...o.querySelectorAll('button')].some((b) => b.textContent === window.__copy.send.download && !b.disabled); })()`, 15000, 'Download audio'));
  check('sending options container shown', await evaluate(`!document.querySelector('.gt-send-options').hidden && Boolean(document.querySelector('.gt-send-slot'))`));
  const facts = await evaluate(`({ length: document.querySelector('.gt-file-length')?.textContent ?? '', size: document.querySelector('.gt-file-size')?.textContent ?? '' })`);
  check('length in seconds and size in MB shown before the download', /^\d+\.\d s long$/.test(facts.length) && /^\d+\.\d MB$/.test(facts.size), `${facts.length}, ${facts.size}`);
  // Playback may not exist in headless Chrome; either way the cassette must stop and "done" must show.
  const stopped = await waitFor(`!document.querySelector('.gt-cassette').classList.contains('gt-cassette--spin')`, 40000, 'cassette to stop');
  check('cassette stops later', stopped);
  check('"done" text shown after it stops', await evaluate(`document.querySelector('.gt-rec-status').textContent === window.__copy.rec.done`));
  check('content unchanged by REC', await evaluate(`document.querySelector('[name="title"]').value === ${JSON.stringify(tape.title)} && document.querySelector('[name="letter"]').value === ${JSON.stringify(tape.letter)}`));

  await realClick('window.__copy.send.download');
  check('the browser was handed one file', await waitFor(`window.__blobs.length === 1`, 5000, 'a saved blob'));
  const info = await evaluate(`(async () => {
    const blob = window.__blobs[0];
    const data = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
    return { type: blob.type, base64: data };
  })()`);
  const wav = Buffer.from(info.base64, 'base64');
  const rate = wav.readUInt32LE(24);
  check('file is a WAV with a 44-byte header and no extra chunks', wav.toString('ascii', 0, 4) === 'RIFF' && wav.toString('ascii', 36, 40) === 'data' && wav.readUInt32LE(40) === wav.length - 44, `${wav.length} bytes at ${rate} Hz`);
  check('mono 16-bit PCM', wav.readUInt16LE(20) === 1 && wav.readUInt16LE(22) === 1 && wav.readUInt16LE(34) === 16);
  check('blob type is audio/wav', info.type === 'audio/wav');
  const seconds = ((wav.length - 44) / 2 / rate).toFixed(1);
  const megabytes = (wav.length / 1_000_000).toFixed(1);
  check('shown length and size equal the real file', facts.length === `${seconds} s long` && facts.size === `${megabytes} MB`, `${seconds} s, ${megabytes} MB`);
  check('no download error shown', await evaluate(`document.querySelector('.gt-download-error').hidden`));

  await scenarioSendLink(tape);

  // The file this page just made, uploaded on /receive.
  const wavPath = join(profile, 'composed.wav');
  writeFileSync(wavPath, wav);
  await open('/receive');
  const started = Date.now();
  await chooseFileInPage(wavPath);
  if (fast) {
    check('Skip offered while the composed file is paced', await waitButtonEnabledOrVisible('window.__copy.actions.skip', 15000));
    await clickButton('window.__copy.actions.skip');
  }
  const done = await waitFor(developed, fast ? 30000 : 60000, 'developed letter from the composed WAV');
  check(`composed WAV develops the same letter on /receive${fast ? ' (Skip)' : ' (paced)'}`, done, `${((Date.now() - started) / 1000).toFixed(1)} s`);
  check('title and from are on the developed card', await evaluate(`(() => { const t = document.querySelector('.gt-dr').textContent; return t.includes(${JSON.stringify(tape.title)}) && t.includes(${JSON.stringify(tape.from)}); })()`));
  noConsoleErrors('no console errors (compose to receive)');
}

/**
 * Task 5.5, after REC on the same page: "Send a link" shows a Tape link of the page origin,
 * `/play#1...`, as selectable text; its fragment decodes (with the page's own decodeFragment) to the
 * typed tape; "Copy link" ends in the confirmation or, if the browser refuses, the failure message.
 */
async function scenarioSendLink(tape) {
  console.log('-- compose page: Send a link, selectable text, fragment decodes, Copy link');
  const origin = new URL(base).origin;
  await send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  check('Send a link offered once generation succeeded', await waitButtonEnabled('window.__copy.send.sendLink', 5000));
  check('link not shown before the choice', await evaluate(`document.querySelector('.gt-link-text')?.hidden !== false`));
  await realClick('window.__copy.send.sendLink');
  const link = await evaluate(`(() => { const t = document.querySelector('.gt-link-text'); return t && !t.hidden ? t.textContent : ''; })()`);
  composedLink = link;
  check('link starts with page origin + /play#1', link.startsWith(`${origin}/play#1`), link.slice(0, 40));
  check('link is under 2000 characters', link.length > 0 && link.length < 2000, `${link.length}`);
  check('link text is selectable', await evaluate(`getComputedStyle(document.querySelector('.gt-link-text')).userSelect !== 'none'`));
  const decoded = await evaluate(`import('/src/ui/fragment.ts').then((m) => m.decodeFragment(new URL(${JSON.stringify(link)}).hash))`);
  check(
    'fragment decodes to the typed tape',
    decoded?.ok === true && decoded.value.title === tape.title && decoded.value.from === tape.from && decoded.value.to === tape.to && decoded.value.letter === tape.letter && decoded.value.tracks[0] === tape.track,
  );
  check('Share offered exactly when navigator.share exists', await evaluate(`[...document.querySelectorAll('button')].some((b) => b.textContent === window.__copy.send.share) === (typeof navigator.share === 'function')`));
  await realClick('window.__copy.send.copyLink');
  const outcome = await waitFor(`!document.querySelector('.gt-link-confirmation').hidden || !document.querySelector('.gt-link-failure').hidden`, 3000, 'copy outcome');
  const copied = await evaluate(`!document.querySelector('.gt-link-confirmation').hidden`);
  const failed = await evaluate(`!document.querySelector('.gt-link-failure').hidden`);
  check('Copy link ends in a confirmation or a handled failure', outcome && copied !== failed, copied ? 'copied' : 'clipboard refused');
  if (copied) {
    check('confirmation text', await evaluate(`document.querySelector('.gt-link-confirmation').textContent === window.__copy.send.linkCopied`));
    const clip = await evaluate(`navigator.clipboard.readText().catch(() => null)`);
    check('clipboard holds the link', clip === null || clip === link, clip === null ? 'read not permitted' : '');
  } else {
    check('failure message shown with the link still visible', await evaluate(`document.querySelector('.gt-link-failure').textContent === window.__copy.send.clipboardFailed && !document.querySelector('.gt-link-text').hidden`));
  }
  noConsoleErrors('no console errors (send a link)');
}

async function scenarioCompose() {
  console.log('-- compose page: type a tape, duration, REC, unsupported character, no draft without consent');
  await open('/compose');
  check('every input and textarea has an associated label', await evaluate(`(() => { const c = [...document.querySelectorAll('.gt-compose-view input, .gt-compose-view textarea')]; return c.length >= 6 && c.every((x) => { const l = document.querySelector('label[for="' + x.id + '"]'); return l && l.textContent.length > 0; }); })()`));
  check('REC key present and disabled while the card is empty', await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === window.__copy.rec.key); return Boolean(b && b.disabled); })()`));
  check('no duration shown before there is a tape', await evaluate(`document.querySelector('.gt-duration').hidden`));

  const tape = await evaluate(`({ title: window.__copy.demoTape.title, from: window.__copy.demoTape.from, to: window.__copy.demoTape.to, track: window.__copy.demoTape.tracks[0], letter: window.__copy.demoTape.letter })`);
  await typeInto('title', tape.title);
  await typeInto('from', tape.from);
  await typeInto('to', tape.to);
  await clickButton('window.__copy.compose.addTrack');
  check('Add track moves focus to the new track field', await evaluate(`document.activeElement && document.activeElement.name === 'tracks[0]'`));
  await send('Input.insertText', { text: tape.track });
  await clickButton('window.__copy.compose.flipToBack');
  check('Flip shows the letter field', await evaluate(`!document.querySelector('[name="letter"]').closest('.gt-jcard-slot').hidden`));
  await typeInto('letter', tape.letter);
  await clickButton('window.__copy.compose.flipToFront');
  check('values survive Flip', await evaluate(`document.querySelector('[name="title"]').value === ${JSON.stringify(tape.title)} && document.querySelector('[name="letter"]').value === ${JSON.stringify(tape.letter)}`));

  const t0 = Date.now();
  const shown = await waitFor(`(() => { const d = document.querySelector('.gt-duration'); return !d.hidden && /^This tape is \\d+ seconds? long$/.test(d.textContent); })()`, 8000, 'duration text');
  check('duration text appears from the real encoder', shown, `${((Date.now() - t0) / 1000).toFixed(1)} s, "${await evaluate(`document.querySelector('.gt-duration').textContent`)}"`);
  check('duration text comes from copy.ts', await evaluate(`(() => { const n = Math.round(Number(document.querySelector('.gt-duration').textContent.match(/\\d+/)[0])); return document.querySelector('.gt-duration').textContent === window.__copy.compose.tapeLength(n); })()`));
  check('cassette tape pack drawn', await evaluate(`Number(document.querySelector('.gt-cassette-pack').getAttribute('r')) > 0`));
  check('REC becomes enabled', await evaluate(`[...document.querySelectorAll('button')].find((x) => x.textContent === window.__copy.rec.key).disabled === false`));

  // An emoji is outside the charset: highlighted, quoted, kept, and REC is disabled.
  const smile = String.fromCodePoint(0x1f600);
  await typeInto('title', smile);
  check('unsupported character is kept in the field', await evaluate(`document.querySelector('[name="title"]').value.endsWith(${JSON.stringify(smile)})`));
  check('unsupported character is highlighted on the card', await evaluate(`document.querySelector('[name="title"]').closest('.gt-field').querySelector('.gt-mirror mark')?.textContent === ${JSON.stringify(smile)}`));
  check('hint quotes the character', await evaluate(`document.querySelector('[name="title"]').closest('.gt-field').querySelector('.gt-msg-error')?.textContent === window.__copy.validation.unsupportedCharQuoted(window.__copy.compose.title, ${JSON.stringify(smile)}, 1)`));
  check('REC is disabled while the error stands', await evaluate(`[...document.querySelectorAll('button')].find((x) => x.textContent === window.__copy.rec.key).disabled === true`));
  check('the old duration is marked out of date', await waitFor(`document.querySelector('.gt-duration').classList.contains('gt-duration--outdated')`, 2000));
  await typeInto('title', tape.title, true);
  check('REC is enabled again after the fix', await waitFor(`[...document.querySelectorAll('button')].find((x) => x.textContent === window.__copy.rec.key).disabled === false`, 2000));
  check('duration is current again', await waitFor(`!document.querySelector('.gt-duration').classList.contains('gt-duration--outdated')`, 8000));

  check('no draft in localStorage without consent', await evaluate(`localStorage.length === 0`));
  await evaluate(`document.querySelector('input[type="checkbox"]').click()`);
  check('consent writes the draft', await waitFor(`localStorage.getItem('gt.draft.v1') && localStorage.getItem('gt.draftConsent') === '1'`, 3000));
  await evaluate(`document.querySelector('input[type="checkbox"]').click()`);
  check('withdrawing deletes it and confirms', (await evaluate(`localStorage.length === 0`)) && (await evaluate(`document.body.textContent.includes(window.__copy.compose.draftDeleted)`)));
  check('one horizontal-scroll check at 420 px: none', await evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
  noConsoleErrors('no console errors (compose)');
  await scenarioRecAndDownload(tape);
  // The whole chain: the link the Composer just made, opened on the player.
  if (composedLink) await playFromLink('compose to link to player', new URL(composedLink).pathname + new URL(composedLink).hash, tape);
  else check('compose produced a link to open on the player', false);
}

/**
 * Task 6.2: a Tape link opened on /play. The envelope shows title and from only, the fragment is
 * gone from the address bar, the QR decodes (jsqr, an independent decoder) to the Receive URL, the
 * controls wake up after the real encoder ran in the worker, "Play the tape" never asks for the
 * microphone, and "Open it here" (fake microphone = demo WAV, the same tape) develops the letter.
 */
async function playFromLink(name, linkPath, tape) {
  console.log(`-- player: ${name}`);
  const origin = new URL(base).origin;
  await open(linkPath, `window.__gum = 0; const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (c) => { window.__gum += 1; return g(c); }`);
  check('envelope shows the title', await waitFor(`document.querySelector('.gt-player-title')?.textContent === ${JSON.stringify(tape.title)}`, 5000));
  check('envelope shows from', await evaluate(`document.querySelector('.gt-player-from').textContent.includes(${JSON.stringify(tape.from)})`));
  check('letter and tracks are not in the DOM before complete', await evaluate(`(() => { const t = document.body.textContent; return !t.includes(${JSON.stringify(tape.letter)}) && !t.includes(${JSON.stringify(tape.track)}); })()`));
  check('fragment removed from the address bar', await evaluate(`location.hash === '' && location.pathname === '/play'`));
  check('both controls are present', await evaluate(`${buttonState('window.__copy.player.play')} !== null && ${buttonState('window.__copy.player.openHere')} !== null`));

  check('QR canvas shown with the hand-off line', await waitFor(`document.querySelector('canvas.gt-qr') && document.body.textContent.includes(window.__copy.player.openElsewhere)`, 5000));
  const qr = await evaluate(`(() => { const c = document.querySelector('canvas.gt-qr'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, cssW: c.getBoundingClientRect().width, data: Array.from(d.data) }; })()`);
  const decoded = jsQR(Uint8ClampedArray.from(qr.data), qr.w, qr.h);
  check('QR decodes to the Receive URL and nothing else', decoded?.data === `${origin}/receive`, decoded ? decoded.data : 'not decodable');
  const cells = decoded ? 17 + 4 * decoded.version + 8 : 1;
  check('QR modules are at least 4 CSS px (quiet zone included in the count)', qr.cssW / cells >= 4, `${(qr.cssW / cells).toFixed(1)} px`);

  const started = Date.now();
  check('both controls enabled after the worker encoded the track', await waitButtonEnabled('window.__copy.player.play', 20000) && (await waitButtonEnabled('window.__copy.player.openHere', 1000)), `${((Date.now() - started) / 1000).toFixed(1)} s`);
  await clickButton('window.__copy.player.play');
  check('"Play the tape" plays without opening the microphone', (await waitFor(`${buttonState('window.__copy.player.play')}.disabled`, 3000)) && (await evaluate(`window.__gum === 0`)));
  noConsoleErrors(`no console errors (player, ${name})`);

  // A fresh page for the listening run: the fake microphone is the demo WAV.
  await open(linkPath, fakeMic);
  check('Open it here enabled', await waitButtonEnabled('window.__copy.player.openHere', 20000));
  await clickButton('window.__copy.player.openHere');
  await clickButton('window.__copy.permission.confirm');
  check('letter still absent while listening starts', await evaluate(`!document.body.textContent.includes(${JSON.stringify(tape.letter)})`));
  const done = await waitFor(developed, 60000, 'developed letter on the player');
  check('Open it here develops the letter', done);
  check('title, from and tracks appear after complete', await evaluate(`(() => { const t = document.querySelector('.gt-dr').textContent; return t.includes(${JSON.stringify(tape.title)}) && t.includes(${JSON.stringify(tape.from)}) && t.includes(${JSON.stringify(tape.track)}); })()`));
  noConsoleErrors(`no console errors (player open here, ${name})`);
}

async function scenarioPlayer() {
  console.log('-- player: mount without a fragment');
  await open('/play');
  check('no fragment: damaged message, no play controls', await waitFor(`document.body.textContent.includes(window.__copy.player.damagedLink)`, 5000) && (await evaluate(`${buttonState('window.__copy.player.play')} === null && ${buttonState('window.__copy.player.openHere')} === null`)));
  check('damaged state offers a Receive link', await evaluate(`Boolean(document.querySelector('.gt-player a[href="/receive"]'))`));
  noConsoleErrors('no console errors (player, no fragment)');

  const tape = await evaluate(`({ title: window.__copy.demoTape.title, from: window.__copy.demoTape.from, to: window.__copy.demoTape.to, track: window.__copy.demoTape.tracks[0], letter: window.__copy.demoTape.letter })`);
  const link = await evaluate(`import('/src/ui/fragment.ts').then((m) => m.buildTapeLink(location.origin, { kind: 'tape', title: window.__copy.demoTape.title, from: window.__copy.demoTape.from, to: window.__copy.demoTape.to, date: window.__copy.demoTape.date, tracks: [...window.__copy.demoTape.tracks], letter: window.__copy.demoTape.letter }))`);
  check('page built a link from the demo tape', link?.ok === true, link?.ok ? `${link.value.length} chars` : String(link?.reason));
  if (!link?.ok) return;
  const url = new URL(link.value);

  // A damaged link: the last characters cut off.
  await open(url.pathname + url.hash.slice(0, -9));
  check('truncated link: damaged message, no controls, no tape content', await waitFor(`document.body.textContent.includes(window.__copy.player.damagedLink)`, 5000) && (await evaluate(`${buttonState('window.__copy.player.play')} === null && ${buttonState('window.__copy.player.openHere')} === null && !document.body.textContent.includes(window.__copy.demoTape.title)`)));
  await open(`${url.pathname}#2${url.hash.slice(2)}`);
  check('unknown version: damaged message', await waitFor(`document.body.textContent.includes(window.__copy.player.damagedLink)`, 5000));
  noConsoleErrors('no console errors (player, bad links)');

  await playFromLink('demo tape link', url.pathname + url.hash, tape);
}

/** Mono 16-bit PCM WAV with a 44-byte header. */
function wavBytes(samples, rate) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVEfmt ', 8, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), 44 + i * 2));
  return buf;
}

/**
 * Task 6.3: the Side B Broadcaster. Mount at 360 px, tap an example (fills, does not start), ON AIR
 * (pass counter, light on), QR size and decode, no horizontal scroll, Stop (light dark), then the
 * broadcast audio itself (captured from the page's AudioBufferSourceNode.start) uploaded on /receive,
 * where the message must develop in Single-line mode.
 */
async function scenarioBroadcast() {
  console.log('-- broadcast page: 360 px, example, ON AIR, QR, Stop, then the audio on /receive');
  await send('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: true });
  const capture = `(() => {
    window.__passes = [];
    const original = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (when) {
      window.__passes.push({ when, rate: this.buffer.sampleRate, samples: this.buffer.getChannelData(0).slice(), length: this.buffer.length });
      return original.apply(this, arguments);
    };
    return true;
  })()`;
  await open('/broadcast', capture);
  const example = await evaluate(`window.__copy.examples.partySecret`);
  check('h1 and message field present', await waitFor(`document.querySelectorAll('h1').length === 1 && document.querySelector('input[name="message"]')`, 5000));
  check('ON AIR disabled while the field is empty', await evaluate(`${buttonState('window.__copy.broadcast.onAir')}.disabled`));
  check('no horizontal scroll at 360 px', await evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`), `${await evaluate(`innerWidth + ' px wide, scrollWidth ' + document.documentElement.scrollWidth`)}`);
  await clickButton(JSON.stringify(example.label));
  check('example fills the field', await evaluate(`document.querySelector('input[name="message"]').value === ${JSON.stringify(example.text)}`));
  await sleep(300);
  check('example does not start the broadcast', await evaluate(`document.querySelector('.gt-air-light').dataset.on === 'false' && window.__passes.length === 0`));

  // QR: at least 200 px wide, decodes to the Receive URL.
  check('QR canvas present', await waitFor(`document.querySelector('canvas.gt-qr')`, 5000));
  const qr = await evaluate(`(() => { const c = document.querySelector('canvas.gt-qr'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); return { w: c.width, h: c.height, cssW: c.getBoundingClientRect().width, data: Array.from(d.data) }; })()`);
  check('QR at least 200 px wide at 360 px', qr.cssW >= 200, `${qr.cssW.toFixed(0)} px`);
  const decoded = jsQR(Uint8ClampedArray.from(qr.data), qr.w, qr.h);
  check('QR decodes to the Receive URL', decoded?.data === `${new URL(base).origin}/receive`, decoded ? decoded.data : 'not decodable');

  const tapped = Date.now();
  await realClick('window.__copy.broadcast.onAir');
  check('light turns on', await waitFor(`document.querySelector('.gt-air-light').dataset.on === 'true'`, 15000), `${Date.now() - tapped} ms`);
  check('pass counter shows at least 1', await waitFor(`(() => { const p = document.querySelector('.gt-broadcast-pass'); return !p.hidden && /^Played (once|\\d+ times)$/.test(p.textContent); })()`, 5000));
  check('a pass was scheduled on the audio clock', await waitFor(`window.__passes.length >= 1`, 5000), `${await evaluate(`window.__passes.length`)} scheduled`);
  check('screen-awake hint shown only when the API is missing', await evaluate(`document.querySelector('.gt-broadcast-notice:not([hidden])') === null || !('wakeLock' in navigator)`));
  check('no horizontal scroll while on air', await evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`));
  const clocked = await waitFor(`/^Played \\d+ times$/.test(document.querySelector('.gt-broadcast-pass').textContent)`, 90000, 'pass counter to reach 2');
  check('pass counter rises with the audio clock', clocked, await evaluate(`document.querySelector('.gt-broadcast-pass').textContent`));
  const gap = await evaluate(`(() => { const w = window.__passes.map((p) => p.when); return w.length >= 2 ? { period: w[1] - w[0], seconds: window.__passes[0].length / window.__passes[0].rate } : null; })()`);
  check('passes are 1 s apart on the clock', gap !== null && Math.abs(gap.period - gap.seconds - 1) < 0.01, gap ? `period ${gap.period.toFixed(3)} s, pass ${gap.seconds.toFixed(3)} s` : 'fewer than 2 passes');

  // Int16 as base64: a 21 s pass as a JSON number list is too big for the DevTools socket.
  const pass = await evaluate(`(() => { const p = window.__passes[0]; const i16 = new Int16Array(p.length); for (let k = 0; k < p.length; k++) i16[k] = Math.max(-32768, Math.min(32767, Math.round(p.samples[k] * 32767))); let bin = ''; const u8 = new Uint8Array(i16.buffer); for (let k = 0; k < u8.length; k += 8192) bin += String.fromCharCode(...u8.subarray(k, k + 8192)); return { rate: p.rate, base64: btoa(bin) }; })()`);
  const stopMs = await evaluate(`(() => { const t = performance.now(); [...document.querySelectorAll('button')].find((b) => b.textContent === window.__copy.broadcast.stop).click(); return { dark: document.querySelector('.gt-air-light').dataset.on === 'false', ms: performance.now() - t }; })()`);
  check('Stop turns the light dark within 200 ms', stopMs.dark && stopMs.ms < 200, `${stopMs.ms.toFixed(1)} ms`);
  check('ON AIR is available again after Stop', await evaluate(`!${buttonState('window.__copy.broadcast.onAir')}.disabled`));
  noConsoleErrors('no console errors (broadcast)');
  await send('Emulation.clearDeviceMetricsOverride');

  // The captured audio, as a file, on /receive.
  const wavPath = join(profile, 'broadcast.wav');
  const pcm = Buffer.from(pass.base64, 'base64');
  const header = wavBytes(new Float32Array(0), pass.rate).subarray(0, 44);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.writeUInt32LE(pcm.length, 40);
  writeFileSync(wavPath, Buffer.concat([header, pcm]));
  await open('/receive');
  const started = Date.now();
  await chooseFileInPage(wavPath);
  if (fast) {
    await waitButtonEnabledOrVisible('window.__copy.actions.skip', 15000);
    await clickButton('window.__copy.actions.skip');
  }
  const done = await waitFor(`(() => { const dr = document.querySelector('.gt-dr'); const paper = document.querySelector('.gt-dr-paper'); return Boolean(dr && paper && paper.dataset.revealed === 'true' && dr.textContent.includes(${JSON.stringify(example.text)})); })()`, fast ? 30000 : 90000, 'broadcast message developed');
  check('broadcast audio develops the message on /receive', done, `${((Date.now() - started) / 1000).toFixed(1)} s`);
  check('shown as a single line, no J-card', await evaluate(`!document.querySelector('.gt-dr').textContent.includes(window.__copy.demoTape.title)`));
  noConsoleErrors('no console errors (broadcast to receive)');
}

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
    } catch {
      // Chrome is still starting
    }
  }
  if (!target) throw new Error('Chrome did not start');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => ((socket.onopen = resolve), (socket.onerror = reject)));
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id && waiting.has(data.id)) {
      waiting.get(data.id)(data);
      waiting.delete(data.id);
    } else if (data.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(`exception: ${data.params.exceptionDetails.exception?.description ?? data.params.exceptionDetails.text}`);
    } else if (data.method === 'Runtime.consoleAPICalled' && data.params.type === 'error') {
      consoleErrors.push(`console.error: ${data.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    } else if (data.method === 'Log.entryAdded' && data.params.entry.level === 'error') {
      consoleErrors.push(`log: ${data.params.entry.text} ${data.params.entry.url ?? ''}`);
    }
  };
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');

  const isHome = routePath === '/';
  await scenarioMount(isHome);
  if (isHome) {
    await scenarioDirect();
    await scenarioFile('skip');
    if (!fast) await scenarioFile('paced');
    await scenarioListen();
  }
  if (routePath === '/receive') await scenarioReceive();
  if (routePath === '/compose') await scenarioCompose();
  if (routePath === '/play') await scenarioPlayer();
  if (routePath === '/broadcast') await scenarioBroadcast();
} catch (error) {
  check('script ran to the end', false, error instanceof Error ? error.message : String(error));
} finally {
  socket?.close();
  browser.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exitCode = failed.length === 0 && results.length > 0 ? 0 : 1;
