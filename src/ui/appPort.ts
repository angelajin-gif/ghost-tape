// The one real AudioPort of the running app, created on first use and shared by every page, so
// the playback AudioContext that a tap resumes is the one later pages play through.
// Tests never import this file: they pass a FakeAudioPort to the page factories.
import { createAudioPort } from '../audio/audioPortImpl';
import type { AudioPort } from './audioPort';

let port: AudioPort | undefined;

export function getAudioPort(): AudioPort {
  port ??= createAudioPort();
  return port;
}
