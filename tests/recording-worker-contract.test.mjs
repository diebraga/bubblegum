import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("worker records only the trusted owner tab and exposes manual Telegram sending", async () => {
  const source = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  assert.match(source, /port\.sender\?\.tab\?\.id/);
  assert.match(source, /getMediaStreamId\(\{ targetTabId:/);
  assert.match(source, /status !== "idle"/);
  assert.match(source, /type: "RECORDING_STATE"/);
  assert.match(source, /type: "FINISHED_RECORDING_STATE"/);
  assert.match(source, /SEND_LATEST_TO_TELEGRAM/);
  assert.match(source, /formatLessonCaption/);
  assert.match(source, /nextLessonNumber:\s*pendingTelegramSend\.lessonNumber \+ 1/);
  assert.match(source, /lastSentLesson/);
  assert.doesNotMatch(source, /chrome\.downloads/);
  assert.match(source, /ownerPeerId === peerId/);
});
