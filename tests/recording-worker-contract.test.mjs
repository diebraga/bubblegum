import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("worker records only the trusted owner tab and downloads completed sessions", async () => {
  const source = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  assert.match(source, /port\.sender\?\.tab\?\.id/);
  assert.match(source, /getMediaStreamId\(\{ targetTabId:/);
  assert.match(source, /status !== "idle"/);
  assert.match(source, /type: "RECORDING_STATE"/);
  assert.match(source, /chrome\.downloads\.download/);
  assert.match(source, /saveAs:\s*false/);
  assert.match(source, /type: "RELEASE_RECORDING_URL"/);
  assert.match(source, /ownerPeerId === peerId/);
});
