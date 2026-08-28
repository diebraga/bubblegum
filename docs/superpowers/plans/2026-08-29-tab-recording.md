# Current-tab Recording Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Record/Stop control that records the current tab, webpage audio, and microphone voice, then immediately downloads a local WebM file.

**Architecture:** The content overlay remains a thin UI client. The service worker owns the single-session recording state and trusted tab identity, while the existing offscreen document consumes the tab stream, mixes tab and microphone audio, runs `MediaRecorder`, and hands a temporary Blob URL back to the worker for download.

**Tech Stack:** Chrome Extension Manifest V3 (Chrome 116+), `chrome.tabCapture`, `chrome.offscreen`, `chrome.downloads`, Media Streams, Web Audio, MediaRecorder, native ES modules, Node.js test runner.

## Global Constraints

- Capture only the HTTP(S) tab associated with the overlay that initiated recording.
- Include the visible Bubblegum overlay, webpage audio, and microphone audio.
- Keep webpage audio audible locally; never route microphone audio to speakers.
- Permit only one `starting`, `recording`, or `stopping` session at a time.
- Save immediately as `bubblegum-YYYY-MM-DD-HHMMSS.webm`; no preview or upload.
- Keep recording state transient and out of `chrome.storage`.
- Reuse the single existing offscreen document and preserve the webcam relay.
- Finalize before closing Bubblegum or the offscreen document whenever possible.
- Ignore stale asynchronous messages by validating every session ID.

## File map

- Create `lib/recording.js`: pure recording-state, filename, time-format, and codec helpers.
- Create `tests/recording.test.mjs`: deterministic unit tests for those helpers.
- Modify `lib/messages.js` and `tests/messages.test.mjs`: validate recording commands and internal session messages.
- Modify `manifest.json`: add `tabCapture` and `downloads` permissions.
- Modify `offscreen.js` and `tests/static-safety.test.mjs`: capture/mix/record/finalize media while keeping webcam capture video-only.
- Modify `service-worker.js` and add `tests/recording-worker-contract.test.mjs`: coordinate trusted tab capture, download, lifecycle, and state broadcasts.
- Modify `content.js`, `content.css`, and `tests/overlay-contract.test.mjs`: add Record/Stop UI, elapsed time, errors, and accessibility states.
- Modify `README.md`: document local tab recording and permissions.

---

### Task 1: Add pure recording contracts and permissions

**Files:**
- Create: `lib/recording.js`
- Create: `tests/recording.test.mjs`
- Modify: `lib/messages.js:1-24`
- Modify: `tests/messages.test.mjs:6-36`
- Modify: `manifest.json:7`

**Interfaces:**
- Produces: `initialRecordingState`, `beginRecording(state, details)`, `markRecordingStarted(state, sessionId, startedAt)`, `markRecordingStopping(state, sessionId)`, `finishRecording(state, sessionId, error?)`, `formatElapsed(ms)`, `formatRecordingFilename(date)`, and `selectRecordingMimeType(isSupported)`.
- Produces validated recording message types with non-empty `sessionId`, `streamId`, and `url` where required.

- [ ] **Step 1: Write failing helper tests in `tests/recording.test.mjs`**

```js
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
  assert.equal(
    formatRecordingFilename(new Date("2026-08-29T14:05:09Z")),
    "bubblegum-2026-08-29-140509.webm",
  );
});

test("selects the first supported WebM codec", () => {
  assert.equal(selectRecordingMimeType((type) => type.includes("vp8")), "video/webm;codecs=vp8,opus");
  assert.equal(selectRecordingMimeType(() => false), "");
});
```

- [ ] **Step 2: Run the helper tests and verify RED**

Run: `node --test tests/recording.test.mjs`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `lib/recording.js`.

- [ ] **Step 3: Create `lib/recording.js`**

