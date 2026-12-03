// Screenshot helper for the redesign: headless Chrome over CDP, no dependencies.
//
//   node scripts/shot.mjs <url> <outPrefix> [--steps='js;wait:ms;js;...']
//
// Takes <outPrefix>-1280.png and <outPrefix>-390.png. Each step is either `wait:<ms>`, `shot:<name>`
// (extra screenshot named <outPrefix>-<name>-<width>.png) or a JavaScript expression evaluated in the page.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const [url, prefix] = process.argv.slice(2);
const stepsArg = process.argv.find((a) => a.startsWith('--steps='))?.slice(8) ?? '';
const steps = stepsArg ? stepsArg.split(';;') : [];
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = Number(process.env.GT_CDP_PORT ?? 9555);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sizes = process.env.GT_SIZES ? process.env.GT_SIZES.split(',').map((s) => [Number(s.split('x')[0]), Number(s.split('x')[1]), 1]) : [
  [1280, 800, 1],
  [390, 844, 2],
];
mkdirSync(dirname(prefix), { recursive: true });
for (const [width, height, scale] of sizes) {
  const profile = mkdtempSync(join(tmpdir(), 'gt-shot-'));
  const browser = spawn(chrome, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--autoplay-policy=no-user-gesture-required', `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  let socket;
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
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r, j) => ((socket.onopen = r), (socket.onerror = j)));
    let id = 0;
    const waiting = new Map();
    socket.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && waiting.has(msg.id)) waiting.get(msg.id)(msg);
    };
    const send = (method, params = {}) => new Promise((r) => {
      const n = ++id;
      waiting.set(n, r);
      socket.send(JSON.stringify({ id: n, method, params }));
    });
    const shoot = async (name) => {
      const res = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(`${prefix}${name}-${width}.png`, Buffer.from(res.result.data, 'base64'));
    };
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
    if (process.env.GT_REDUCED === '1') await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await send('Page.navigate', { url });
    await sleep(2500);
    for (const raw of steps) {
      const step = raw.trim();
      if (step.startsWith('wait:')) await sleep(Number(step.slice(5)));
      else if (step.startsWith('shot:')) await shoot(`-${step.slice(5)}`);
      else {
        const r = await send('Runtime.evaluate', { expression: step, awaitPromise: true, returnByValue: true });
        if (r.result?.result?.value !== undefined) console.log(`${width}:`, JSON.stringify(r.result.result.value));
        if (r.result?.exceptionDetails) console.log('step error:', step.slice(0, 60), r.result.exceptionDetails.exception?.description?.slice(0, 120));
      }
    }
    await shoot('');
    console.log(`${prefix}-${width}.png`);
  } finally {
    socket?.close();
    browser.kill();
    await sleep(400);
    rmSync(profile, { recursive: true, force: true });
  }
}
