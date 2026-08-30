# Bubblegum

Bubblegum is a lightweight Chrome extension that places a square webcam overlay in the upper-right corner of ordinary webpages. It is designed for recording lessons, presentations, tutorials, and screen demonstrations while keeping your camera visible inside Chrome.

![Bubblegum webcam overlay on Google](assets/bubblegum-preview.png)

## Features

- Draggable square webcam overlay that stays attached to the right edge
- Works across normal `http://` and `https://` pages
- Close button to stop the overlay and camera
- Zoom in and zoom out controls from 1× to 3×
- Mirrored camera preview
- One-click current-tab recording with webpage audio and microphone voice
- Manual Telegram delivery of the latest recording, with no automatic download
- Sequential French lesson captions and reusable Instagram/TikTok hashtags
- Telegram's 50 MB upload limit is checked before any upload begins
- No analytics, remote code, transcoding, or third-party runtime dependencies
- Isolated Shadow DOM interface that avoids conflicts with webpage styles

## Install

1. Download or clone this repository.
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select the Bubblegum project folder.
6. Pin Bubblegum from Chrome's extensions menu for easy access.

## Use

1. Open a normal webpage.
2. Click the Bubblegum toolbar icon to show the overlay.
3. If prompted, press **Retry**, then select **Enable Camera** on Bubblegum's permission page.
4. Use **+** and **−** to adjust the crop zoom.
5. Drag the camera image vertically to reposition it along the right edge.
6. Press **●** to record the current tab. If microphone access is blocked, press **Retry**, enable it on Bubblegum's microphone page, return to the tab, and press Record again.
7. Open **⚙ Telegram settings** and enter a Bot API token and chat ID. You can also choose the next lesson number and edit the hashtags. Credentials are stored only in `chrome.storage.local`.
8. Press **■** to stop. Bubblegum retains only that newest recording in browser memory and does not download it.
9. Press **➤** to send the latest recording manually. A successful send advances the lesson number; a failed send remains available to retry. Starting another recording replaces the previous unsent clip.
10. Use **×** to close the overlay and stop the camera. Closing Bubblegum discards any recording held in memory.

Bubblegum cannot run on protected Chrome pages such as `chrome://extensions`, Chrome settings, or the Chrome Web Store.

## Privacy

The live webcam preview requests video with audio explicitly disabled. Recording starts only when you press Record and captures the current tab, webpage audio, and microphone voice. Media stays in the extension's offscreen document until you send it manually, replace it with another recording, or close Bubblegum. Telegram is the only external upload destination.

Bot tokens are passwords. Create a dedicated bot, never commit its token, and revoke and replace a token immediately if it is pasted into a chat, issue, log, or source file. WebM is sent first with Telegram's `sendVideo`; Bubblegum retries with `sendDocument` only when Telegram reports that the video type or processing is unsupported.

## Development

Bubblegum uses Chrome Extensions Manifest V3 and browser-native JavaScript, HTML, CSS, WebRTC, Web Audio, MediaRecorder, Tab Capture, Offscreen, Storage, Scripting, `fetch`, and `FormData`. It does not use React or third-party runtime dependencies.

Run the automated checks with Node.js:

```bash
npm test
npm run validate
```

Chrome 116 or newer is required.