```js
export const initialRecordingState = Object.freeze({
  status: "idle",
  sessionId: null,
  ownerPeerId: null,
  ownerTabId: null,
  startedAt: null,
  error: null,
});

export function beginRecording(state, details) {
  if (state.status !== "idle") return state;
  return { ...initialRecordingState, ...details, status: "starting" };
}

export function markRecordingStarted(state, sessionId, startedAt) {
  if (state.sessionId !== sessionId || state.status !== "starting") return state;
  return { ...state, status: "recording", startedAt };
}

export function markRecordingStopping(state, sessionId) {
  if (state.sessionId !== sessionId || !["starting", "recording"].includes(state.status)) return state;
  return { ...state, status: "stopping" };
}

export function finishRecording(state, sessionId, error = null) {
  if (state.sessionId !== sessionId) return state;
  return error ? { ...initialRecordingState, error } : { ...initialRecordingState };
}

export function formatElapsed(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

export function formatRecordingFilename(date = new Date()) {
  return `bubblegum-${date.toISOString().replace(/T/, "-").replace(/:/g, "").slice(0, 17)}.webm`;
}

export function selectRecordingMimeType(isSupported) {
  return ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus"].find(isSupported) || "";
}
```

- [ ] **Step 4: Extend message validation test-first**

Add these valid cases to `tests/messages.test.mjs`:

```js
{ type: "START_RECORDING" },
{ type: "STOP_RECORDING" },
{ type: "START_RECORDING", sessionId: "s1", streamId: "stream-1" },
{ type: "STOP_RECORDING", sessionId: "s1" },
{ type: "RELEASE_RECORDING_URL", sessionId: "s1" },
{ type: "RECORDING_STARTED", sessionId: "s1" },
{ type: "RECORDING_READY", sessionId: "s1", url: "blob:chrome-extension://recording", filename: "bubblegum.webm" },
{ type: "RECORDING_ERROR", sessionId: "s1", error: "Microphone permission was denied." },
```

Add these invalid cases:

```js
{ type: "START_RECORDING", sessionId: "", streamId: "stream-1" },
{ type: "RECORDING_READY", sessionId: "s1", url: "" },
{ type: "RECORDING_ERROR", sessionId: "s1", error: "" },
```

Run: `node --test tests/messages.test.mjs`

Expected: FAIL because recording types are not accepted.

- [ ] **Step 5: Implement the message rules in `lib/messages.js`**

Add `START_RECORDING` and `STOP_RECORDING` to `SIMPLE_TYPES`, while treating payload-bearing variants before the simple-type check:

```js
const SESSION_TYPES = new Set(["STOP_RECORDING", "RELEASE_RECORDING_URL", "RECORDING_STARTED"]);

function hasSessionId(message) {
  return typeof message.sessionId === "string" && message.sessionId.length > 0;
}
```

Insert in `isValidMessage()` before `SIMPLE_TYPES.has(...)`:

```js
if (message.type === "START_RECORDING" && "sessionId" in message) {
  return hasSessionId(message) && typeof message.streamId === "string" && message.streamId.length > 0;
}
if (SESSION_TYPES.has(message.type) && "sessionId" in message) return hasSessionId(message);
if (message.type === "RECORDING_READY") {
  return hasSessionId(message)
    && typeof message.url === "string" && message.url.startsWith("blob:")
    && typeof message.filename === "string" && message.filename.endsWith(".webm");
}
if (message.type === "RECORDING_ERROR") {
  return hasSessionId(message) && typeof message.error === "string" && message.error.length > 0;
}
```

- [ ] **Step 6: Add manifest permissions**

Replace the permissions array with:

```json
"permissions": ["activeTab", "downloads", "offscreen", "scripting", "storage", "tabCapture"]
```

- [ ] **Step 7: Verify and commit Task 1**

Run: `node --test tests/recording.test.mjs tests/messages.test.mjs`

Expected: all focused tests pass with 0 failures.

```bash
git add manifest.json lib/messages.js lib/recording.js tests/messages.test.mjs tests/recording.test.mjs
git commit -m "feat: add recording contracts"
```

