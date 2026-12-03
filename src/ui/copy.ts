// DRAFT COPY. Every string here is a placeholder until the developer writes the final copy,
// before Nov 28 (R38.4). Replacing copy means editing only this file. The strings quoted in
// requirements.md are the initial drafts.
//
// Rules (R38):
// - Every user-visible string in src/ui lives here, labels through ARIA announcements.
// - A string that contains a number is a function of that number (R38.3).
// - No string names a modem profile (R27.6): no "robust", no "standard".
// - The demo tape and the examples are data that the UI encodes; tests read them from here (R38.6).
// - Messages are keyed by name. Pure logic and state hold keys or numbers, never English text.

export const app = {
  name: 'Ghost Tape',
  tagline: 'A letter hidden in sound.',
  loading: 'Loading the tape…',
  documentTitle: (heading: string): string => `${heading} · Ghost Tape`,
} as const;

export const nav = {
  label: 'Main',
  home: 'Home',
  receive: 'Receive',
  compose: 'Send a tape',
  broadcast: 'Broadcast',
  back: '← back',
  logoLabel: 'Ghost Tape, home',
  logoLeft: 'GHOST',
  logoSlash: '/',
  logoRight: 'TAPE',
  notFound: 'That page does not exist. Taking you home.',
  offlineReady: 'Ready to use offline',
  updateAvailable: 'A new version is ready.',
  updateAction: 'Reload',
  routeFailed: 'This page could not be loaded.',
} as const;

export const receive = {
  heading: 'Play a tape',
  intro: 'Listen to a ghost track from another device, or open one from an audio file.',
  /** R12.5: the notice plus the formats the browser can usually read. */
  fileUnreadable: 'That file could not be read as audio. Try a WAV, MP3 or M4A file.',
  fileInputLabel: 'Audio file',
  /** The file picker's `accept` filter: a value, not display text, kept here so the copy scan stays strict. */
  fileAccept: 'audio/*,.wav,.mp3,.m4a',
} as const;

/** Landing (`/`): the dark darkroom. */
export const landing = {
  heading: 'Develop your sound',
  headlineTop: 'DEVELOP',
  headlineBottom: 'YOUR SOUND',
  enter: 'ENTER',
  lineLabel: 'A film strip and two prints hang drying on a line',
  edgePrint: (film: number, frame: string): string => `GHOST ${film}  ▸ ${frame}`,
  caption: (year: number): string => `side A, ${year}`,
  letterGreeting: 'Dear you,',
  letterLines: ['If you can read', 'this, the static', 'carried my voice', 'to you.'],
  letterCaption: (month: number, day: number): string => `developed ${month}/${day}`,
} as const;
/** Choice screen (`/start`): make a tape or play one. */
export const start = {
  heading: 'Choose',
  makeTape: 'Make a tape',
  playTape: 'Play a tape',
  sideA: 'A',
  labelA: 'to a friend',
  sideB: 'B',
  stamp: 'URGENT',
} as const;
/** The radio (`/receive`): one power button, a cassette window, the paper it prints. */
export const radio = {
  label: 'A tape player',
  brand: (model: number): string => `GHOST·TAPE  GT-${model}`,
  powerOn: 'Turn on',
  powerOff: 'Turn off',
  openFile: 'Open a sound file',
  /** The signature as printed: a dash before the name unless the sender typed one. */
  signature: (from: string): string => (/^[—–-]/.test(from) ? from : `— ${from}`),
} as const;
export const home = {
  heading: 'Ghost Tape',
  intro: 'Somewhere in this static, someone left you a letter. Play it out loud and watch it develop.',
  demoPrompt: 'Play the tape from the other side',
  callToAction: 'Now leave a ghost for someone.',
  callToActionLink: 'Make a tape',
} as const;

/** The placeholder demo tape (R2.4). Data, not display text; tests encode it. */
export const demoTape = {
  title: 'A tape from the other side',
  from: 'A ghost',
  to: 'You',
  date: '2026-10-31',
  tracks: ['Static Lullaby', 'Hiss and Hum'],
  letter: 'If you can read this, the static carried my voice to you.',
} as const;

