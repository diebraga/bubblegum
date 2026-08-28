import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("camera relay remains video-only and all media remains local", async () => {
  const source = await readFile(new URL("../offscreen.js", import.meta.url), "utf8");
  assert.match(source, /getCameraStream[\s\S]*audio:\s*false/);
  assert.match(source, /chromeMediaSource:\s*"tab"/);
  assert.match(source, /video:\s*false/);
  assert.match(source, /createMediaStreamDestination/);
  assert.match(source, /tabSource\.connect\(audioContext\.destination\)/);
  assert.match(source, /new MediaRecorder/);
  assert.match(source, /URL\.createObjectURL/);
  assert.match(source, /URL\.revokeObjectURL/);
  for (const forbidden of ["getDisplayMedia", "fetch(", "WebSocket"])
    assert.doesNotMatch(source, new RegExp(forbidden.replace("(", "\\(")));
});
