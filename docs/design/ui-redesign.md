# Ghost Tape UI redesign (deadline build)

Reference prototype: `docs/design/prototype.html`. Open it in a browser and click through it. It is the visual and interaction source of truth. Its decoding and timings are **simulated**; the real app must drive every animation from the real modem and decoder events that already exist.

**Keep all existing logic.** Encoding, `audioPort`, the decoder worker, the darkroom reducer (`reduce.ts`, glyph confidence, history and flicker), fragment links, carriers, Side B pass scheduler and the wake lock all stay. This task replaces the **views and the route flow** only. `src/modem/` stays frozen.

Deadline: Dec 4, 5 pm ET. Order of work = priority (P0 first). Commit and push after each item.

---

## Global look

- **Fonts (Google Fonts):** Anton (display and logo), Patrick Hand (letters and all handwriting on paper), Caveat (labels on paper, captions), Courier Prime (urgent telegram text), Inter (the few UI words). Update `tokens.css` and the style scan's allow-list so these families are allowed.
- **Colours:** wall `#0c0707`; lit room gradient `#3a1a1a → #26100f` with a red glow from the top; safelight red `#ff4a2e`; paper `#f3e9d6`, paper 2 `#e2d2b3`; ink `#17121f`; text `#f6efe4`.
- **Texture:** an animated film-grain overlay across every screen (SVG `feTurbulence` image, background-position steps, never an animated filter).
- **Collage objects:** cream paper objects with a 10px dot pattern, thick ink outlines or fills, and a torn-paper backing (SVG `feTurbulence` + `feDisplacementMap`, red or paper-2) rotated about ±3°. Buttons are cream pills with a 4px red offset shadow.
- **Header:** logo `GHOST/TAPE` (Anton, the slash in red) top-left, about 32px from the top; "← back" top-right on inner screens. No other navigation.
- **Copy:** as few words as possible. No explanatory sentences anywhere. Every string still goes in `copy.ts`.
- **Mobile and desktop** must both work: no sideways scroll at 360px, one-column stacks under 700px.

## P0-1 Landing `/` (the dark darkroom)

- Near-black wall with a faint red glow at the top-left and a fine grid texture.
- **Headline** "DEVELOP YOUR SOUND" in Anton, about 12.5vw, colour `#2a110e`, carved into the wall (text-shadow: thin red highlight below, dark shadow above). It sits **above** the clothesline. Nothing overlaps it.
- **Clothesline** below it with three prints on wooden pegs, gently swaying: a 35mm film strip with sprocket holes and edge print "GHOST 400 ▸ 12A"; a white-bordered print of a cassette captioned "side A, 1996"; a white-bordered print of a letter ("Dear you, If you can read this, the static carried my voice to you.") captioned "developed 10/31".
- **ENTER** pill below. Lay the three rows out with `align-content: space-evenly` so there is no large empty band.
- **Torch:** the room is darkened by an overlay with a radial hole that follows the pointer, plus a red screen-blended tint. On hover devices the cursor is a small red-tipped torch. On touch devices the light follows the finger while dragging and **wanders by itself** (slow Lissajous path) when idle. The torch exists **only on the landing**. Respect `prefers-reduced-motion` (static light, no sway, no grain motion).

## P0-2 Choice `/start` (new route; the room lights up)

- Entering any inner screen fades in the lit red room and removes the torch.
- Two collage objects side by side (stacked on phones):
  - **Cassette:** captioned "Make a tape". It **flips every ~2.8 s** (3D rotateY) between **Side A** (red "A", handwritten label "to a friend", red torn backing) and **Side B** (black "B", red rubber stamp "URGENT", paper backing). Clicking opens `/compose` on the side currently showing.
  - **Tape player (boombox):** captioned "Play a tape". Opens `/receive`.
- Hover: a slight tilt and scale, and the reels spin.

## P0-3 Make `/compose`

- Two pill tabs: **A · to a friend** and **B · urgent**.
- **Side A** is one sheet of ruled letter paper: "Dear …" field, a letter body that auto-grows, and a right-aligned signature "— your name". Patrick Hand 22px on 34px rules; **every line of text sits exactly on a rule** (line-height = rule spacing, rules drawn with `repeating-linear-gradient` from the content box). Existing tape-format limits and validation stay, shown inline only when violated.
  - Tracks and the title are optional. Show the existing title, tracks and date fields only on demand (e.g. a small "+ songs" link). They are not on the first screen.
- **Side B** is a yellow telegram slip (dashed border, red "URGENT" stamp), uppercase Courier Prime, max 140 characters. It uses the **broadcast** carrier.
- **Complete** button: the paper scales down and flies into the cassette (≈0.9 s), then the finished cassette pops in with its reels spinning while the real ghost track plays once:
  - Side A cassette: red "A", label "to {name}".
  - Side B cassette: black "B", red "URGENT" label.
- Under the cassette, for **both sides**: two small round icon buttons, **send** (share or copy link, existing link logic) and **save** (download audio, existing WAV logic). No text and no explanations.
- Side B only, in addition: an **ON AIR** outline button. It starts the existing looping broadcast (pass scheduler, wake lock) with red rings pulsing out from the cassette. Pressing it again stops.

## P0-4 Play `/receive` (the radio)

- A large cream boombox: handle, two speakers with red centres, a cassette window. **One round power button** on top. No other controls on screen.
- **Power on** = start listening on the microphone (existing permission flow and constraints). The button turns green. The radio stays **silent**: it never plays audio itself. The sound always comes from another device.
- Drive the animation from real decoder events:
  - `signal-detected`: speakers start to pulse.
  - `header`: a cartoon **hand holding a cassette slides in from the bottom-right, drops the tape into the window, and slides out**. The reels in the window start spinning.
  - `progress`: a sheet of ruled paper **prints out of the top of the radio**. Its visible height follows `fractionReceived`, and the growing paper pushes the radio down the screen. Glyphs develop with the existing confidence, blur and flicker model, rendered in Patrick Hand on the rules.
  - `pass-complete` without `complete`: keep the paper as is and show the existing "still faint" notice briefly.
  - `complete`: fixing moment (warm light, paper turns clean cream, glyphs sharp). Then the radio **slides down and out of view**, leaving only the letter, plus a **save as image** round button (bottom-right) that exports the letter as a PNG (task 9.3 logic, minimal version).
- Fallback for a device with no microphone: a small round "open a sound file" icon on the radio that feeds an uploaded file through the existing file feeder. Icon only.

## P1

- `/play#…` (opened from a sent link): the finished cassette from P0-3 with a single play button that plays the ghost track. Same lit room.
- Side B receive: when the payload is a ghost (urgent message), print it on the yellow telegram slip with the URGENT stamp instead of letter paper.
- `/broadcast` is no longer in the navigation. Keep the route working (it may be reached from old links), restyled minimally.

## P2

- Polish the landing on phones (prints scale, line stays readable).
- Reduced-motion pass across all new screens.

## Done means

- typecheck, the copy, style and network scans, and the existing tests are green (update the tests that assert old DOM).
- The ui-smoke script passes on `/`, `/start`, `/compose`, `/receive` at 1280px and 390px.
- A real end-to-end run works: compose a Side A tape, save the audio, play it from a phone near the laptop on `/receive`, and the letter prints and develops.
- `KIRO_LOG.md` has one entry per item, plus a note that the redesign followed a hand-made prototype.
