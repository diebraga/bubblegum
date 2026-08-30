import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));

assert.equal(manifest.manifest_version, 3);
assert.equal(manifest.minimum_chrome_version, "116");
assert.deepEqual(manifest.permissions.sort(), ["activeTab", "offscreen", "scripting", "storage", "tabCapture"]);
assert.deepEqual(manifest.host_permissions, ["https://api.telegram.org/*"]);

const referenced = [
  manifest.background.service_worker,
  ...manifest.content_scripts.flatMap((entry) => [...(entry.js || []), ...(entry.css || [])]),
  ...(manifest.web_accessible_resources || []).flatMap((entry) => entry.resources),
  "offscreen.html",
  "offscreen.js",
  "permission.html",
  "permission.js",
  "microphone-permission.html",
  "microphone-permission.js",
  "options.html",
  "options.css",
  "options.js",
  "lib/telegram.js",
];
await Promise.all([...new Set(referenced)].map((file) => access(join(root, file))));

const sourceFiles = ["service-worker.js", "offscreen.js", "content.js", "offscreen.html"];
const sources = await Promise.all(sourceFiles.map((file) => readFile(join(root, file), "utf8")));
const combined = sources.join("\n");

assert.doesNotMatch(combined, /<script[^>]+src=["']https?:/i);
assert.doesNotMatch(combined, /\bonclick\s*=/i);
const offscreenSource = await readFile(join(root, "offscreen.js"), "utf8");
assert.match(offscreenSource, /getCameraStream[\s\S]*?audio:\s*false/);
assert.match(offscreenSource, /startRecording[\s\S]*?audio:\s*true/);

console.log(`Bubblegum validation passed (${new Set(referenced).size} referenced files checked).`);
