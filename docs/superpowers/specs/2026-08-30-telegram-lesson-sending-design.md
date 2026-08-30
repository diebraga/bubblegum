# Telegram lesson sending

## Goal

Allow the user to manually send the most recently completed Bubblegum recording to a configured Telegram chat, labeled with a sequential French lesson number and reusable social-media hashtags. The recording is not downloaded locally.

## Security and configuration

The bot token is a secret and must never be included in source code, tests, documentation examples, commits, logs, or error messages. The token previously shared in conversation must be revoked through BotFather before testing.

Bubblegum adds a Chrome options page with local-only fields for:

- bot token;
- chat ID;
- next lesson number, defaulting to `1`; and
- caption hashtags, prefilled with `#French #LearnFrench #FrenchLearning #Duolingo #LanguageLearning #StudyFrench #FrenchLesson #InstagramReels #TikTokLearning`.

These values are stored in `chrome.storage.local`. The token field uses password-style masking. Saving requires a positive integer lesson number; token and chat ID may remain empty so the rest of Bubblegum continues to work without Telegram.

The manifest adds `https://api.telegram.org/*` to `host_permissions` and registers the options page. Because finished videos are no longer downloaded locally, the existing `downloads` permission and download logic are removed.

## Finished-recording lifecycle

The offscreen document already owns the final recording Blob, so it retains that Blob in memory after Stop instead of creating a local download. At most one finished recording exists:

- a newly completed recording replaces and releases the previous unsent recording;
- starting a new recording also releases the previous finished Blob so the interface can never send an older lesson accidentally;
- a successful Telegram send releases the Blob and marks it sent;
- a failed send retains the Blob for retry;
- closing Bubblegum, reloading the extension, or closing Chrome releases the in-memory Blob without sending it;
- recordings are never persisted to disk, IndexedDB, Chrome storage, or an external service other than an explicit Telegram send.

The service worker stores only small metadata about the latest recording: session ID, size, creation time, availability, and send status. The Blob itself never crosses extension messaging boundaries.

## Overlay behavior

After a recording finishes, a Telegram control appears beside the recording controls for the latest finished recording only.

States are:

- `unavailable`: no finished recording exists;
- `ready`: latest Blob can be sent;
- `sending`: upload is active and duplicate clicks are disabled;
- `sent`: Telegram accepted the recording; show `Sent ✓` and keep sending disabled;
- `failed`: show Telegram's API error text and allow Retry;
- `too_large`: show `Recording too large for Telegram (50 MB max), trim it first.` and disable sending.

If the token or chat ID is empty, sending is disabled and a Settings control opens the options page. Settings are never displayed inside the webpage overlay.

There is no automatic send. Every upload requires pressing the Telegram button after Stop.

## Lesson numbering and captions

The service worker reads `nextLessonNumber` at send time and reserves no number before the upload succeeds. It builds this caption, using local time:

```text
French Lesson {N} — Duolingo
{YYYY-MM-DD HH:mm}

{hashtags}
```

Caption whitespace is normalized and the result is limited to Telegram's 1024-character caption maximum. After Telegram confirms success, the worker atomically:

1. stores `nextLessonNumber + 1`;
2. stores `lastSentLesson` with lesson number, ISO timestamp, Telegram message ID, and delivery method (`video` or `document`); and
3. broadcasts the `sent` state.

Failed uploads do not increment the counter. Duplicate clicks and stale session responses cannot increment it twice. The options page displays the last successfully sent lesson summary but does not maintain a full history.

## Telegram upload pipeline

The service worker reads configuration and sends a sanitized upload request to the offscreen document. Upload occurs there because that context owns the Blob, preventing expensive Blob serialization and avoiding cross-context Blob URL assumptions.

Before any network request, the offscreen document checks `blob.size <= 50 * 1024 * 1024`. The 50 MB limit matches Telegram Bot API multipart uploads for `sendVideo` and `sendDocument` as of this design.

The offscreen document constructs `FormData` with:

- `chat_id`;
- `caption`; and
- `video`, containing the WebM Blob and a `.webm` filename.

It sends `POST https://api.telegram.org/bot{token}/sendVideo`. It parses both HTTP failures and Telegram JSON responses where `ok` is false. If the response specifically indicates unsupported media type, invalid video content, or video processing failure, it retries once at `/sendDocument` using the field name `document`. Authentication, chat, rate-limit, network, and other errors do not fall back because a second request would not help.

The offscreen document returns only sanitized results to the worker: success with Telegram message ID and delivery method, or failure with Telegram's description. It must never include the request URL or token in a user-visible error or console output.

## Messaging and stale-session protection

New messages include:

- overlay to worker: `SEND_LATEST_TO_TELEGRAM`, `OPEN_OPTIONS`;
- worker to offscreen: `SEND_RECORDING_TO_TELEGRAM` with session ID, chat ID, token, caption, and filename;
- offscreen to worker: `TELEGRAM_SEND_SUCCEEDED`, `TELEGRAM_SEND_FAILED`;
- worker to overlays: `FINISHED_RECORDING_STATE` with availability, size, status, and sanitized error.

Every send message carries the recording session ID. The worker and offscreen document ignore messages that do not match the current finished recording, preventing a replaced recording or late network response from changing the lesson counter or UI.

## Failure handling

- Missing configuration: no network request; show Settings.
- Recording over 50 MB: no network request; show the exact size-limit message.
- Network failure: retain Blob and show a retryable failure.
- Telegram `401` or invalid-token response: retain Blob and show the API description without exposing the token.
- Invalid chat or bot membership: retain Blob and show the API description.
- Rate limit: retain Blob and show the API description; the user may retry later.
- Unsupported WebM video: retry exactly once as a document.
- A second Send press while sending: ignored.
- A new recording while sending: disallowed until the current send finishes, preventing replacement of a Blob used by an active request.

## Testing and verification

Automated tests cover configuration defaults without credentials, options validation, manifest host permissions, removal of local download behavior, 50 MB rejection, caption formatting, lesson counter increments only on success, duplicate/stale response protection, multipart field names, specific video-to-document fallback, error sanitization, latest-recording replacement, and overlay states.

Manual verification uses a newly rotated bot token entered through options: record a short clip, Stop, press Telegram, confirm it appears in the configured chat as `French Lesson 1 — Duolingo`, verify tags and timestamp, record and send a second clip as lesson 2, and verify no local video download occurs.

## Privacy

The recording remains in extension memory until the user sends it, replaces it, closes Bubblegum, or reloads Chrome. Pressing Telegram is the only action that transmits the Blob. No recording data is sent to any other service.
