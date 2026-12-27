# Breath Pilot

A small browser game you play **by breathing** — powered by the **Presage
SmartSpectra SDK** (Node.js). Your breathing, measured contactlessly from a
face video or a camera (no wearables), steers a balloon. Keep it inside the
drifting target zone to score. Staying in builds a streak multiplier whose
bonus piles up in a combo bank (drift out and it drains — get back within
2.5 s or lose it); a ghost preview shows where the zone is heading, stars
worth +150 appear away from the zone as a temptation, and the last 30
seconds speed up into a final stretch. A round is 90 seconds and ends with
a title based on your time in the zone.

Built for the DEV.to Presage SmartSpectra SDK Challenge (Round Two).

## Demo

![Breath Pilot in action — the balloon rides the breathing trace inside the target zone while the HUD updates live](demo.gif)

![Breath Pilot running live — balloon, target zone, breathing waveform, and HUD with breathing rate and pulse](screenshot.png)

**▶ [Watch the 58-second demo video (demo.mp4)](https://github.com/kirbykaito/breath-pilot/blob/main/demo.mp4)** — the full pipeline running live: a recorded face video is measured by the SDK on the server, and the balloon follows the player's real breathing. Measured on the recording: pulse 79.5 bpm (confidence 99, stable), breathing rate 7.0/min (confidence 52.6, stable), over 935 metrics events.

## How it responds to human signals

The SmartSpectra SDK measures a breathing waveform (chest/abdomen movement
traces), breathing rate, and pulse rate from facial video. Breath Pilot uses
the **breathing trace** as its game input — inhale and the balloon rises,
exhale and it sinks — and shows **breathing rate** and **pulse rate** live in
the HUD. Input can be a recorded clip (`useFile()`), which runs through the
exact same pipeline as a live camera (`useCamera()`) — the recorded-file path
is also what makes headless development and CI testing possible.

## Setup

Requirements: Node.js >= 18, Linux with glibc 2.35+ (Ubuntu 22.04+) / macOS /
Windows, and a SmartSpectra API key.

1. Get an API key (the free tier is enough to develop and demo):
   register at the developer portal <https://physiology.presagetech.com> and
   copy your API key.
2. Install dependencies:

   ```sh
   npm install
   ```

   This also pulls the per-platform native runtime
   (`@smartspectra/node-sdk-<platform>-<arch>`) automatically.

3. Create a `.env` file in this directory (it is git-ignored; never commit it):

   ```sh
   SMARTSPECTRA_API_KEY=<your-key>
   ```

   (The name `PRESAGE_API_KEY` is also accepted.)

## Try the measurement smoke script first

Record a 30–60 second clip of a well-lit, mostly still face (MP4/H.264), put
it at `test-assets/face.mp4` (also git-ignored), then:

```sh
npm run measure -- ./test-assets/face.mp4
```

It prints one JSON line with the latest pulse and breathing rates, and exits
non-zero if either signal never appeared. Note: measurement authenticates
against the SmartSpectra service, so it needs network access (no offline mode).

## Run the game

```sh
npm start          # http://localhost:8730
```

Open the page, wait until the status line says measurement is streaming, and
press **Start round**. One round is 90 seconds.

Configuration (environment variables or `.env`):

| Variable | Default | Meaning |
|---|---|---|
| `VIDEO_PATH` | `test-assets/face.mp4` | Face video used as the SDK input |
| `INPUT` | `file` | `file` for a recording, `camera` for a live camera |
| `VIDEO_DELAY_MS` | `33` | Interframe delay for file playback (≈ real time at 30 fps) |
| `LOOP_VIDEO` | on | File input loops by default so a ~60 s clip covers the full 90 s round; set to `0` to play the file only once (looping consumes measurement credits while it runs) |
| `PORT` | `8730` | HTTP port |

## Project layout

```
measure-min.js   Minimal file-based measurement (smoke check) — see header comments
server.js        HTTP + WebSocket server; runs the SDK and streams signals
index.html       Browser game UI (single HTML file, Canvas)
probe-auth.js    90-second probe: does the SDK authenticate and start?
```

## Consent and data handling

- **Whose data:** the only person measured is the person who runs the app,
  using a video they recorded of themselves for this purpose. There is no
  third-party or hidden monitoring.
- **What stays local:** the face video never leaves the machine except through
  the SDK's own processing channel to Presage. The server sends only derived
  numbers (breathing trace sample, breathing rate, pulse rate) to the browser
  UI. Sample videos and `.env` are excluded from this repository via
  `.gitignore`.
- **Storage:** this app writes no physiological data to any database or cloud
  storage; derived signals exist only in memory while it runs. Deleting the
  local video and `.env` removes everything personal the project holds.
- **SDK telemetry:** left at the SDK's documented default — session summaries
  and diagnostics only; per Presage's documentation, no raw frames and no
  measured vitals are sent.
- **Not a medical device:** Breath Pilot is a game. It makes no diagnostic or
  therapeutic claims, and its numbers must not be used for medical decisions.
