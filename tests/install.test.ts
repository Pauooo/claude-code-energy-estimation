import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { addHook, EVENTS, removeHook, updateSettingsFile, type Settings } from "../local/install.ts";

const CMD = 'node "/repo/local/cli.ts" hook';
const commands = (s: Settings, event: string) => (s.hooks?.[event] ?? []).flatMap((m) => m.hooks ?? []).map((h) => h.command);

test("adds the hook on every event to empty settings", () => {
  const { settings, changed } = addHook({}, CMD);
  assert.equal(changed, true);
  for (const e of EVENTS) assert.deepEqual(commands(settings, e), [CMD]);
});

test("adding twice changes nothing", () => {
  const once = addHook({}, CMD).settings;
  assert.deepEqual(addHook(once, CMD), { settings: once, changed: false });
});

test("keeps other settings and other hooks", () => {
  const before: Settings = { model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } };
  const { settings } = addHook(before, CMD);
  assert.equal(settings.model, "opus");
  assert.deepEqual(commands(settings, "Stop"), ["say done", CMD]);
  assert.deepEqual(commands(before, "Stop"), ["say done"], "input not modified");
});

test("updates the hook of a repo that moved", () => {
  const old = addHook({}, "node ~/old/place/local/cli.ts hook").settings;
  const { settings, changed } = addHook(old, CMD);
  assert.equal(changed, true);
  for (const e of EVENTS) assert.deepEqual(commands(settings, e), [CMD]);
});

test("remove takes out only our hook and drops what is left empty", () => {
  const before: Settings = addHook({ hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } }, CMD).settings;
  const { settings, changed } = removeHook(before);
  assert.equal(changed, true);
  assert.deepEqual(settings, { hooks: { Stop: [{ hooks: [{ type: "command", command: "say done" }] }] } });
  assert.deepEqual(removeHook(addHook({}, CMD).settings).settings, {});
});

test("the settings file is written with a backup, and invalid JSON is left alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "install-"));
  try {
    const path = join(dir, "settings.json");
    writeFileSync(path, '{"model":"opus"}');
    assert.equal(updateSettingsFile((s) => addHook(s, CMD), path), true);
    assert.equal(readFileSync(`${path}.bak`, "utf8"), '{"model":"opus"}');
    assert.deepEqual(commands(JSON.parse(readFileSync(path, "utf8")), "Stop"), [CMD]);
    writeFileSync(path, "{ not json");
    assert.throws(() => updateSettingsFile((s) => addHook(s, CMD), path), /not valid JSON/);
    assert.equal(readFileSync(path, "utf8"), "{ not json");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
