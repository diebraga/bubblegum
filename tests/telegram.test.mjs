import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TELEGRAM_SETTINGS,
  MAX_TELEGRAM_BYTES,
  formatLessonCaption,
  isVideoFallbackError,
  normalizeTelegramSettings,
  sanitizeTelegramError,
  sendBlobToTelegram,
} from "../lib/telegram.js";

test("Telegram defaults contain no credentials and normalize the lesson counter", () => {
  assert.equal(DEFAULT_TELEGRAM_SETTINGS.botToken, "");
  assert.equal(DEFAULT_TELEGRAM_SETTINGS.chatId, "");
  assert.equal(normalizeTelegramSettings({ nextLessonNumber: -4 }).nextLessonNumber, 1);
  assert.equal(normalizeTelegramSettings({ nextLessonNumber: "12" }).nextLessonNumber, 12);
});

test("caption contains the lesson, local date, and bounded hashtags", () => {
  const caption = formatLessonCaption({
    lessonNumber: 7,
    date: new Date(2026, 7, 30, 14, 5),
    hashtags: "  #French   #Duolingo  ",
  });
  assert.equal(caption, "French Lesson 7 — Duolingo\n2026-08-30 14:05\n\n#French #Duolingo");
  assert.ok(caption.length <= 1024);
});

test("fallback is limited to video type and processing failures", () => {
  assert.equal(isVideoFallbackError("Bad Request: VIDEO_CONTENT_TYPE_INVALID"), true);
  assert.equal(isVideoFallbackError("Bad Request: failed to process video file"), true);
  assert.equal(isVideoFallbackError("Unauthorized"), false);
  assert.equal(isVideoFallbackError("Too Many Requests"), false);
});

test("errors never expose the bot token", () => {
  assert.equal(sanitizeTelegramError("request botSECRET failed", "SECRET"), "request bot[redacted] failed");
});

test("rejects recordings over 50 MB without fetching", async () => {
  let calls = 0;
  await assert.rejects(
    sendBlobToTelegram({
      fetchImpl: async () => { calls += 1; },
      blob: { size: MAX_TELEGRAM_BYTES + 1 },
      botToken: "test-token", chatId: "1", caption: "caption", filename: "lesson.webm",
    }),
    /Recording too large for Telegram \(50 MB max\), trim it first\./,
  );
  assert.equal(calls, 0);
});

test("retries WebM as a document only after a video type error", async () => {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url, fields: [...init.body.keys()] });
    return requests.length === 1
      ? { ok: true, json: async () => ({ ok: false, description: "Bad Request: VIDEO_CONTENT_TYPE_INVALID" }) }
      : { ok: true, json: async () => ({ ok: true, result: { message_id: 99 } }) };
  };
  const result = await sendBlobToTelegram({
    fetchImpl, blob: new Blob(["video"], { type: "video/webm" }),
    botToken: "test-token", chatId: "1", caption: "caption", filename: "lesson.webm",
  });
  assert.equal(requests.length, 2);
  assert.match(requests[0].url, /sendVideo$/);
  assert.deepEqual(requests[0].fields, ["chat_id", "caption", "video"]);
  assert.match(requests[1].url, /sendDocument$/);
  assert.deepEqual(requests[1].fields, ["chat_id", "caption", "document"]);
  assert.deepEqual(result, { messageId: 99, method: "document" });
});