export const permission = {
  heading: 'Before we listen',
  explanation:
    'Ghost Tape uses your microphone only to hear the tape. Nothing is recorded or sent anywhere. The sound stays on this device.',
  confirm: 'Allow the microphone',
  dismiss: 'Not now',
} as const;

export const micErrors = {
  denied:
    'The microphone is blocked. Open your browser’s site settings, allow the microphone for this page, then try again.',
  noMicrophone: 'No microphone was found on this device.',
  insecureContext: 'The microphone only works on a secure page (https). This page is not secure.',
  unsupportedRate: 'This device’s audio rate is not supported.',
  fileInstead: 'You can upload an audio file instead.',
} as const;

export const darkroom = {
  heading: 'Darkroom',
  safelight: 'Safelight',
  notYetDeveloped: 'Not yet developed',
  waiting: 'Waiting for a ghost track',
  listening: 'Listening',
  passLabel: (n: number): string => `Pass ${n}`,
  countdownSeconds: (seconds: number): string => `About ${seconds} s left`,
  clarity: (percent: number): string => `Clarity ${percent}%`,
  partsRecovered: (recovered: number, total: number): string => `${recovered} of ${total} parts recovered`,
  playedTimes: (n: number): string => (n === 1 ? 'Played once' : `Played ${n} times`),
  previousPass: 'Previous pass',
  developing: 'Developing',
  developed: 'Developed',
  /** Visible Safelight state labels (R32.8). */
  safelightOn: 'Safelight on',
  safelightFlickering: 'Safelight flickering',
  safelightOff: 'Safelight off',
  trayLabel: 'Developer tray',
} as const;

export const notices = {
  stillFaint: 'The ghost is still faint. Play it once more and it will come closer.',
  headerInvalid: 'That was only static. Play the tape from the start.',
  alignmentFailed: 'The sound slipped out of step. Hold the devices still and play it again.',
  signalLost: 'The sound faded before the end. Move closer and play it again.',
  alreadyReceived: 'This ghost has already reached you.',
  noGhostTrack: 'No ghost track found in that file',
  fileUnreadable: 'That file could not be read as audio',
  demoFileUnreadable: 'The demo file could not be read',
  noSignal: 'The room is quiet. Bring the devices closer.',
  signalLostIndicator: 'Signal lost',
} as const;

export const actions = {
  playAgain: 'Play it again',
  decodeDemoFile: 'Decode the demo file instead',
  listen: 'Listen',
  upload: 'Upload an audio file',
  startOver: 'Start over',
  saveAsImage: 'Save as image',
  replyWithTape: 'Reply with a tape',
  tryAgain: 'Try again',
  skip: 'Skip',
  stop: 'Stop',
  close: 'Close',
} as const;

export const compose = {
  heading: 'Send a tape',
  title: 'Title',
  from: 'From',
  to: 'To',
  date: 'Date',
  track: (n: number): string => `Track ${n}`,
  letter: 'Letter',
  tracks: 'Tracks',
  titlePlaceholder: 'A tape for you',
  fromPlaceholder: 'Your name',
  toPlaceholder: 'Their name',
  datePlaceholder: 'Year-month-day',
  letterPlaceholder: 'Write your letter here',
  addTrack: 'Add a track',
  removeTrack: (n: number): string => `Remove track ${n}`,
  counter: (n: number, max: number): string => `${n} of ${max}`,
  converted: (n: number): string => (n === 1 ? '1 character was changed to fit.' : `${n} characters were changed to fit.`),
  durationSeconds: (seconds: number): string => `About ${seconds} s of sound`,
  outOfDate: 'out of date',
  carrierLabel: 'How will it travel?',
  saveDraft: 'Keep a draft on this device',
  draftDeleted: 'The draft was deleted.',
  deleteDraft: 'Delete the draft',
  remove: 'Remove',
  flipToBack: 'Flip to the letter',
  flipToFront: 'Flip to the front',
  maxTracks: 'That is the most a tape can hold: 10 tracks.',
  tapeLength: (seconds: number): string => `This tape is ${seconds} ${seconds === 1 ? 'second' : 'seconds'} long`,
  tapeLengthOutdated: (seconds: number): string => `This tape was ${seconds} ${seconds === 1 ? 'second' : 'seconds'} long (out of date)`,
  draftNotSaved: 'This draft will not be saved after you close the page.',
} as const;

