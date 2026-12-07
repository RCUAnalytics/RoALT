import assert from "node:assert/strict";
import { DEFAULTS, merged } from "../src/features/settings/risk.ts";

assert.deepEqual(merged("multi"), { ...DEFAULTS.multi, newer: false });

const remote = merged("multi", { level: "yourCall", url: null, changed: "2099-01-01" });
assert.equal(remote.level, "yourCall");
assert.equal(remote.url, DEFAULTS.multi.url);
assert.equal(remote.newer, true);

const same = merged("customFlags", { level: "allowed", url: "https://devforum.roblox.com/t/x/1", changed: DEFAULTS.customFlags.changed });
assert.equal(same.url, "https://devforum.roblox.com/t/x/1");
assert.equal(same.newer, false);

const older = merged("mods", { level: "allowed", url: null, changed: "2000-01-01" });
assert.equal(older.newer, false);
assert.equal(merged("mods", { level: "allowed", url: null, changed: null }).changed, DEFAULTS.mods.changed);

console.log("risk: ok");