---

### Task 2: Build the offscreen recording pipeline

**Files:**
- Modify: `offscreen.js`
- Modify: `tests/static-safety.test.mjs`

**Interfaces:**
- Consumes: `{ target: "offscreen", type: "START_RECORDING", sessionId, streamId }`, `STOP_RECORDING`, and `RELEASE_RECORDING_URL`.
- Produces: `RECORDING_STARTED`, `RECORDING_READY`, or `RECORDING_ERROR` messages targeted to the worker.
- Preserves: `getCameraStream()` with `audio: false` and all existing WebRTC peer behavior.

- [ ] **Step 1: Replace the static safety test with separate camera and recorder contracts**

```js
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
```

Run: `node --test tests/static-safety.test.mjs`

Expected: FAIL on the first missing tab-recording assertion.

- [ ] **Step 2: Add recording imports and state to `offscreen.js`**

```js
import { formatRecordingFilename, selectRecordingMimeType } from "./lib/recording.js";

const peers = new Map();
let cameraStream = null;
let recording = null;
```

- [ ] **Step 3: Add capture, mixing, and recorder startup**

```js
async function startRecording(sessionId, streamId) {
  if (recording) throw new Error("Another recording is already active.");
  let tabStream;
  let microphoneStream;
  let audioContext;
  try {
    tabStream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
      video: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
    });
    microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    audioContext = new AudioContext();
    const mixedAudio = audioContext.createMediaStreamDestination();
    const tabSource = audioContext.createMediaStreamSource(tabStream);
    const microphoneSource = audioContext.createMediaStreamSource(microphoneStream);
    tabSource.connect(mixedAudio);
    tabSource.connect(audioContext.destination);
    microphoneSource.connect(mixedAudio);
    const output = new MediaStream([
      ...tabStream.getVideoTracks(),
      ...mixedAudio.stream.getAudioTracks(),
    ]);
    const mimeType = selectRecordingMimeType(MediaRecorder.isTypeSupported.bind(MediaRecorder));
    const recorder = new MediaRecorder(output, mimeType ? { mimeType } : undefined);
    recording = { sessionId, recorder, chunks: [], tabStream, microphoneStream, audioContext, url: null };
    recorder.ondataavailable = ({ data }) => { if (data.size) recording?.chunks.push(data); };
    recorder.onstop = finalizeRecording;
    recorder.onerror = () => failRecording(sessionId, "Bubblegum could not encode the recording.");
    recorder.start(1000);
    chrome.runtime.sendMessage({ target: "worker", type: "RECORDING_STARTED", sessionId });
  } catch (error) {
    for (const track of [...(tabStream?.getTracks() || []), ...(microphoneStream?.getTracks() || [])]) track.stop();
    await audioContext?.close().catch(() => {});
    const message = error?.name === "NotAllowedError"
      ? "Microphone permission is required to record your voice."
      : "Bubblegum could not start tab recording. Click the toolbar icon again and retry.";
    chrome.runtime.sendMessage({ target: "worker", type: "RECORDING_ERROR", sessionId, error: message });
  }
}
```

- [ ] **Step 4: Add finalization and cleanup**

```js
function stopRecording(sessionId) {
  if (recording?.sessionId === sessionId && recording.recorder.state !== "inactive") recording.recorder.stop();
}

async function finalizeRecording() {
  if (!recording) return;
  const current = recording;
  for (const track of [...current.tabStream.getTracks(), ...current.microphoneStream.getTracks()]) track.stop();
  await current.audioContext.close().catch(() => {});
  const blob = new Blob(current.chunks, { type: current.recorder.mimeType || "video/webm" });
  current.url = URL.createObjectURL(blob);
  chrome.runtime.sendMessage({
    target: "worker",
    type: "RECORDING_READY",
    sessionId: current.sessionId,
    url: current.url,
    filename: formatRecordingFilename(),
  });
}

function releaseRecordingUrl(sessionId) {
  if (recording?.sessionId !== sessionId) return;
  if (recording.url) URL.revokeObjectURL(recording.url);
  recording = null;
}

function failRecording(sessionId, error) {
  if (recording?.sessionId !== sessionId) return;
  for (const track of [...recording.tabStream.getTracks(), ...recording.microphoneStream.getTracks()]) track.stop();
  recording.audioContext.close().catch(() => {});
  recording = null;
  chrome.runtime.sendMessage({ target: "worker", type: "RECORDING_ERROR", sessionId, error });
}
```

