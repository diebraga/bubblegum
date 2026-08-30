# Telegram Lesson Sending Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Retain only the latest finished recording in memory and send it manually to Telegram with sequential French lesson numbering and reusable hashtags, without downloading it locally.

**Architecture:** Pure helpers in `lib/telegram.js` own size, caption, configuration, fallback, and error-sanitization rules. The service worker owns trusted configuration and lesson-counter state; the existing offscreen document owns the Blob and performs multipart Telegram uploads; the overlay renders only the latest recording's send state.

**Tech Stack:** Chrome Extension Manifest V3, `chrome.storage.local`, options pages, host permissions, `fetch`, `FormData`, Telegram Bot API, browser-native JavaScript, Node.js test runner.

## Global Constraints

- Never place a real bot token in source, tests, documentation, commits, logs, URLs shown to users, or error text.
- Sending is manual only; there is no auto-send toggle or automatic network request after Stop.
- Retain at most one finished Blob in offscreen memory and never download it locally.
- A newer recording replaces the previous unsent recording.
- Upload only after pressing Telegram and only to `https://api.telegram.org/`.
- Reject payloads larger than `50 * 1024 * 1024` bytes before `fetch`.
- Use `sendVideo` first and retry `sendDocument` only for video type/processing failures.
- Increment `nextLessonNumber` exactly once and only after Telegram success.
- No npm dependencies, transcoding, ffmpeg, IndexedDB, upload services, or recording history database.

## File map

- Create `lib/telegram.js`: pure config, caption, size, fallback, sanitization, and upload helpers.
- Create `tests/telegram.test.mjs`: helper and multipart behavior tests.
- Create `options.html`, `options.css`, `options.js`: locally edit Telegram settings and view the last lesson.
- Create `tests/options-contract.test.mjs`: options and credential-safety contract.
- Modify `manifest.json` and `scripts/validate.mjs`: register options, add Telegram host permission, remove downloads permission.
- Modify `offscreen.js` and `tests/static-safety.test.mjs`: retain latest Blob and upload it without creating a Blob URL.
- Modify `service-worker.js`, `lib/messages.js`, and relevant tests: coordinate latest recording, Telegram state, lesson counter, and stale sessions.
- Modify `content.js`, `content.css`, and `tests/overlay-contract.test.mjs`: Telegram and Settings controls.
- Modify `README.md`: describe manual Telegram sending and secret handling.

---

### Task 1: Add Telegram configuration and pure upload rules

**Files:**
- Create: `lib/telegram.js`
- Create: `tests/telegram.test.mjs`

**Interfaces:**
- Produces: `MAX_TELEGRAM_BYTES`, `DEFAULT_TELEGRAM_SETTINGS`, `normalizeTelegramSettings(value)`, `formatLessonCaption(details)`, `isVideoFallbackError(description)`, `sanitizeTelegramError(value, token)`, and `sendBlobToTelegram(options)`.

- [ ] **Step 1: Write failing tests in `tests/telegram.test.mjs`**

```js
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
  assert.deepEqual(DEFAULT_TELEGRAM_SETTINGS.botToken, "");
  assert.deepEqual(DEFAULT_TELEGRAM_SETTINGS.chatId, "");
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
      blob: new Blob([new Uint8Array(MAX_TELEGRAM_BYTES + 1)]),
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
```

- [ ] **Step 2: Run the tests and verify RED**

Run: `node --test tests/telegram.test.mjs`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `lib/telegram.js`.

- [ ] **Step 3: Create `lib/telegram.js`**

