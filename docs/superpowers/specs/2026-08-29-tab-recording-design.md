# Current-tab recording with mixed audio

## Goal

Add one-click recording controls to Bubblegum so a user can capture only the current browser tab, including the visible Bubblegum camera overlay, webpage audio, and microphone voice. Stopping the recording immediately saves a local `.webm` file.

## User experience

- A Record control appears with the existing close and zoom controls.
- Pressing Record starts capture of the tab that owns the clicked overlay. Only one recording may run at a time.
- While capture is starting, the control is disabled and communicates that work is in progress.
- While recording, the control becomes a red Stop control and shows elapsed time in `mm:ss` format.
- Pressing Stop finalizes the recording and immediately downloads it as `bubblegum-YYYY-MM-DD-HHMMSS.webm`.
- There is no preview, upload, or cloud service.
- Closing Bubblegum while recording requests a graceful stop and save before the overlay and camera session close.
- Closing or losing the captured tab stops capture and saves the successfully buffered portion when possible.
- Capture, microphone, recorder, or download failures return the control to idle and show a specific, actionable error in the existing overlay error surface.

## Capture boundaries and permissions

The implementation uses `chrome.tabCapture` and targets the tab associated with the overlay port that initiated recording. It does not offer or capture another tab, browser window, or desktop screen. Protected Chrome pages remain unsupported.

The manifest adds `tabCapture` and `downloads`; the existing `offscreen`, `activeTab`, `scripting`, and `storage` permissions remain. The microphone is requested through `getUserMedia()` only after the user presses Record. Chrome may display its microphone permission UI the first time.

If Chrome no longer considers the tab authorized for `tabCapture`, the overlay explains that the user must click the Bubblegum toolbar icon again on that tab. The design does not silently fall back to whole-screen capture or a source picker.

## Architecture

### Content overlay

`content.js` owns the Record/Stop control, elapsed-time presentation, and user-visible recording errors. It sends `START_RECORDING` or `STOP_RECORDING` over its existing long-lived port and renders worker messages describing the recording state. It does not directly access captured streams, construct files, or persist recording state.

The worker reports one of four states: `idle`, `starting`, `recording`, or `stopping`. The recording owner also receives the recording start timestamp so elapsed time can be calculated locally without high-frequency worker messages.

### Service worker

`service-worker.js` is the recording coordinator and source of truth. It associates every overlay port with its trusted `sender.tab.id`, rejects recording requests without a normal HTTP(S) tab, and allows only one active or starting recording session.

For a start request, the worker:

1. marks the initiating peer and tab as `starting`;
2. ensures the existing offscreen document is open;
3. requests a one-use stream ID with `chrome.tabCapture.getMediaStreamId({ targetTabId })`;
4. sends the stream ID and recording session ID to the offscreen document; and
5. broadcasts state transitions back to overlays.

For Stop or Close, the worker asks the offscreen document to finalize first. It does not close the offscreen document until recording completion has been acknowledged, because the same document owns the buffered recording and the camera relay.

The worker uses `chrome.downloads.download()` for the final Blob URL and acknowledges completion before the offscreen document revokes that URL. Download filename generation is deterministic and sanitized. If a download fails, the worker reports the failure and still instructs the offscreen document to release the URL and media resources.

### Offscreen media pipeline

The existing `offscreen.html` and `offscreen.js` are extended; no second offscreen document is created because Chrome permits only one per normal extension profile.

On start, the offscreen document consumes the tab stream ID with `getUserMedia()` to obtain the tab video and tab audio. It separately requests a microphone-only stream. An `AudioContext` mixes tab audio and microphone audio into one `MediaStreamDestination`. Tab audio is also connected to the normal audio destination so the webpage remains audible; microphone audio is never routed to the speakers, avoiding feedback.

The final stream contains exactly one tab video track and the mixed audio track. `MediaRecorder` prefers a supported WebM codec in this order:

1. `video/webm;codecs=vp9,opus`
2. `video/webm;codecs=vp8,opus`
3. browser-default WebM

Recorded chunks remain in memory until stop. This initial version intentionally does not provide pause/resume, trimming, long-recording disk streaming, alternate formats, quality settings, or recovery after a browser crash.

When recording stops, the offscreen document creates one Blob and a temporary Blob URL, sends that URL plus the filename to the worker, and retains it until it receives a cleanup acknowledgement. It then stops only the tab-capture and microphone tracks, closes the recording audio graph, clears buffered chunks, and leaves the independent webcam stream and peer connections intact.

## State and messaging

The recording session is transient and is not written to `chrome.storage`. The existing persistent Bubblegum state remains limited to overlay enablement and zoom.

New validated messages include:

- overlay to worker: `START_RECORDING`, `STOP_RECORDING`;
- worker to offscreen: `START_RECORDING` with session and stream IDs, `STOP_RECORDING` with session ID, and `RELEASE_RECORDING_URL`;
- offscreen to worker: `RECORDING_STARTED`, `RECORDING_READY`, and `RECORDING_ERROR`;
- worker to overlays: `RECORDING_STATE` with status, owning peer identifier, optional start time, and optional error.

Every asynchronous recording message carries a session ID. Late messages from a previous session are ignored so a stopped or failed recording cannot overwrite the state of a newer one.

## Lifecycle and failure handling

- A second start request while state is `starting`, `recording`, or `stopping` is rejected with an already-recording message.
- A stop request is idempotent; repeated Stop presses do not create multiple downloads.
- If tab capture fails before recording starts, any acquired streams are stopped and state returns to `idle`.
- If microphone access is denied, tab capture is stopped and the user receives a microphone-specific error.
- If `MediaRecorder` raises an error, the buffered recording is finalized when possible and all recording-only resources are released.
- If the owner port disconnects or its tab closes, the worker requests stop and save.
- If the overlay is closed normally, recording finalization completes before the offscreen camera document is eligible to close.
- Browser shutdown and extension reload cannot guarantee recovery because buffered chunks are intentionally held only in memory.

## Testing and verification

Automated tests cover message validation, recording state transitions, single-session enforcement, trusted tab targeting, offscreen creation reasons, audio mixing structure, codec fallback, download handoff and URL release, cleanup, and preservation of the existing webcam-only relay.

Manual Chrome verification covers first-run microphone permission, current-tab-only video, visibility of the Bubblegum overlay in the captured output, webpage and microphone audio together, continued local playback of webpage audio, timer and button states, immediate download, Stop idempotency, close-while-recording behavior, owner-tab closure, navigation, and clear recovery from denied permissions.

## Privacy

Tab pixels and audio remain in browser-managed media streams and local memory until the file is downloaded. Bubblegum does not inspect, upload, analyze, or retain the recording after resource cleanup.
