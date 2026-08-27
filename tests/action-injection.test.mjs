import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("toolbar click injects Bubblegum into an already-open active page", async () => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
  const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");

  assert.ok(manifest.permissions.includes("activeTab"));
  assert.ok(manifest.permissions.includes("scripting"));
  assert.match(worker, /chrome\.scripting\.executeScript/);
  assert.match(worker, /files:\s*\["content\.js"\]/);
  assert.match(worker, /chrome\.action\.onClicked[\s\S]*setEnabled\(true\)/);
  assert.doesNotMatch(worker, /setEnabled\(!state\.enabled\)/);
});

test("reinjection replaces a stale disconnected overlay", async () => {
  const content = await readFile(new URL("../content.js", import.meta.url), "utf8");

  assert.doesNotMatch(content, /if \(globalThis\.__bubblegumLoaded\) return/);
  assert.match(content, /globalThis\.__bubblegumInstance\?\.dispose\?\.\(\)/);
  assert.match(content, /port\.onDisconnect\.addListener/);
  assert.match(content, /dispose\(\)/);
});

test("overlay does not load extension resources that become invalid after reload", async () => {
  const content = await readFile(new URL("../content.js", import.meta.url), "utf8");
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));

  assert.doesNotMatch(content, /chrome\.runtime\.getURL\("content\.css"\)/);
  assert.doesNotMatch(content, /<link rel="stylesheet"/);
  assert.match(content, /<style>\$\{OVERLAY_CSS\}<\/style>/);
  assert.equal(manifest.web_accessible_resources, undefined);
});
