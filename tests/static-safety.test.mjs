import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("camera capture is video-only and local", async () => {
  const source = await readFile(new URL("../offscreen.js", import.meta.url), "utf8");
  assert.match(source, /audio:\s*false/);
  assert.match(source, /video:\s*\{/);
  for (const forbidden of ["getDisplayMedia", "MediaRecorder", "fetch(", "WebSocket"])
    assert.doesNotMatch(source, new RegExp(forbidden.replace("(", "\\(")));
});
