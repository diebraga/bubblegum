import test from "node:test";
import assert from "node:assert/strict";

import { isValidMessage, withPeerId } from "../lib/messages.js";

test("accepts supported control and signaling messages", () => {
  for (const message of [
    { type: "GET_STATE" },
    { type: "TOGGLE" },
    { type: "CLOSE" },
    { type: "RETRY" },
    { type: "RETRY_MICROPHONE" },
    { type: "START_RECORDING" },
    { type: "STOP_RECORDING" },
    { type: "SEND_LATEST_TO_TELEGRAM" },
    { type: "OPEN_OPTIONS" },
    { type: "ZOOM", delta: 0.25 },
    { type: "OFFER", peerId: "tab-1", sdp: "offer" },
    { type: "ANSWER", peerId: "tab-1", sdp: "answer" },
    { type: "ICE", peerId: "tab-1", candidate: { candidate: "candidate" } },
    { type: "PEER_CLOSED", peerId: "tab-1" },
    { type: "START_RECORDING", sessionId: "s1", streamId: "stream-1" },
    { type: "STOP_RECORDING", sessionId: "s1" },
    { type: "DISCARD_FINISHED_RECORDING", sessionId: "s1" },
    { type: "RECORDING_STARTED", sessionId: "s1" },
    { type: "RECORDING_READY", sessionId: "s1", size: 1234, createdAt: "2026-08-30T12:00:00.000Z", filename: "bubblegum.webm" },
    { type: "TELEGRAM_SEND_SUCCEEDED", sessionId: "s1", messageId: 42, method: "video" },
    { type: "TELEGRAM_SEND_FAILED", sessionId: "s1", error: "Telegram rejected it." },
    { type: "RECORDING_ERROR", sessionId: "s1", error: "Microphone permission was denied." },
  ]) assert.equal(isValidMessage(message), true, JSON.stringify(message));
});

test("rejects malformed or unknown messages", () => {
  for (const message of [
    null,
    {},
    { type: "ZOOM", delta: Infinity },
    { type: "ZOOM", delta: "0.25" },
    { type: "OFFER", peerId: "", sdp: "offer" },
    { type: "START_RECORDING", sessionId: "", streamId: "stream-1" },
    { type: "RECORDING_READY", sessionId: "s1", size: -1, createdAt: "", filename: "bubblegum.webm" },
    { type: "RECORDING_ERROR", sessionId: "s1", error: "" },
    { type: "UNKNOWN" },
  ]) assert.equal(isValidMessage(message), false, JSON.stringify(message));
});

test("worker adds its trusted peer ID before validating tab signaling", () => {
  assert.deepEqual(
    withPeerId({ type: "ANSWER", sdp: "answer" }, "worker-peer"),
    { type: "ANSWER", sdp: "answer", peerId: "worker-peer" },
  );
});
