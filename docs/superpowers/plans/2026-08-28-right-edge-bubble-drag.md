# Right-edge Bubble Dragging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users drag the webcam bubble vertically along the right edge and leave it exactly where released.

**Architecture:** Keep drag state inside the existing `content.js` overlay instance. Pointer Events on the camera viewport update only the fixed host's `top` style, while a single clamping function keeps the complete 284-by-240 overlay within 16-pixel viewport margins; resize and lifecycle cleanup reuse the same state boundaries.

**Tech Stack:** Chrome Extension Manifest V3, browser-native JavaScript, Shadow DOM, CSS, Pointer Events, Node.js built-in test runner.

## Global Constraints

- Keep the host fixed at `right: 16px`; horizontal pointer movement must never alter its position.
- Clamp the entire overlay between 16-pixel top and bottom margins.
- Leave the overlay at the exact released vertical position without snapping.
- Do not persist drag position in Chrome storage or extension messaging.
- Reset to the existing upper-right position whenever the overlay is recreated.
- Preserve close, zoom, retry, camera, permission, and transport behavior.
- Support mouse, touch, and pen through Pointer Events without adding dependencies.

## File map

- Modify `content.js`: enable the viewport as a drag surface, maintain transient drag state, capture/release the pointer, clamp vertical movement, handle resizing, and clean up listeners.
- Modify `content.css`: mirror the runtime Shadow DOM drag-surface styles for the repository's static contract.
- Modify `tests/overlay-contract.test.mjs`: replace the fixed-upper-right contract with assertions for right-edge dragging and lifecycle safeguards.

---

### Task 1: Define the draggable overlay contract

**Files:**
- Modify: `tests/overlay-contract.test.mjs:5-19`

**Interfaces:**
- Consumes: the text of `content.js` and `content.css`.
- Produces: a static contract requiring `pointerdown`, `pointermove`, `pointerup`, `pointercancel`, pointer capture, resize handling, vertical clamping, fixed right alignment, and drag affordance styles.