- [ ] **Step 5: Route new messages without altering camera routes**

Add to the existing runtime listener:

```js
if (message.type === "START_RECORDING") startRecording(message.sessionId, message.streamId);
if (message.type === "STOP_RECORDING") stopRecording(message.sessionId);
if (message.type === "RELEASE_RECORDING_URL") releaseRecordingUrl(message.sessionId);
```

Change `stopAll()` to stop the recorder first when present; only close the offscreen document after the worker has received recording completion.

- [ ] **Step 6: Verify and commit Task 2**

Run: `node --test tests/static-safety.test.mjs tests/recording.test.mjs`

Expected: all tests pass.

```bash
git add offscreen.js tests/static-safety.test.mjs
git commit -m "feat: record tab and mixed audio offscreen"
```

---

### Task 3: Coordinate capture and download in the service worker

**Files:**
- Modify: `service-worker.js`
- Create: `tests/recording-worker-contract.test.mjs`

**Interfaces:**
- Consumes: trusted `{ port, tabId }` entries and overlay `START_RECORDING`/`STOP_RECORDING` commands.
- Produces: `RECORDING_STATE` broadcasts and offscreen commands keyed by `sessionId`.
- Calls: `chrome.tabCapture.getMediaStreamId({ targetTabId })` and `chrome.downloads.download({ url, filename, saveAs: false })`.

- [ ] **Step 1: Write the failing worker contract test**

```js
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
```

Run: `node --test tests/recording-worker-contract.test.mjs`

Expected: FAIL on trusted tab storage.

- [ ] **Step 2: Import helpers and store trusted port metadata**

Import the recording helpers from `lib/recording.js`. Change `ports.set(peerId, port)` to:

```js
ports.set(peerId, { port, tabId: port.sender?.tab?.id ?? null });
```

Update every loop/read of `ports` to use `.port`, and initialize:

```js
let recordingState = { ...initialRecordingState };
let recordingCompletion = null;

function createDeferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
```

- [ ] **Step 3: Add state broadcasting and start/stop coordination**

Implement these worker functions:

```js
function broadcastRecordingState() {
  for (const { port } of ports.values()) port.postMessage({ type: "RECORDING_STATE", state: recordingState });
}

async function startRecording(peerId) {
  if (recordingState.status !== "idle") return broadcastRecordingState();
  const owner = ports.get(peerId);
  if (!Number.isInteger(owner?.tabId)) return;
  const sessionId = crypto.randomUUID();
  recordingState = beginRecording(recordingState, { sessionId, ownerPeerId: peerId, ownerTabId: owner.tabId });
  recordingCompletion = createDeferred();
  broadcastRecordingState();
  try {
    await ensureOffscreenDocument();
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: owner.tabId });
    await chrome.runtime.sendMessage({ target: "offscreen", type: "START_RECORDING", sessionId, streamId });
  } catch {
    recordingState = finishRecording(recordingState, sessionId, "Click the Bubblegum toolbar icon again on this tab, then retry recording.");
    recordingCompletion.resolve();
    recordingCompletion = null;
    broadcastRecordingState();
  }
}

async function stopRecording(peerId = null) {
  if (recordingState.status === "idle") return;
  if (peerId && recordingState.ownerPeerId !== peerId) return;
  const sessionId = recordingState.sessionId;
  recordingState = markRecordingStopping(recordingState, sessionId);
  broadcastRecordingState();
  await chrome.runtime.sendMessage({ target: "offscreen", type: "STOP_RECORDING", sessionId });
}
```

