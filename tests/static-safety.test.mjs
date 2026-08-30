import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("camera relay retains only the latest recording for manual Telegram sending", async () => {
  const source = await readFile(new URL("../offscreen.js", import.meta.url), "utf8");
  assert.match(source, /getCameraStream[\s\S]*audio:\s*false/);
  assert.match(source, /chromeMediaSource:\s*"tab"/);
  assert.match(source, /video:\s*false/);
  assert.match(source, /createMediaStreamDestination/);
  assert.match(source, /tabSource\.connect\(audioContext\.destination\)/);
  assert.match(source, /new MediaRecorder/);
  assert.match(source, /let finishedRecording = null/);
  assert.match(source, /sendBlobToTelegram/);
  assert.match(source, /SEND_RECORDING_TO_TELEGRAM/);
  assert.match(source, /TELEGRAM_SEND_SUCCEEDED/);
  assert.match(source, /TELEGRAM_SEND_FAILED/);
  for (const forbidden of ["getDisplayMedia", "URL.createObjectURL", "URL.revokeObjectURL", "WebSocket"])
    assert.doesNotMatch(source, new RegExp(forbidden.replace("(", "\\(")));
});
