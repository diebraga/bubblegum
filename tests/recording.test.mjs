import test from "node:test";
import assert from "node:assert/strict";
import {
  beginRecording,
  finishRecording,
  formatElapsed,
  formatRecordingFilename,
  initialRecordingState,
  markRecordingStarted,
  markRecordingStopping,
  selectRecordingMimeType,
} from "../lib/recording.js";

test("recording state follows one session and ignores stale transitions", () => {
  const starting = beginRecording(initialRecordingState, {
    sessionId: "session-1", ownerPeerId: "peer-1", ownerTabId: 42,
  });
  assert.equal(starting.status, "starting");
  assert.equal(beginRecording(starting, { sessionId: "session-2" }), starting);
  assert.equal(markRecordingStarted(starting, "stale", 100), starting);
  const active = markRecordingStarted(starting, "session-1", 100);
  assert.deepEqual({ status: active.status, startedAt: active.startedAt }, { status: "recording", startedAt: 100 });
  const stopping = markRecordingStopping(active, "session-1");
  assert.equal(stopping.status, "stopping");
  assert.equal(finishRecording(stopping, "stale"), stopping);
  assert.deepEqual(finishRecording(stopping, "session-1"), initialRecordingState);
});

test("formats elapsed time and deterministic recording filenames", () => {
  assert.equal(formatElapsed(0), "00:00");
  assert.equal(formatElapsed(65_999), "01:05");
  assert.equal(formatRecordingFilename(new Date("2026-08-29T14:05:09Z")), "bubblegum-2026-08-29-140509.webm");
});

test("selects the first supported WebM codec", () => {
  assert.equal(selectRecordingMimeType((type) => type.includes("vp8")), "video/webm;codecs=vp8,opus");
  assert.equal(selectRecordingMimeType(() => false), "");
});