- [ ] **Step 1: Replace the overlay contract test with the draggable contract**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("overlay is isolated, right-aligned, vertically draggable, and compact", async () => {
  const js = await readFile(new URL("../content.js", import.meta.url), "utf8");
  const css = await readFile(new URL("../content.css", import.meta.url), "utf8");

  assert.match(js, /attachShadow/);
  assert.match(js, /bubblegum-overlay-host/);
  assert.match(js, /data-action="close"[\s\S]*data-action="zoom-in"[\s\S]*data-action="zoom-out"/);
  assert.match(js, /addEventListener\("pointerdown"/);
  assert.match(js, /addEventListener\("pointermove"/);
  assert.match(js, /addEventListener\("pointerup"/);
  assert.match(js, /addEventListener\("pointercancel"/);
  assert.match(js, /setPointerCapture/);
  assert.match(js, /releasePointerCapture/);
  assert.match(js, /Math\.max\(\s*EDGE_MARGIN/);
  assert.match(js, /window\.innerHeight/);
  assert.match(js, /addEventListener\("resize"/);
  assert.match(js, /removeEventListener\("resize"/);
  assert.match(css, /position:\s*fixed/);
  assert.match(css, /top:\s*16px/);
  assert.match(css, /right:\s*16px/);
  assert.match(css, /z-index:\s*2147483647/);
  assert.match(css, /border-radius:\s*16px/);
  assert.match(css, /\.viewport[\s\S]*pointer-events:\s*auto/);
  assert.match(css, /touch-action:\s*none/);
  assert.match(css, /cursor:\s*grab/);
  assert.match(css, /cursor:\s*grabbing/);
  assert.match(css, /transform:\s*scale\(var\(--bubblegum-zoom\)\)/);
  assert.doesNotMatch(css, /inset:\s*0/);
});
```

- [ ] **Step 2: Run the focused test and confirm the new contract fails**

Run: `node --test tests/overlay-contract.test.mjs`

Expected: FAIL on the first missing drag assertion, such as `addEventListener("pointerdown"`, because drag handling has not been implemented.

- [ ] **Step 3: Commit the failing contract test**

```bash
git add tests/overlay-contract.test.mjs
git commit -m "test: define right-edge bubble drag contract"
```

---

### Task 2: Implement constrained Pointer Event dragging

**Files:**
- Modify: `content.js:2-16,21-26,37-77,79-87`
- Modify: `content.css:22-42`
- Test: `tests/overlay-contract.test.mjs`

**Interfaces:**
- Consumes: Pointer Events emitted by `.viewport`, `window.innerHeight`, `host.offsetHeight`, and the existing mount/unmount lifecycle.
- Produces: `clampTop(top: number): number`, `setOverlayTop(top: number): void`, `clampOverlayToViewport(): void`, `startDrag(event: PointerEvent): void`, `moveDrag(event: PointerEvent): void`, and `endDrag(event?: PointerEvent): void` inside the content-script closure.

- [ ] **Step 1: Make the runtime viewport an interactive drag surface**

In the `OVERLAY_CSS` string in `content.js`, replace the `.viewport` rule and add the dragging rule shown below. Also add `pointer-events: none` to the `video` rule so the viewport consistently owns the gesture.

```css
.viewport { position: absolute; top: 0; right: 44px; width: 240px; height: 240px; overflow: hidden; border: 3px solid rgba(255,255,255,.92); border-radius: 16px; background: #18181b; box-shadow: 0 8px 28px rgba(0,0,0,.32); pointer-events: auto; touch-action: none; cursor: grab; }
.viewport.dragging { cursor: grabbing; }
video { width: 100%; height: 100%; object-fit: cover; transform: scale(var(--bubblegum-zoom)); transform-origin: center; pointer-events: none; }
```

- [ ] **Step 2: Add constants and transient drag references**

Immediately after `HOST_ID`, add the margin constant:

```js
const EDGE_MARGIN = 16;
```

Replace the existing local reference and state declarations with:

```js
let host = null;
let shadow = null;
let viewport = null;
let video = null;
let peer = null;
let drag = null;
let disposed = false;
let state = { enabled: false, zoom: 1 };
```

- [ ] **Step 3: Add vertical clamping and Pointer Event handlers before `mount()`**

```js
function clampTop(top) {
  if (!host) return EDGE_MARGIN;
  const maximum = Math.max(
    EDGE_MARGIN,
    window.innerHeight - host.offsetHeight - EDGE_MARGIN,
  );
  return Math.min(Math.max(top, EDGE_MARGIN), maximum);
}

function setOverlayTop(top) {
  if (host) host.style.top = `${clampTop(top)}px`;
}

function clampOverlayToViewport() {
  if (host) setOverlayTop(host.getBoundingClientRect().top);
}

function startDrag(event) {
  if (event.button !== 0 || event.target.closest?.("button")) return;
  drag = {
    pointerId: event.pointerId,
    pointerY: event.clientY,
    hostTop: host.getBoundingClientRect().top,
  };
  viewport.setPointerCapture(event.pointerId);
  viewport.classList.add("dragging");
  event.preventDefault();
}

function moveDrag(event) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  setOverlayTop(drag.hostTop + event.clientY - drag.pointerY);
  event.preventDefault();
}

function endDrag(event) {
  if (!drag || (event && event.pointerId !== drag.pointerId)) return;
  const pointerId = drag.pointerId;
  drag = null;
  viewport?.classList.remove("dragging");
  if (viewport?.hasPointerCapture(pointerId)) {
    viewport.releasePointerCapture(pointerId);
  }
}
```

- [ ] **Step 4: Wire dragging into `mount()`**

Immediately after assigning `video`, assign the viewport and register its four Pointer Event listeners:

```js
viewport = shadow.querySelector(".viewport");
video = shadow.querySelector("video");
viewport.addEventListener("pointerdown", startDrag);
viewport.addEventListener("pointermove", moveDrag);
viewport.addEventListener("pointerup", endDrag);
viewport.addEventListener("pointercancel", endDrag);
```

Keep the existing Shadow DOM click listener unchanged. Immediately after appending `host`, register resize handling:

```js
(document.documentElement || document.body).append(host);
window.addEventListener("resize", clampOverlayToViewport);
```

The host receives no inline `top` value during mounting, so every fresh mount continues to use the CSS default of `top: 16px`.

- [ ] **Step 5: Clean up drag state and resize handling in `unmount()`**

Replace `unmount()` with:

```js
function unmount() {
  endDrag();
  window.removeEventListener("resize", clampOverlayToViewport);
  peer?.close();
  peer = null;
  if (video) video.srcObject = null;
  host?.remove();
  host = shadow = viewport = video = null;
}
```

This preserves the existing `dispose()` behavior because `dispose()` already calls `unmount()`.

- [ ] **Step 6: Mirror the runtime drag styles in `content.css`**

Replace the existing `.viewport` and `video` blocks in `content.css` with:

```css
.viewport {
  position: absolute;
  top: 0;
  right: 44px;
  width: 240px;
  height: 240px;
  overflow: hidden;
  border: 3px solid rgba(255, 255, 255, 0.92);
  border-radius: 16px;
  background: #18181b;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.32);
  pointer-events: auto;
  touch-action: none;
  cursor: grab;
}

.viewport.dragging { cursor: grabbing; }

video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transform: scale(var(--bubblegum-zoom));
  transform-origin: center;
  pointer-events: none;
}
```

- [ ] **Step 7: Run the focused test and confirm the drag contract passes**

Run: `node --test tests/overlay-contract.test.mjs`

Expected: 1 test passes, 0 tests fail.

- [ ] **Step 8: Run the complete automated verification**

Run: `npm test`

Expected: all tests pass with 0 failures.

Run: `npm run validate`

Expected: validation completes successfully with no reported manifest, source, or static-safety errors.

- [ ] **Step 9: Commit the implementation**

```bash
git add content.js content.css
git commit -m "feat: drag bubble along right edge"
```

---

### Task 3: Verify browser interaction manually

**Files:**
- No source changes expected.
- Inspect: `content.js`, `content.css`, and the unpacked extension in Chrome.

**Interfaces:**
- Consumes: the completed draggable overlay and a normal `http://` or `https://` page in Chrome.
- Produces: confirmation that real pointer behavior matches the automated contract and approved design.

- [ ] **Step 1: Reload the unpacked extension and open the overlay on a normal webpage**

Expected: the bubble appears at the original upper-right position, 16 pixels from the top and right edges.

- [ ] **Step 2: Drag the camera image vertically and release it between the two corners**

Expected: the bubble follows the pointer only vertically, stays 16 pixels from the right edge, and remains at the exact released height.

- [ ] **Step 3: Drag beyond both viewport limits**

Expected: the top edge stops at 16 pixels; the bottom edge stops 16 pixels above the browser viewport bottom; the controls remain visible.

- [ ] **Step 4: Exercise controls and interrupted gestures**

Expected: close, zoom in, zoom out, and retry remain clickable; clicking a button does not begin a drag; releasing outside the camera still ends the captured drag; pointer cancellation removes the grabbing state.

- [ ] **Step 5: Resize the browser after placing the bubble near the bottom**

Expected: the overlay is clamped upward when necessary and remains fully visible.

- [ ] **Step 6: Close and reopen the overlay**

Expected: the previous vertical position is not persisted and the bubble starts in the upper-right again.

- [ ] **Step 7: Record the verification result**

If every expectation above is met, no additional commit is needed. If manual verification exposes a defect, add a focused failing automated assertion first, apply the smallest correction, rerun `npm test` and `npm run validate`, and commit the test and correction together with a message describing the observed defect.
