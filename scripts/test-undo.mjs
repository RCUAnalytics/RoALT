import assert from "node:assert/strict";
import { flushAll, hiddenOf, hold, subscribeHidden } from "../src/ui/undoStore.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));
const ids = (kind) => [...hiddenOf(kind)].sort();
function held(kind, list, commit = () => Promise.resolve()) {
  const h = { commits: 0, errors: [] };
  hold(kind, list, () => (h.commits++, commit()), (undo, gone) => Object.assign(h, { undo, gone }), (e) => h.errors.push(e));
  return h;
}

let notices = 0;
const off = subscribeHidden(() => notices++);

const a = held("accounts", [1, 2]);
assert.deepEqual(ids("accounts"), [1, 2]);
assert.ok(notices > 0);
a.undo();
assert.deepEqual(ids("accounts"), []);
a.gone();
await tick();
assert.equal(a.commits, 0);

let release;
const b = held("accounts", [3], () => new Promise((r) => (release = r)));
b.gone();
b.gone();
assert.equal(b.commits, 1);
assert.deepEqual(ids("accounts"), [3]);
release();
await tick();
assert.deepEqual(ids("accounts"), []);
b.undo();
assert.equal(b.commits, 1);

const boom = new Error("locked");
const c = held("favourites", [7], () => Promise.reject(boom));
c.gone();
await tick();
assert.deepEqual(c.errors, [boom]);
assert.deepEqual(ids("favourites"), []);

const f = held("favourites", [8]);
const g = held("groups", [8]);
assert.deepEqual(ids("favourites"), [8]);
assert.deepEqual(ids("groups"), [8]);
f.undo();
assert.deepEqual(ids("favourites"), []);
assert.deepEqual(ids("groups"), [8]);

flushAll();
assert.equal(g.commits, 1);
assert.equal(f.commits, 0);
await tick();
assert.deepEqual(ids("groups"), []);

const before = hiddenOf("groups");
held("groups", [9]).undo();
assert.notEqual(hiddenOf("groups"), before);

off();
console.log("Undo checks passed: hide, undo without commit, one commit then shown, errors, kinds apart, flush.");