- [ ] **Step 4: Add offscreen completion handlers**

Create an `async function handleWorkerMessage(message)` and route worker-targeted messages into it. Its recording branches are:

```js
if (message.type === "RECORDING_STARTED" && message.sessionId === recordingState.sessionId) {
  recordingState = markRecordingStarted(recordingState, message.sessionId, Date.now());
  broadcastRecordingState();
  return;
}
if (message.type === "RECORDING_READY" && message.sessionId === recordingState.sessionId) {
  try {
    await chrome.downloads.download({ url: message.url, filename: message.filename, saveAs: false });
    recordingState = finishRecording(recordingState, message.sessionId);
  } catch {
    recordingState = finishRecording(recordingState, message.sessionId, "Bubblegum could not save the recording.");
  } finally {
    chrome.runtime.sendMessage({ target: "offscreen", type: "RELEASE_RECORDING_URL", sessionId: message.sessionId });
    recordingCompletion?.resolve();
    recordingCompletion = null;
    broadcastRecordingState();
  }
  return;
}
if (message.type === "RECORDING_ERROR" && message.sessionId === recordingState.sessionId) {
  recordingState = finishRecording(recordingState, message.sessionId, message.error);
  recordingCompletion?.resolve();
  recordingCompletion = null;
  broadcastRecordingState();
  return;
}
```

Keep the Chrome listener synchronous for Chrome 116 compatibility:

```js
chrome.runtime.onMessage.addListener((message) => {
  if (message?.target !== "worker") return;
  handleWorkerMessage(message);
});
```

- [ ] **Step 5: Route overlay commands and lifecycle stops**

In the port listener:

```js
if (routedMessage.type === "START_RECORDING") return startRecording(peerId);
if (routedMessage.type === "STOP_RECORDING") return stopRecording(peerId);
```

On owner disconnect:

```js
if (recordingState.ownerPeerId === peerId) stopRecording(peerId);
```

Before disabling Bubblegum or closing the offscreen document, call `stopRecording()` and await `recordingCompletion.promise` with a bounded 10-second timeout. Do not send the existing global `STOP` or call `closeDocument()` until that wait completes.

- [ ] **Step 6: Verify and commit Task 3**

Run: `node --test tests/recording-worker-contract.test.mjs tests/messages.test.mjs tests/recording.test.mjs`

Expected: all tests pass.

```bash
git add service-worker.js tests/recording-worker-contract.test.mjs
git commit -m "feat: coordinate tab recording and download"
```

---

### Task 4: Add Record/Stop UI and elapsed time

**Files:**
- Modify: `content.js`
- Modify: `content.css`
- Modify: `tests/overlay-contract.test.mjs`

**Interfaces:**
- Consumes: `RECORDING_STATE` messages with `{ status, ownerPeerId, startedAt, error }`.
- Produces: `START_RECORDING` and `STOP_RECORDING` port messages.

- [ ] **Step 1: Add failing overlay assertions**

Add to `tests/overlay-contract.test.mjs`:

```js
assert.match(js, /data-action="record"/);
assert.match(js, /START_RECORDING/);
assert.match(js, /STOP_RECORDING/);
assert.match(js, /RECORDING_STATE/);
assert.match(js, /setInterval/);
assert.match(js, /clearInterval/);
assert.match(css, /button\[data-action="record"\]\.recording/);
```

Run: `node --test tests/overlay-contract.test.mjs`

Expected: FAIL on the missing record button.

- [ ] **Step 2: Add record styles and markup**

Mirror these styles in both embedded `OVERLAY_CSS` and `content.css`:

```css
button:disabled { cursor: wait; opacity: .72; }
button[data-action="record"] { position: relative; color: #f87171; }
button[data-action="record"].recording { background: #dc2626; color: white; }
.recording-time { display: block; margin-top: -4px; color: white; font: 600 10px/1 monospace; text-align: center; }
.recording-time[hidden] { display: none; }
```