```js
export const MAX_TELEGRAM_BYTES = 50 * 1024 * 1024;

export const DEFAULT_TELEGRAM_SETTINGS = Object.freeze({
  botToken: "",
  chatId: "",
  nextLessonNumber: 1,
  hashtags: "#French #LearnFrench #FrenchLearning #Duolingo #LanguageLearning #StudyFrench #FrenchLesson #InstagramReels #TikTokLearning",
});

export function normalizeTelegramSettings(value = {}) {
  const lesson = Number.parseInt(value.nextLessonNumber, 10);
  return {
    botToken: typeof value.botToken === "string" ? value.botToken.trim() : "",
    chatId: typeof value.chatId === "string" ? value.chatId.trim() : "",
    nextLessonNumber: Number.isInteger(lesson) && lesson > 0 ? lesson : 1,
    hashtags: typeof value.hashtags === "string" && value.hashtags.trim()
      ? value.hashtags.trim().replace(/\s+/g, " ")
      : DEFAULT_TELEGRAM_SETTINGS.hashtags,
  };
}

function pad(value) { return String(value).padStart(2, "0"); }

export function formatLessonCaption({ lessonNumber, date = new Date(), hashtags }) {
  const timestamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const tags = String(hashtags || "").trim().replace(/\s+/g, " ");
  return `French Lesson ${lessonNumber} — Duolingo\n${timestamp}${tags ? `\n\n${tags}` : ""}`.slice(0, 1024);
}

export function isVideoFallbackError(description) {
  return /VIDEO_CONTENT_TYPE_INVALID|unsupported.*video|video.*unsupported|failed to (process|parse).*video|invalid video/i.test(description || "");
}

export function sanitizeTelegramError(value, token = "") {
  let text = String(value || "Telegram could not send the recording.");
  if (token) text = text.split(token).join("[redacted]");
  return text.replace(/https:\/\/api\.telegram\.org\/bot[^/\s]+/gi, "https://api.telegram.org/bot[redacted]");
}

async function postRecording({ fetchImpl, method, field, blob, botToken, chatId, caption, filename }) {
  const body = new FormData();
  body.append("chat_id", chatId);
  body.append("caption", caption);
  body.append(field, blob, filename);
  const response = await fetchImpl(`https://api.telegram.org/bot${botToken}/${method}`, { method: "POST", body });
  const payload = await response.json().catch(() => ({ ok: false, description: `Telegram HTTP ${response.status}` }));
  return { response, payload };
}

export async function sendBlobToTelegram(options) {
  if (options.blob.size > MAX_TELEGRAM_BYTES) {
    throw new Error("Recording too large for Telegram (50 MB max), trim it first.");
  }
  try {
    const video = await postRecording({ ...options, method: "sendVideo", field: "video" });
    if (video.response.ok && video.payload.ok) {
      return { messageId: video.payload.result.message_id, method: "video" };
    }
    if (!isVideoFallbackError(video.payload.description)) throw new Error(video.payload.description);
    const document = await postRecording({ ...options, method: "sendDocument", field: "document" });
    if (!document.response.ok || !document.payload.ok) throw new Error(document.payload.description);
    return { messageId: document.payload.result.message_id, method: "document" };
  } catch (error) {
    throw new Error(sanitizeTelegramError(error?.message, options.botToken));
  }
}
```

- [ ] **Step 4: Verify GREEN and commit**

Run: `node --test tests/telegram.test.mjs`

Expected: 6 tests pass, 0 fail.

```bash
git add lib/telegram.js tests/telegram.test.mjs
git commit -m "feat: add Telegram lesson upload rules"
```

---

### Task 2: Add a secure options page and manifest contract

**Files:**
- Create: `options.html`
- Create: `options.css`
- Create: `options.js`
- Create: `tests/options-contract.test.mjs`
- Modify: `manifest.json`
- Modify: `scripts/validate.mjs`

**Interfaces:**
- Consumes and stores `telegramSettings` and reads `lastSentLesson` from `chrome.storage.local`.
- Produces no default credentials.

- [ ] **Step 1: Write the failing options contract**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("options securely edits Telegram settings without embedded credentials", async () => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
  const html = await readFile(new URL("../options.html", import.meta.url), "utf8");
  const js = await readFile(new URL("../options.js", import.meta.url), "utf8");
  const allSource = `${html}\n${js}`;
  assert.equal(manifest.options_ui.page, "options.html");
  assert.deepEqual(manifest.host_permissions, ["https://api.telegram.org/*"]);
  assert.doesNotMatch(manifest.permissions.join(" "), /downloads/);
  assert.match(html, /type="password"/);
  assert.match(html, /Next lesson number/);
  assert.match(html, /Hashtags/);
  assert.match(js, /chrome\.storage\.local/);
  assert.doesNotMatch(allSource, /\d{8,}:[A-Za-z0-9_-]{20,}/);
});
```