export const cassette = {
  label: 'Cassette',
  lengthLabel: (seconds: number): string => `${seconds} s of tape`,
} as const;

/** The redesigned Composer (`/compose`): a ruled letter, a telegram slip, then a cassette. */
export const make = {
  tabsLabel: 'Side',
  tabA: 'A · to a friend',
  tabB: 'B · urgent',
  toPlaceholder: 'Dear …',
  letterPlaceholder: 'Write your letter.',
  signPlaceholder: '— your name',
  urgentPlaceholder: (hour: number): string => `Shelter open at Sayles Hall. Water and blankets until ${hour} pm.`,
  toLabel: 'To',
  letterLabel: 'Letter',
  signLabel: 'From',
  urgentLabel: 'Urgent message',
  complete: 'Complete',
  songs: '+ songs',
  songsHide: '− songs',
  titlePlaceholder: 'Title',
  songPlaceholder: (n: number): string => `Song ${n}`,
  addSong: '+',
  removeSong: '×',
  datePlaceholder: 'Date, year-month-day',
  stamp: 'URGENT',
  labelA: (name: string): string => `to ${name}`,
  labelFallback: 'to a friend',
  cassetteLabel: 'Your tape',
  send: 'Send',
  save: 'Save',
  onAir: 'ON AIR',
  onAirStop: 'Stop broadcasting',
  sentNothing: 'Nothing to send.',
} as const;
export const rec = {
  key: 'REC',
  recording: 'recording',
  done: 'done',
} as const;

export const validation = {
  newlineNotAllowed: 'Line breaks are only allowed in the letter.',
  unsupportedChar: (field: string): string => `${field} has a character that cannot be sent. Please replace it.`,
  unsupportedCharQuoted: (field: string, character: string, count: number): string =>
    count === 1
      ? `${field} has a character that cannot be sent: “${character}”. Please replace it.`
      : `${field} has ${count} characters that cannot be sent, starting with “${character}”. Please replace them.`,
  tooLong: (field: string, max: number, n: number): string => `${field} can have up to ${max} characters; this one has ${n}.`,
  ghostEmpty: 'A broadcast needs 1 to 140 characters.',
  trioEmpty: 'Add a title, or who it is from, or who it is to',
  dateBad: 'That is not a real date. Use year-month-day, between 2000 and 2255',
  tooManyTracks: 'A tape can have up to 10 tracks.',
  tooLongForCarrier: (excess: number, removeTracks?: number): string =>
    removeTracks === undefined
      ? `This tape is ${excess} characters too long. Shorten the letter.`
      : `This tape is ${excess} characters too long. Shorten the letter, or remove ${removeTracks} ${removeTracks === 1 ? 'track' : 'tracks'}.`,
  generic: 'Something in this field cannot be sent. Please check it.',
  recordFailed: 'The tape could not be recorded. Please try again.',
  /** Label used when a reason names a field the mapping does not know. */
  thisField: 'This field',
} as const;

export const send = {
  heading: 'Your tape is ready',
  linkLabel: 'Tape link',
  sendLink: 'Send a link',
  copyLink: 'Copy link',
  linkCopied: 'Link copied',
  clipboardFailed: 'The link could not be copied. Select it and copy it by hand.',
  share: 'Share',
  download: 'Download audio',
  // One decimal place, also for whole numbers (R25.5).
  fileLength: (seconds: number): string => `${(Math.round(seconds * 10) / 10).toFixed(1)} s long`,
  fileSize: (megabytes: number): string => `${(Math.round(megabytes * 10) / 10).toFixed(1)} MB`,
  linkTooLong: 'This tape is too long for a link. Use Download audio and send the audio file instead.',
  broadcastHandoff: 'Broadcast this message instead',
  onlyBeginningFits: 'Only the beginning of this message fits.',
  scanToOpen: 'Scan to open the tape player',
} as const;

