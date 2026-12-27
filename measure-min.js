// measure-min.js — 最小計測スクリプト（心臓部の実測確認用）
//
// 使い方:
//   PRESAGE_API_KEY=<key> node measure-min.js <face-video.mp4>
//   （SDK公式ドキュメントの環境変数名 SMARTSPECTRA_API_KEY でも可）
//
// 動作:
//   SmartSpectra SDK (Node.js版) の useFile() で録画動画を計測し、
//   最終的に得られた脈拍数・呼吸数を1行のJSONで標準出力へ出す。
//   どちらか一方でも得られなければ終了コード 1（公式スモークテストと同じ判定）。
//
// 実装の根拠（推測で呼んでいるAPIはない）:
//   - 公式ドキュメント「Headless Testing in CI (Node.js) v3.3.0」の
//     完全なサンプルスクリプトの構成をそのまま踏襲している。
//     https://presagetech.com/docs/smartspectra-sdk/versions/v3.3.0/nodejs/headless-testing-in-ci
//   - インストール済み @smartspectra/node-sdk@3.5.0 の型宣言 (js/index.d.ts と
//     js/messages/generated.d.ts) で、使うエクスポート・イベント・
//     デコード後フィールド (cardio.pulseRate / breathing.rate、
//     各要素は { value, stable, confidence, timestamp }) を裏取り済み。
//   - 上記以外（useCamera、波形トレースの解釈、HRVの集計など）は
//     このスクリプトでは使っていない。必要になったら公式ドキュメントで
//     確認してから追加すること。
//
// 注意:
//   - 計測には Presage の認証サービスへのネットワーク接続が必須（オフライン不可）。
//   - SDKのテレメトリは既定で有効（セッション概要・診断のみで、生動画や
//     計測値そのものは送られない。公式サンプルも既定のまま）。
//     オプション enableTelemetry は SmartSpectraOptions に存在する（v3.5.0型宣言で確認）。
//     本番アプリ側での扱いは投稿の Consent 節とあわせて別途決める。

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

function fail(error, extra = {}) {
  console.log(JSON.stringify({ ok: false, error, ...extra }));
  process.exit(1);
}

if (!apiKey) {
  fail('API key is not set. Set PRESAGE_API_KEY (or SMARTSPECTRA_API_KEY) in the environment.');
}
if (!videoPath) {
  fail('Usage: node measure-min.js <face-video.mp4>');
}
if (!existsSync(videoPath)) {
  fail(`Video file not found: ${videoPath}`);
}

const sdk = new SmartSpectraSDK({
  apiKey,
  requestedMetrics: [...breathingMetrics, ...cardioMetrics],
});

let metricsEvents = 0;
let latestPulse = null; // { value, confidence, stable }
let latestBreathing = null;
let sdkError = null;

sdk.on('metrics', (buf) => {
  metricsEvents += 1;
  const metrics = decodeMetrics(buf);
  const pulse = metrics.cardio?.pulseRate;
  if (pulse?.length) {
    const last = pulse[pulse.length - 1];
    latestPulse = { value: last.value, confidence: last.confidence, stable: last.stable };
  }
  const breathing = metrics.breathing?.rate;
  if (breathing?.length) {
    const last = breathing[breathing.length - 1];
    latestBreathing = { value: last.value, confidence: last.confidence, stable: last.stable };
  }
});

sdk.on('error', (code, message, retryable) => {
  sdkError = { code, message, retryable };
});

// 公式サンプルと同じ「settled」判定: kRunning を見た後に kIdle / kError へ
// 遷移したらファイル再生が終わったものとして解決する。
const settled = new Promise((resolve) => {
  let started = false;
  sdk.on('processingStatus', (status) => {
    if (status === ProcessingStatus.kRunning) started = true;
    if (
      started &&
      (status === ProcessingStatus.kIdle || status === ProcessingStatus.kError)
    ) {
      resolve();
    }
  });
});

// 公式サンプルにはない自前の安全弁: 状態遷移が来ないまま固まった場合に
// 際限なく待ち続けないためのタイムアウト（SDKのAPIではない）。
const TIMEOUT_MS = 10 * 60 * 1000;
const timeout = new Promise((resolve) => {
  setTimeout(() => resolve('timeout'), TIMEOUT_MS);
});

sdk.useFile(videoPath);
sdk.start();

const outcome = await Promise.race([settled.then(() => 'settled'), timeout]);
await sdk.destroy();

if (outcome === 'timeout') {
  fail(`Timed out after ${TIMEOUT_MS} ms waiting for the session to settle.`, {
    metricsEvents,
  });
}
if (sdkError) {
  fail(`SmartSpectra error ${sdkError.code}: ${sdkError.message}`, {
    retryable: sdkError.retryable,
    metricsEvents,
  });
}

const result = {
  ok: Boolean(latestPulse && latestBreathing),
  video: videoPath,
  metricsEvents,
  pulseRate: latestPulse, // bpm
  breathingRate: latestBreathing, // breaths per minute
};
console.log(JSON.stringify(result));
process.exit(result.ok ? 0 : 1);