Run: `node --test tests/options-contract.test.mjs`

Expected: FAIL because the options files do not exist.

- [ ] **Step 2: Update `manifest.json`**

Remove `downloads` from `permissions`, add:

```json
"host_permissions": ["https://api.telegram.org/*"],
"options_ui": { "page": "options.html", "open_in_tab": true }
```

- [ ] **Step 3: Create the options UI**

`options.html` contains a form with `bot-token` (`type="password"`), `chat-id`, `next-lesson` (`type="number" min="1" step="1"`), `hashtags`, Save button, status region, and last-lesson summary. Load `options.css` and module `options.js`; use no inline event handlers.

`options.js` uses:

```js
import { DEFAULT_TELEGRAM_SETTINGS, normalizeTelegramSettings } from "./lib/telegram.js";

const form = document.querySelector("form");
const status = document.querySelector("#status");
const stored = await chrome.storage.local.get(["telegramSettings", "lastSentLesson"]);
const settings = normalizeTelegramSettings({ ...DEFAULT_TELEGRAM_SETTINGS, ...stored.telegramSettings });

form.elements.botToken.value = settings.botToken;
form.elements.chatId.value = settings.chatId;
form.elements.nextLessonNumber.value = String(settings.nextLessonNumber);
form.elements.hashtags.value = settings.hashtags;

const last = stored.lastSentLesson;
document.querySelector("#last-lesson").textContent = last
  ? `Last sent: French Lesson ${last.lessonNumber} — Telegram message ${last.messageId}`
  : "No lessons sent yet.";

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const next = normalizeTelegramSettings({
    botToken: form.elements.botToken.value,
    chatId: form.elements.chatId.value,
    nextLessonNumber: form.elements.nextLessonNumber.value,
    hashtags: form.elements.hashtags.value,
  });
  await chrome.storage.local.set({ telegramSettings: next });
  status.textContent = "Settings saved locally.";
});
```

Style the page consistently with the existing permission page and keep the form keyboard accessible.

- [ ] **Step 4: Update validation references and permission allowlist**

Add `options.html`, `options.css`, `options.js`, and `lib/telegram.js` to referenced-file checks. Update expected permissions to remove `downloads` and assert the single Telegram host permission.

- [ ] **Step 5: Verify and commit**

Run: `node --test tests/options-contract.test.mjs && npm run validate`

Expected: all focused checks pass.

```bash
git add manifest.json options.html options.css options.js scripts/validate.mjs tests/options-contract.test.mjs
git commit -m "feat: add secure Telegram options"
```

---

### Task 3: Retain and upload the latest Blob in the offscreen document

**Files:**
- Modify: `offscreen.js`
- Modify: `tests/static-safety.test.mjs`

**Interfaces:**
- Produces `RECORDING_READY` with session ID, size, filename, and creation time but no URL.
- Consumes `DISCARD_FINISHED_RECORDING` and `SEND_RECORDING_TO_TELEGRAM`.
- Produces `TELEGRAM_SEND_SUCCEEDED` or `TELEGRAM_SEND_FAILED` with sanitized data.

- [ ] **Step 1: Replace Blob URL/download assertions with retention/upload assertions**

Update `tests/static-safety.test.mjs` to assert:

```js
assert.match(source, /let finishedRecording = null/);
assert.match(source, /sendBlobToTelegram/);
assert.match(source, /SEND_RECORDING_TO_TELEGRAM/);
assert.match(source, /TELEGRAM_SEND_SUCCEEDED/);
assert.match(source, /TELEGRAM_SEND_FAILED/);
assert.doesNotMatch(source, /URL\.createObjectURL/);
assert.doesNotMatch(source, /URL\.revokeObjectURL/);
```

Run: `node --test tests/static-safety.test.mjs`

Expected: FAIL because current code creates and revokes a Blob URL.

- [ ] **Step 2: Import Telegram helper and add finished state**

