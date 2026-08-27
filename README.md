# Bubblegum

Bubblegum is a lightweight Chrome extension that places a square webcam overlay in the upper-right corner of ordinary webpages. It is designed for recording lessons, presentations, tutorials, and screen demonstrations while keeping your camera visible inside Chrome.

![Bubblegum webcam overlay on Google](assets/bubblegum-preview.png)

## Features

- Fixed square webcam overlay with subtly rounded corners
- Works across normal `http://` and `https://` pages
- Close button to stop the overlay and camera
- Zoom in and zoom out controls from 1× to 3×
- Mirrored camera preview
- Camera-only permission flow—microphone access is never requested
- No recording, analytics, uploads, external services, or remote code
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
5. Use **×** to close the overlay and stop the camera.

Bubblegum cannot run on protected Chrome pages such as `chrome://extensions`, Chrome settings, or the Chrome Web Store.

## Privacy

Bubblegum requests webcam video with audio explicitly disabled. Camera frames stay on the device and are relayed only between the extension's local Chrome contexts. The extension does not record, save, analyze, or upload video.

## Development

Bubblegum uses Chrome Extensions Manifest V3 and browser-native JavaScript, HTML, CSS, WebRTC, Offscreen, Storage, and Scripting APIs. It does not use React or third-party runtime dependencies.

Run the automated checks with Node.js:

```bash
npm test
npm run validate
```

Chrome 116 or newer is required.