export const player = {
  heading: 'Tape player',
  closedEnvelope: 'A tape is waiting for you.',
  play: 'Play the tape',
  openHere: 'Open it here',
  damagedLink: 'This link is damaged or incomplete. Ask the sender for a new one.',
  couldNotPrepare: 'The tape could not be prepared for playing.',
  /** Link to the Receive page, shown with the damaged and could-not-prepare messages (R23.2, R23.5). */
  goToReceive: 'Go to Receive',
  openElsewhere: 'Open this on another device to listen',
} as const;

export const broadcast = {
  heading: 'Broadcast a ghost',
  messageLabel: 'Message',
  messagePlaceholder: 'A short message for everyone nearby',
  counter: (n: number, max: number): string => `${n} of ${max}`,
  onAir: 'ON AIR',
  stop: 'Stop',
  passCount: (n: number): string => (n === 1 ? 'Played once' : `Played ${n} times`),
  changeAtNextPass: 'Your change will start at the next pass.',
  wakeLockHint: 'Keep this screen open while broadcasting.',
  playbackFailed: 'The broadcast could not play. Please try again.',
  examplesHeading: 'Try an example',
  exampleLoadFailed: 'That example could not be loaded.',
} as const;

/** The three Side B examples (R29). Labels are the button text; texts are what gets encoded. */
export const qr = {
  /** Accessible name of the QR canvas. */
  label: 'QR code that opens Ghost Tape on another device',
} as const;

export const examples = {
  partySecret: { label: 'party secret', text: 'Happy birthday — look under your pillow.' },
  exhibitionLabel: { label: 'exhibition label', text: 'Untitled (Static), 2026. Mixed media: speaker, air, and the room you are standing in.' },
  publicNotice: { label: 'public notice', text: 'Shelter open at Sayles Hall. Water and blankets until 10 pm.' },
} as const;

export const print = {
  caption: 'Developed with Ghost Tape',
  footer: 'A letter hidden in sound.',
  continuation: 'continued',
} as const;

export const a11y = {
  safelightOff: 'Safelight off',
  safelightSteady: 'Safelight on',
  safelightPulsing: 'Safelight pulsing, a sound is arriving',
  safelightFixed: 'Safelight off, the letter is developed',
  signalDetected: 'A sound was detected.',
  passComplete: (pass: number, percent: number): string => `Pass ${pass} finished. Clarity ${percent} percent.`,
  developed: 'The letter is developed.',
  /** `header`: expected length in whole seconds (R32.4). */
  headerExpected: (seconds: number): string => `A ghost track is arriving, about ${seconds} s long.`,
  /** `complete` for a tape: the final text, from verified payload fields only (R32.4, R32.5). */
  developedTape: (title: string, from: string, to: string, tracks: readonly string[] | string, letter: string): string =>
    `Developed. ${title}. From ${from}. To ${to}. Tracks: ${Array.isArray(tracks) ? tracks.join(', ') : String(tracks)}. ${letter}`,
  developedGhost: (message: string): string => `Developed. ${message}`,
  discarded: 'That pass was set aside.',
  broadcastStarted: 'Broadcast started.',
  broadcastStopped: 'Broadcast stopped.',
  passPlayed: (n: number): string => `Played ${n} ${n === 1 ? 'time' : 'times'}.`,
} as const;

export const errors = {
  generic: 'Something went wrong. Please try again.',
  recordFailed: 'The tape could not be recorded. Please try again.',
  imageFailed: 'The image could not be saved.',
  downloadFailed: 'The download could not start.',
} as const;
