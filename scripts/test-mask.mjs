import assert from "node:assert/strict";
import { maskAccount } from "../src/features/accounts/mask.ts";

const a = { id: 4, username: "nova_alt01", displayName: "Nova Alt", alias: "Alt 3", notes: "farm" };
assert.deepEqual(maskAccount(a, a.alias, "Account 4"), { ...a, username: "Alt 3", displayName: "Alt 3" });
assert.deepEqual(maskAccount(a, " ", "Account 4"), { ...a, username: "Account 4", displayName: "Account 4" });
assert.equal(maskAccount(a, "  Alt 3 ", "x").username, "Alt 3");
assert.notEqual(maskAccount(a, "", "Account 4"), a);
assert.equal(a.username, "nova_alt01");
console.log("Mask checks passed: alias wins, label without one, other fields kept.");
