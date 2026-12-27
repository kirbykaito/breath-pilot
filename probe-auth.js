// probe-auth.js — quick probe: does the SDK get past authentication /
// device pairing and start processing? Waits up to 90 s for the first
// metrics event, a kRunning status, or an error; prints one JSON line.
import { existsSync } from 'node:fs';
import {
  SmartSpectraSDK,
  ProcessingStatus,
  breathingMetrics,
  cardioMetrics,
  decodeMetrics,
} from '@smartspectra/node-sdk';

const apiKey = process.env.PRESAGE_API_KEY ?? process.env.SMARTSPECTRA_API_KEY;
const videoPath = process.argv[2];
if (!apiKey) { console.log(JSON.stringify({ ok: false, error: 'no key' })); process.exit(1); }
if (!videoPath || !existsSync(videoPath)) { console.log(JSON.stringify({ ok: false, error: 'no video' })); process.exit(1); }

const sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: [...breathingMetrics, ...cardioMetrics] });
let metricsEvents = 0, running = false, firstValues = null, sdkError = null;
sdk.on('metrics', (buf) => {
  metricsEvents += 1;
  if (!firstValues) {
    const m = decodeMetrics(buf);
    const last = (a) => (a && a.length ? a[a.length - 1] : null);
    const p = last(m.cardio?.pulseRate), b = last(m.breathing?.rate);
    firstValues = { pulse: p?.value ?? null, breathing: b?.value ?? null };
  }
});
sdk.on('error', (code, message, retryable) => { sdkError = { code, message, retryable }; });
sdk.on('processingStatus', (s) => { if (s === ProcessingStatus.kRunning) running = true; });

sdk.useFile(videoPath);
sdk.start();
const deadline = Date.now() + 90000;
while (Date.now() < deadline && !sdkError && metricsEvents === 0) {
  await new Promise((r) => setTimeout(r, 500));
}
const out = { ok: metricsEvents > 0, running, metricsEvents, firstValues, sdkError };
await sdk.destroy().catch(() => {});
console.log(JSON.stringify(out));
process.exit(metricsEvents > 0 ? 0 : 1);