```js
import { sendBlobToTelegram } from "./lib/telegram.js";
let finishedRecording = null;
let telegramSending = false;
```

- [ ] **Step 3: Replace recording finalization**

In `finalizeRecording(current)`, replace Blob URL creation with:

```js
const blob = new Blob(current.chunks, { type: current.recorder.mimeType || "video/webm" });
finishedRecording = {
  sessionId: current.sessionId,
  blob,
  filename: formatRecordingFilename(),
  createdAt: new Date().toISOString(),
};
recording = null;
chrome.runtime.sendMessage({
  target: "worker",
  type: "RECORDING_READY",
  sessionId: finishedRecording.sessionId,
  size: blob.size,
  filename: finishedRecording.filename,
  createdAt: finishedRecording.createdAt,
});
```

At the beginning of `startRecording`, reject if `telegramSending` is true; otherwise set `finishedRecording = null` so old clips cannot be sent.

- [ ] **Step 4: Add send and discard functions**

```js
async function sendFinishedRecording(message) {
  if (telegramSending || !finishedRecording || finishedRecording.sessionId !== message.sessionId) return;
  telegramSending = true;
  try {
    const result = await sendBlobToTelegram({
      fetchImpl: fetch,
      blob: finishedRecording.blob,
      botToken: message.botToken,
      chatId: message.chatId,
      caption: message.caption,
      filename: finishedRecording.filename,
    });
    finishedRecording = null;
    chrome.runtime.sendMessage({
      target: "worker", type: "TELEGRAM_SEND_SUCCEEDED", sessionId: message.sessionId, ...result,
    });
  } catch (error) {
    chrome.runtime.sendMessage({
      target: "worker", type: "TELEGRAM_SEND_FAILED", sessionId: message.sessionId, error: error.message,
    });
  } finally {
    telegramSending = false;
  }
}

function discardFinishedRecording(sessionId) {
  if (!sessionId || finishedRecording?.sessionId === sessionId) finishedRecording = null;
}
```

Route `SEND_RECORDING_TO_TELEGRAM` and `DISCARD_FINISHED_RECORDING`. Remove `releaseRecordingUrl()` and `RELEASE_RECORDING_URL` routing.

- [ ] **Step 5: Verify and commit**

Run: `node --test tests/static-safety.test.mjs tests/telegram.test.mjs`

Expected: all tests pass.

```bash
git add offscreen.js tests/static-safety.test.mjs
git commit -m "feat: retain latest recording for Telegram"
```

---

### Task 4: Coordinate latest-recording and lesson state in the worker

**Files:**
- Modify: `service-worker.js`
- Modify: `lib/messages.js`
- Modify: `tests/messages.test.mjs`
- Modify: `tests/recording-worker-contract.test.mjs`

**Interfaces:**
- Produces `FINISHED_RECORDING_STATE` with `status`, `sessionId`, `size`, `configured`, and sanitized `error`.
- Consumes `SEND_LATEST_TO_TELEGRAM`, `OPEN_OPTIONS`, `RECORDING_READY`, and Telegram results.

- [ ] **Step 1: Extend failing contracts**

Add valid message cases for `SEND_LATEST_TO_TELEGRAM`, `OPEN_OPTIONS`, `DISCARD_FINISHED_RECORDING`, `SEND_RECORDING_TO_TELEGRAM`, `TELEGRAM_SEND_SUCCEEDED`, and `TELEGRAM_SEND_FAILED`; add invalid empty session/error cases.

Update worker contract assertions:

```js
assert.doesNotMatch(source, /chrome\.downloads\.download/);
assert.match(source, /type: "FINISHED_RECORDING_STATE"/);
assert.match(source, /chrome\.runtime\.openOptionsPage/);
assert.match(source, /nextLessonNumber:\s*lessonNumber \+ 1/);
assert.match(source, /lastSentLesson/);
assert.match(source, /status === "sending"/);
assert.match(source, /message\.sessionId === finishedRecordingState\.sessionId/);
```

Run focused tests and confirm failure on the removed-download/new-state contract.

- [ ] **Step 2: Add worker finished-recording state**

