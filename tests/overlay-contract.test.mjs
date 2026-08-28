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
