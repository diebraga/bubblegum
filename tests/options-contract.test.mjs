import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("options securely edits Telegram settings without embedded credentials", async () => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
  const html = await readFile(new URL("../options.html", import.meta.url), "utf8");
  const js = await readFile(new URL("../options.js", import.meta.url), "utf8");
  const allSource = `${html}\n${js}`;
  assert.equal(manifest.options_ui.page, "options.html");
  assert.deepEqual(manifest.host_permissions, ["https://api.telegram.org/*"]);
  assert.doesNotMatch(manifest.permissions.join(" "), /downloads/);
  assert.match(html, /type="password"/);
  assert.match(html, /Next lesson number/);
  assert.match(html, /Hashtags/);
  assert.match(js, /chrome\.storage\.local/);
  assert.doesNotMatch(allSource, /\d{8,}:[A-Za-z0-9_-]{20,}/);
});