Add after zoom-out:

```html
<button data-action="record" title="Start recording" aria-label="Start recording">●</button>
<span class="recording-time" hidden>00:00</span>
```

- [ ] **Step 3: Add UI state and timer functions**

```js
let peerId = null;
let recordingState = { status: "idle", ownerPeerId: null, startedAt: null, error: null };
let recordingTimer = null;

function stopRecordingTimer() {
  if (recordingTimer) clearInterval(recordingTimer);
  recordingTimer = null;
}

function renderRecordingState() {
  if (!shadow) return;
  const button = shadow.querySelector('[data-action="record"]');
  const time = shadow.querySelector(".recording-time");
  const owned = recordingState.ownerPeerId === peerId;
  const active = owned && recordingState.status === "recording";
  button.disabled = ["starting", "stopping"].includes(recordingState.status) || (!owned && recordingState.status !== "idle");
  button.classList.toggle("recording", active);
  button.textContent = active ? "■" : "●";
  button.title = active ? "Stop and save recording" : "Start recording";
  button.setAttribute("aria-label", button.title);
  time.hidden = !active;
  stopRecordingTimer();
  if (active) {
    const update = () => { time.textContent = formatElapsed(Date.now() - recordingState.startedAt); };
    update();
    recordingTimer = setInterval(update, 1000);
  }
  if (recordingState.error) showError(recordingState.error);
}
```

Because `content.js` is not a module, add a small local `formatElapsed()` equivalent rather than importing the helper.

- [ ] **Step 4: Wire clicks, messages, and cleanup**

In the click handler:

```js
if (action === "record") {
  hideError();
  safePost({ type: recordingState.status === "recording" ? "STOP_RECORDING" : "START_RECORDING" });
}
```

On `STATE`, save `message.peerId` when present. Add:

```js
if (message.type === "RECORDING_STATE") {
  recordingState = message.state;
  renderRecordingState();
}
```

Call `renderRecordingState()` after mounting and `stopRecordingTimer()` during unmount.

- [ ] **Step 5: Verify and commit Task 4**

Run: `node --test tests/overlay-contract.test.mjs`

Expected: 1 test passes.

Run: `npm test && npm run validate`

Expected: complete suite and validation pass with 0 failures.

```bash
git add content.js content.css tests/overlay-contract.test.mjs
git commit -m "feat: add recording controls to overlay"
```

---

### Task 5: Document and verify the complete workflow

**Files:**
- Modify: `README.md`

**Interfaces:**
- Produces: user documentation and evidence that the extension records only the selected tab locally.

- [ ] **Step 1: Update README features, usage, and privacy**

Add bullets describing current-tab video, webpage plus microphone audio, immediate local WebM download, the Record/Stop control, first-run microphone permission, and the absence of uploads. State that protected Chrome pages cannot be captured.

- [ ] **Step 2: Run fresh automated verification**

Run: `npm test`

Expected: all tests pass with 0 failures.

Run: `npm run validate`

Expected: `Bubblegum validation passed`.

Run: `git diff --check`

Expected: no output.

- [ ] **Step 3: Perform Chrome manual verification**

Reload the unpacked extension, click its toolbar icon on a normal HTTPS page, and verify:

1. Record requests microphone permission on first use.
2. The button changes through starting, recording, and stopping; elapsed time advances.
3. Page interaction and vertical Bubblegum dragging continue while recording.
4. Page audio remains audible.
5. Stop downloads exactly one timestamped WebM without a preview.
6. Playback contains the current tab and visible Bubblegum overlay, plus both webpage and microphone audio.
7. A second tab cannot start a concurrent recording.
8. Closing Bubblegum or the owner tab saves the buffered recording when possible.
9. Denied microphone and stale tab authorization produce actionable errors and return to idle.

- [ ] **Step 4: Commit documentation**

```bash
git add README.md
git commit -m "docs: explain local tab recording"
```
