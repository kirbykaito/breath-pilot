// server.js — Breath Pilot server
//
// Roles:
//   - Serves the static game UI (index.html in this directory) over HTTP
//   - Runs the Presage SmartSpectra SDK (Node.js) on the server side and
//     streams live signals to the browser UI over WebSocket (/ws):
//       { type: 'metrics', breathSignal, breathingRate, pulseRate, ... }
//       { type: 'status', state, message }
//   - Input source: a recorded face video via useFile() (default; this is how
//     the app is developed and demoed headlessly), or a live camera via
//     useCamera() when INPUT=camera on a machine that has one.
//
// Configuration (environment variables, or ../.env):
//   SMARTSPECTRA_API_KEY (or PRESAGE_API_KEY)  — required for measurement
//   VIDEO_PATH   — face video file for useFile() (default test-assets/face.mp4)
//   INPUT        — 'file' (default) or 'camera'
//   VIDEO_DELAY_MS — interframe delay for file playback (default 33 ≈ real time)
//   LOOP_VIDEO   — set to '0' to play a file input only once; file input
//                  loops by default so a ~60 s clip covers the full round
//   PORT         — HTTP port (default 8730)
//
// Privacy: the face video never leaves this machine except for the SDK's own
// authentication/processing channel to Presage. Only derived numbers
// (breathing trace sample, breathing rate, pulse rate) are sent to the
// browser UI. SDK telemetry is left at the SDK default (session summaries and
// diagnostics only — no raw frames or measured vitals; see the SDK docs).

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

// --- tiny .env loader (no dependency): .env in this directory ---------------
const APP_ROOT = fileURLToPath(new URL('./', import.meta.url));
const envPath = join(APP_ROOT, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const PORT = Number(process.env.PORT ?? 8730);
const PUBLIC_DIR = APP_ROOT;
const API_KEY = process.env.SMARTSPECTRA_API_KEY ?? process.env.PRESAGE_API_KEY;
const INPUT = (process.env.INPUT ?? 'file').toLowerCase();
const VIDEO_PATH = process.env.VIDEO_PATH ?? join(APP_ROOT, 'test-assets', 'face.mp4');
const VIDEO_DELAY_MS = Number(process.env.VIDEO_DELAY_MS ?? 33);
const LOOP_VIDEO = process.env.LOOP_VIDEO !== '0';

// --- HTTP static file serving ----------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const httpServer = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
    const filePath = normalize(join(PUBLIC_DIR, pathname));
    // Only web assets are served (never .env, package files, videos, etc.).
    if (!filePath.startsWith(PUBLIC_DIR) || !(extname(filePath) in MIME)) {
      res.writeHead(404).end('Not Found');
      return;
    }
    const body = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not Found');
  }
});

// --- WebSocket fan-out -------------------------------------------------------
const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

function broadcast(obj) {
  const data = JSON.stringify(obj);
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(data);
  }
}

let currentStatus = { type: 'status', state: 'starting', message: 'Server starting…' };
function setStatus(state, message) {
  currentStatus = { type: 'status', state, message };
  broadcast(currentStatus);
}

wss.on('connection', (socket) => {
  socket.send(JSON.stringify(currentStatus));
});

// --- SmartSpectra measurement pipeline ---------------------------------------
async function runMeasurementSession() {
  const {
    SmartSpectraSDK,
    ProcessingStatus,
    CameraSelection,
    breathingMetrics,
    cardioMetrics,
    decodeMetrics,
  } = await import('@smartspectra/node-sdk');

  const sdk = new SmartSpectraSDK({
    apiKey: API_KEY,
    requestedMetrics: [...breathingMetrics, ...cardioMetrics],
  });

  sdk.on('metrics', (buf) => {
    const m = decodeMetrics(buf);
    const last = (arr) => (arr && arr.length ? arr[arr.length - 1] : null);
    const trace = last(m.breathing?.upperTrace) ?? last(m.breathing?.lowerTrace);
    const rate = last(m.breathing?.rate);
    const pulse = last(m.cardio?.pulseRate);
    broadcast({
      type: 'metrics',
      // Raw chest/abdomen movement trace sample (unitless). The UI normalizes
      // it against a running min/max window to steer the balloon.
      breathSignal: trace ? trace.value : null,
      breathingRate: rate ? { value: rate.value, stable: rate.stable, confidence: rate.confidence } : null,
      pulseRate: pulse ? { value: pulse.value, stable: pulse.stable, confidence: pulse.confidence } : null,
    });
  });

  let sdkError = null;
  sdk.on('error', (code, message, retryable) => {
    sdkError = { code, message, retryable };
    setStatus('error', `SmartSpectra error ${code}: ${message}`);
  });

  const settled = new Promise((resolve) => {
    let started = false;
    sdk.on('processingStatus', (status) => {
      if (status === ProcessingStatus.kRunning) {
        started = true;
        setStatus('measuring', 'Measuring — live signals are streaming.');
      }
      if (started && (status === ProcessingStatus.kIdle || status === ProcessingStatus.kError)) {
        resolve();
      }
    });
  });

  if (INPUT === 'camera') {
    sdk.useCamera(CameraSelection.default);
  } else {
    sdk.useFile(VIDEO_PATH, { interframeDelayMs: VIDEO_DELAY_MS });
  }
  sdk.start();
  await settled;
  await sdk.destroy();
  return sdkError;
}

async function main() {
  httpServer.listen(PORT, process.env.HOST || undefined, () => {
    console.log(`Breath Pilot: http://localhost:${PORT} (ws: /ws)`);
  });

  if (!API_KEY) {
    setStatus('waiting_config', 'No API key configured. Set SMARTSPECTRA_API_KEY in .env (see README).');
    return;
  }
  if (INPUT !== 'camera' && !existsSync(VIDEO_PATH)) {
    setStatus('waiting_config', `Face video not found at ${VIDEO_PATH}. Set VIDEO_PATH or place the file there.`);
    return;
  }

  // File input loops by default (LOOP_VIDEO=0 plays it once): a typical
  // ~60-second clip is shorter than the 90-second round, and a frozen balloon
  // for the final stretch is worse than a repeated clip. Note that looping
  // consumes measurement credits continuously while it runs.
  do {
    setStatus('starting', INPUT === 'camera' ? 'Starting camera session…' : 'Starting measurement session…');
    const err = await runMeasurementSession();
    if (err) break;
    if (INPUT === 'camera') break;
    if (LOOP_VIDEO) setStatus('starting', 'Restarting playback…');
  } while (LOOP_VIDEO);
  if (currentStatus.state !== 'error') setStatus('ended', 'Measurement session ended.');
}

main().catch((e) => {
  console.error(e);
  setStatus('error', `Server error: ${e.message}`);
});
