import test from "node:test";
import assert from "node:assert/strict";

import { clampZoom, initialState, reduceState } from "../lib/state.js";

test("zoom is clamped between 1 and 3", () => {
  assert.equal(clampZoom(-10), 1);
  assert.equal(clampZoom(1.25), 1.25);
  assert.equal(clampZoom(10), 3);
});

test("state enables, zooms in quarter steps, and closes", () => {
  const enabled = reduceState(initialState, { type: "SET_ENABLED", enabled: true });
  const zoomed = reduceState(enabled, { type: "ZOOM", delta: 0.25 });
  const closed = reduceState(zoomed, { type: "CLOSE" });

  assert.deepEqual(enabled, { enabled: true, zoom: 1 });
  assert.deepEqual(zoomed, { enabled: true, zoom: 1.25 });
  assert.deepEqual(closed, { enabled: false, zoom: 1.25 });
});
