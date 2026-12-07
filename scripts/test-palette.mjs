import assert from "node:assert/strict";
import { rank } from "../src/app/palette.ts";

const item = (label, words) => ({ id: label, kind: "x", label, words, run: () => {} });
const ids = (list) => list.map((i) => i.id);

const mixed = [item("Close at"), item("Recent cast"), item("Cast spell"), item("Lucas Tim")];
assert.deepEqual(ids(rank(mixed, "cast")), ["Cast spell", "Recent cast", "Lucas Tim"]);
assert.deepEqual(ids(rank(mixed, "cst")), ["Close at", "Recent cast", "Cast spell", "Lucas Tim"]);
assert.deepEqual(ids(rank([item("Lucas Tim"), item("Broadcast"), item("Old cast")], "cast")), ["Old cast", "Broadcast", "Lucas Tim"]);

assert.deepEqual(ids(rank([item("Monitor"), item("Minimize all"), item("Home monitor")], "mon")), ["Monitor", "Home monitor"]);

const words = [item("Anti-AFK", "idle kick"), item("Tile windows"), item("Kick list")];
assert.deepEqual(ids(rank(words, "anti kick")), ["Anti-AFK"]);
assert.deepEqual(ids(rank(words, "kick")), ["Kick list", "Anti-AFK"]);
assert.deepEqual(ids(rank(words, "anti win")), []);
assert.deepEqual(ids(rank([item("Idle timer", "farm"), item("Bee Swarm AutoFarm")], "farm")), ["Bee Swarm AutoFarm", "Idle timer"]);

assert.deepEqual(ids(rank([item("Élan Vital"), item("Other")], "elan")), ["Élan Vital"]);
assert.deepEqual(ids(rank([item("Elan")], "ÉLAN")), ["Elan"]);

const many = Array.from({ length: 80 }, (_, i) => item(`Item ${i}`));
assert.deepEqual(ids(rank(many, "")), ids(many.slice(0, 50)));
assert.deepEqual(ids(rank(many, "  ", 3)), ["Item 0", "Item 1", "Item 2"]);
assert.equal(rank(many, "item", 7).length, 7);
assert.deepEqual(ids(rank(many, "item 1", 3)), ["Item 1", "Item 10", "Item 11"]);

console.log("Palette checks passed: prefix, word start, whole, spread, all words, accents, empty query, limit.");