```js
let finishedRecordingState = {
  status: "unavailable", sessionId: null, size: 0, createdAt: null, configured: false, error: null,
};
let pendingTelegramSend = null;

async function hasTelegramConfig() {
  const { telegramSettings } = await chrome.storage.local.get("telegramSettings");
  const settings = normalizeTelegramSettings(telegramSettings);
  return Boolean(settings.botToken && settings.chatId);
}

async function broadcastFinishedRecordingState() {
  finishedRecordingState.configured = await hasTelegramConfig();
  for (const { port } of ports.values()) {
    port.postMessage({ type: "FINISHED_RECORDING_STATE", state: finishedRecordingState });
  }
}
```

- [ ] **Step 3: Replace `RECORDING_READY` download handling**

On a matching ready message, finish recording state and set:

```js
finishedRecordingState = {
  status: message.size > MAX_TELEGRAM_BYTES ? "too_large" : "ready",
  sessionId: message.sessionId,
  size: message.size,
  createdAt: message.createdAt,
  configured: await hasTelegramConfig(),
  error: message.size > MAX_TELEGRAM_BYTES
    ? "Recording too large for Telegram (50 MB max), trim it first."
    : null,
};
recordingCompletion?.resolve();
recordingCompletion = null;
await broadcastFinishedRecordingState();
```

Remove all `chrome.downloads.download` and `RELEASE_RECORDING_URL` logic.

- [ ] **Step 4: Add manual send coordination**

```js
async function sendLatestToTelegram() {
  if (finishedRecordingState.status !== "ready" && finishedRecordingState.status !== "failed") return;
  const stored = await chrome.storage.local.get("telegramSettings");
  const settings = normalizeTelegramSettings(stored.telegramSettings);
  if (!settings.botToken || !settings.chatId) return broadcastFinishedRecordingState();
  const lessonNumber = settings.nextLessonNumber;
  const sentAt = new Date();
  pendingTelegramSend = { sessionId: finishedRecordingState.sessionId, lessonNumber, sentAt };
  finishedRecordingState = { ...finishedRecordingState, status: "sending", error: null };
  await broadcastFinishedRecordingState();
  await chrome.runtime.sendMessage({
    target: "offscreen",
    type: "SEND_RECORDING_TO_TELEGRAM",
    sessionId: pendingTelegramSend.sessionId,
    botToken: settings.botToken,
    chatId: settings.chatId,
    caption: formatLessonCaption({ lessonNumber, date: sentAt, hashtags: settings.hashtags }),
  });
}
```

Route overlay Send and `OPEN_OPTIONS`. Disable new recording while status is `sending`; otherwise discard previous finished recording before starting.

- [ ] **Step 5: Handle Telegram results exactly once**

On matching success, write:

```js
await chrome.storage.local.set({
  telegramSettings: { ...settings, nextLessonNumber: lessonNumber + 1 },
  lastSentLesson: {
    lessonNumber,
    sentAt: pending.sentAt.toISOString(),
    messageId: message.messageId,
    method: message.method,
  },
});
finishedRecordingState = { ...finishedRecordingState, status: "sent", error: null };
pendingTelegramSend = null;
```

On matching failure, set `failed`, retain the session, and store only the sanitized error. Ignore stale session IDs and repeated success messages after `pendingTelegramSend` is cleared.

Broadcast config changes with `chrome.storage.onChanged` without ever broadcasting credentials.

- [ ] **Step 6: Verify and commit**

Run: `node --test tests/messages.test.mjs tests/recording-worker-contract.test.mjs tests/telegram.test.mjs`

Expected: all focused tests pass.

```bash
git add service-worker.js lib/messages.js tests/messages.test.mjs tests/recording-worker-contract.test.mjs
git commit -m "feat: coordinate Telegram lesson delivery"
```

---

### Task 5: Add Telegram controls to the overlay

**Files:**
- Modify: `content.js`
- Modify: `content.css`
- Modify: `tests/overlay-contract.test.mjs`

**Interfaces:**
- Consumes `FINISHED_RECORDING_STATE`.
- Produces `SEND_LATEST_TO_TELEGRAM` and `OPEN_OPTIONS`.

