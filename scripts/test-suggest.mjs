import assert from "node:assert/strict";
import { isBareWord, localMatches } from "../src/features/launch/suggest.ts";

for (const bare of ["blox fruits", "  Farm ", "ab", "Pet Simulator 99", "x".repeat(50)]) assert.ok(isBareWord(bare), bare);
for (const not of [
  "",
  "a",
  "x".repeat(51),
  "https://www.roblox.com/games/2753915549/Blox-Fruits",
  "roblox://experiences/start?placeId=1&accessCode=abc",
  "www.roblox.com/share?code=abc&type=Server",
  "2753915549",
  "@builderman",
  "1f7d9a2c-0b3e-4c5d-9e8f-123456789abc",
]) assert.ok(!isBareWord(not), not);

const favs = [{ id: 1, name: "Farm alts" }, { id: 2, name: "Obby" }, { id: 3, name: "Fárm two" }];
const recent = [{ placeId: 10, name: "Bee Swarm AutoFarm" }, { placeId: 11, name: "FARMING sim" }, { placeId: 12, name: "Tower" }];
const m = localMatches("farm", favs, recent);
assert.deepEqual(m.favourites.map((f) => f.id), [1, 3]);
assert.deepEqual(m.recent.map((r) => r.placeId), [10, 11]);
const capped = localMatches(" FARM ", favs, recent, 3);
assert.deepEqual([capped.favourites.length, capped.recent.length], [2, 1]);
assert.deepEqual(localMatches("farm", favs, recent, 1).recent, []);
assert.deepEqual(localMatches("zzz", favs, recent), { favourites: [], recent: [] });

console.log("suggest ok");
