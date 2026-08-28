import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Retry opens a visible video-only camera permission page", async () => {
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../permission.js", import.meta.url), "utf8");
  const html = await readFile(new URL("../permission.html", import.meta.url), "utf8");

  assert.match(worker, /chrome\.tabs\.create\(\{ url: chrome\.runtime\.getURL\("permission\.html"\) \}\)/);
  assert.match(html, /Enable Camera/);
  assert.match(page, /getUserMedia\(\{\s*video:\s*true,\s*audio:\s*false\s*\}\)/);
  assert.match(page, /CAMERA_GRANTED/);
  assert.match(page, /track\.stop\(\)/);
  assert.doesNotMatch(page, /audio:\s*true/);
});

test("recording can open a visible microphone-only permission page", async () => {
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../microphone-permission.js", import.meta.url), "utf8");
  const html = await readFile(new URL("../microphone-permission.html", import.meta.url), "utf8");

  assert.match(worker, /microphone-permission\.html/);
  assert.match(html, /Enable Microphone/);
  assert.match(page, /getUserMedia\(\{\s*video:\s*false,\s*audio:\s*true\s*\}\)/);
  assert.match(page, /track\.stop\(\)/);
  assert.doesNotMatch(page, /video:\s*true/);
});