- [ ] **Step 1: Add failing overlay assertions**

```js
assert.match(js, /data-action="telegram"/);
assert.match(js, /data-action="settings"/);
assert.match(js, /FINISHED_RECORDING_STATE/);
assert.match(js, /SEND_LATEST_TO_TELEGRAM/);
assert.match(js, /OPEN_OPTIONS/);
assert.match(css, /\.telegram-row/);
```

Run: `node --test tests/overlay-contract.test.mjs`

Expected: FAIL on the missing Telegram control.

- [ ] **Step 2: Add compact controls**

Add a `.telegram-row` below Record containing a 36px Telegram button and 28px Settings button side-by-side so the control stack remains within the 240px overlay height. Use text/symbols already available in system fonts; add no image dependency.

Add local state:

```js
let finishedRecordingState = { status: "unavailable", configured: false, error: null };
```

- [ ] **Step 3: Render state and route actions**

```js
function renderFinishedRecordingState() {
  if (!shadow) return;
  const telegram = shadow.querySelector('[data-action="telegram"]');
  const settings = shadow.querySelector('[data-action="settings"]');
  const status = finishedRecordingState.status;
  telegram.hidden = status === "unavailable";
  settings.hidden = status === "unavailable" || finishedRecordingState.configured;
  telegram.disabled = !finishedRecordingState.configured || ["sending", "sent", "too_large"].includes(status);
  telegram.textContent = status === "sending" ? "…" : status === "sent" ? "✓" : "➤";
  telegram.title = status === "failed" ? "Retry Telegram send" : "Send latest recording to Telegram";
  if (finishedRecordingState.error) showError(finishedRecordingState.error, false);
}
```

Adjust `showError(message, showRetry = true)` so Telegram API errors do not display the camera/microphone Retry button. Route clicks:

```js
if (action === "telegram") safePost({ type: "SEND_LATEST_TO_TELEGRAM" });
if (action === "settings") safePost({ type: "OPEN_OPTIONS" });
```

On `FINISHED_RECORDING_STATE`, save and render. Render after mount and configuration updates.

- [ ] **Step 4: Verify and commit**

Run: `node --test tests/overlay-contract.test.mjs && npm test && npm run validate`

Expected: all tests and validation pass.

```bash
git add content.js content.css tests/overlay-contract.test.mjs
git commit -m "feat: add Telegram send controls"
```

---

### Task 6: Document and verify end to end

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update documentation**

Document manual Telegram-only sending, latest-recording replacement, no local download, options fields, lesson numbering, default hashtags, 50 MB limit, WebM document fallback, and token rotation/security. Do not include token-like examples.

- [ ] **Step 2: Run fresh verification**

Run: `npm test`

Expected: all tests pass with 0 failures.

Run: `npm run validate`

Expected: `Bubblegum validation passed`.

Run: `node --check content.js && node --check service-worker.js && node --check offscreen.js && node --check options.js`

Expected: exit 0.

Run: `git diff --check`

Expected: no output.

- [ ] **Step 3: Scan for credential leakage and removed downloads**

Run: `rg -n '\b[0-9]{8,}:[A-Za-z0-9_-]{20,}\b|chrome\.downloads|URL\.createObjectURL' -g '!docs/superpowers/**' .`

Expected: no output.

- [ ] **Step 4: Manual Chrome acceptance test**

1. Rotate the exposed token in BotFather.
2. Reload the unpacked extension and enter the new token, chat ID, next lesson `1`, and hashtags in Options.
3. Record and Stop a short clip; verify no local file downloads and Telegram becomes ready.
4. Press Telegram; verify sending then `Sent ✓`.
5. Confirm Telegram receives `French Lesson 1 — Duolingo` with local timestamp and hashtags.
6. Record/send another clip and confirm lesson 2.
7. Verify a failed send retains the latest clip for Retry and does not increment the lesson number.
8. Verify starting a newer recording replaces an older unsent clip.
9. Verify a recording over 50 MB performs no network request and shows the exact limit message.

- [ ] **Step 5: Commit documentation**

```bash
git add README.md
git commit -m "docs: explain Telegram lesson sending"
```
