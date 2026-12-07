import assert from "node:assert/strict";
import { pick, pruned } from "../src/features/dashboard/selection.ts";

const order = ["a", "b", "c", "d", "e"];
const none = new Set();

assert.deepEqual([...pick(none, order, "b", null, false)], ["b"]);
assert.deepEqual([...pick(new Set(["b"]), order, "b", "b", false)], []);
assert.deepEqual([...pick(new Set(["b"]), order, "d", "b", false)].sort(), ["b", "d"]);

assert.deepEqual([...pick(new Set(["b"]), order, "d", "b", true)].sort(), ["b", "c", "d"]);
assert.deepEqual([...pick(new Set(["d"]), order, "b", "d", true)].sort(), ["b", "c", "d"]);
assert.deepEqual([...pick(new Set(["e"]), order, "c", "a", true)].sort(), ["a", "b", "c", "e"]);

assert.deepEqual([...pick(none, order, "c", null, true)], ["c"]);
assert.deepEqual([...pick(none, order, "c", "gone", true)], ["c"]);

assert.deepEqual([...pruned(new Set(["a", "x", "c"]), order)], ["a", "c"]);
assert.equal(pruned(new Set(["x"]), order).size, 0);

console.log("Selection checks passed: toggle, ranges both ways, no anchor, pruning.");
