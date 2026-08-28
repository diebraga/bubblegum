# Right-edge bubble dragging

## Goal

Allow the user to drag the Bubblegum webcam overlay vertically along the right edge of the page. The overlay stays where the user releases it for the lifetime of that mounted overlay.

## Interaction

- Dragging starts when the primary pointer is pressed on the camera viewport.
- Pointer Events provide consistent mouse, touch, and pen behavior.
- Horizontal pointer movement does not move the overlay; its right offset remains fixed at 16 pixels.
- Vertical movement follows the pointer without snapping.
- The top position is clamped so the entire overlay remains visible between 16-pixel top and bottom margins.
- Releasing or cancelling the pointer ends the drag and leaves the overlay at its current position.
- Close, zoom, and retry controls retain their existing click behavior and do not initiate dragging.
- The viewport indicates its affordance with `grab` and `grabbing` cursors.

## Lifecycle and state

The drag position is local, in-memory content-script state. It is not sent through the extension messaging layer and is not written to Chrome storage. When the overlay is unmounted and later mounted again, it starts at the existing upper-right default.

The drag implementation captures the active pointer so movement continues reliably if the pointer moves outside the viewport. Pointer capture and drag state are released on pointer-up, pointer-cancel, unmount, or disposal.

## Viewport constraints

The overlay host remains `position: fixed` and right-aligned. During dragging, its `top` style is updated to the clamped pointer-derived value. The upper bound is 16 pixels. The lower bound is calculated from the current browser viewport height, the overlay host height, and the 16-pixel margin.

If the browser viewport is resized while the overlay is mounted, the current position is clamped again so the overlay cannot remain below the visible area. Extremely short viewports fall back to the upper bound rather than producing a negative position.

## Code boundaries

- `content.js` owns pointer handling, transient drag state, pointer capture, position calculation, resize handling, and cleanup.
- The embedded overlay CSS in `content.js` enables pointer input on the camera viewport and supplies drag cursors while preserving control interactivity.
- `content.css` mirrors the relevant positioning and interaction styles because the repository's contract tests inspect that stylesheet.
- Extension background, camera transport, zoom state, and permissions remain unchanged.

## Verification

Automated tests will verify that the overlay contract includes Pointer Events, pointer capture, vertical clamping, fixed right alignment, resize handling, and cleanup. Existing state, messaging, permission, injection, and safety tests must continue to pass.

Manual verification will confirm that mouse and touch-style dragging move only vertically, the overlay cannot leave the visible viewport, it remains where released, controls still work, and remounting restores the upper-right default.
