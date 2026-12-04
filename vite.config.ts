import { existsSync, readFileSync } from 'node:fs';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig, type Plugin } from 'vite';

// `npm run dev:phone` sets GT_HTTPS=1: the dev server then uses a self-signed certificate and
// listens on the local network, because phone browsers only allow the microphone on HTTPS
// (localhost is the one exception, and a phone is not localhost). Normal dev and builds are unchanged.
const https = process.env.GT_HTTPS === '1';

/** Where `npm run demo:ui` (the prebuild step) writes the demo track, and where it is served from. */
const DEMO_WAV_SOURCE = new URL('./src/ui/assets/ghost-tape-demo.wav', import.meta.url);
const DEMO_WAV_URL = '/ghost-tape-demo.wav';

/**
 * Ships the demo track at a fixed address, so it can be opened on a second device or uploaded with the
 * file icon on /receive. No page imports it any more (the old home page was the only importer, and
 * Vite drops unused assets), so it is emitted here. The build fails if the file is missing.
 */
function emitDemoWav(): Plugin {
  return {
    name: 'ghost-tape-emit-demo-wav',
    apply: 'build',
    generateBundle() {
      if (!existsSync(DEMO_WAV_SOURCE)) this.error('src/ui/assets/ghost-tape-demo.wav is missing: run npm run demo:ui');
      this.emitFile({ type: 'asset', fileName: DEMO_WAV_URL.slice(1), source: readFileSync(DEMO_WAV_SOURCE) });
    },
  };
}

export default defineConfig({
  plugins: [...(https ? [basicSsl()] : []), emitDemoWav()],
  server: https ? { host: true } : {},
  build: {
    target: 'es2022',
  },
});
