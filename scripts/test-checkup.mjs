import assert from "node:assert/strict";
import { checkup } from "../src/features/accounts/checkup.ts";

const states = (d) => Object.fromEntries(checkup(d).map((c) => [c.id, c.state]));
const base = { twoStepMethods: ["Authenticator"], emailVerified: true, phoneVerified: true, pinEnabled: true };

assert.deepEqual(states(base), { twoStep: "ok", recovery: "ok", email: "ok", pin: "ok" });
assert.equal(states({ ...base, twoStepMethods: ["Passkey"], phoneVerified: false }).recovery, "ok");
assert.equal(states({ ...base, twoStepMethods: ["SecurityKey"], phoneVerified: null }).recovery, "ok");
assert.equal(states({ ...base, phoneVerified: false }).recovery, "missing");
assert.equal(states({ ...base, emailVerified: false, phoneVerified: null }).recovery, "missing");
assert.equal(states({ ...base, phoneVerified: null }).recovery, "unknown");
assert.equal(states({ ...base, emailVerified: null }).recovery, "unknown");
assert.deepEqual(states({ twoStepMethods: [], emailVerified: true, phoneVerified: false, pinEnabled: false }), {
  twoStep: "missing",
  recovery: "missing",
  email: "ok",
  pin: "missing",
});
assert.deepEqual(states({ twoStepMethods: null, emailVerified: null, phoneVerified: null, pinEnabled: null }), {
  twoStep: "unknown",
  recovery: "unknown",
  email: "unknown",
  pin: "unknown",
});
assert.deepEqual(
  checkup(base).map((c) => c.fix),
  ["my/account#!/security", "my/account#!/info", "my/account#!/info", "my/account#!/security"],
);
console.log("Checkup checks passed: recovery rules and unknown parts.");
