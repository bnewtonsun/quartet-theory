import assert from "node:assert/strict";
import { test } from "node:test";
import { dissonance } from "../src/dissonance.ts";

const C = 48;
const of = (...above: number[]): number => dissonance(above.map((n) => C + n))!;

test("chords stand in the order in which listeners rated them", () => {
  const order = [of(0, 7, 12, 16), of(0, 7, 12, 15), of(0, 7, 10, 16), of(0, 6, 9, 15), of(0, 1, 2, 11)];
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.equal(of(0, 7, 10, 16), 0.49); // 2.53 of 4 for the barbershop seventh
  assert.ok(order[0] < 0.1 && order.at(-1)! > 0.95);
});
test("every chord of up to four different notes has a rating, wherever the singers put the notes", () => {
  for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) for (let c = 0; c < 12; c++) {
    const x = of(0, a, b, c);
    assert.ok(x >= 0 && x <= 1, `${a} ${b} ${c}`);
    assert.equal(x, dissonance([C + 5, C + 5 + a + 12, C + 5 + c, C + 5 + b + 24]));
  }
});
test("a voice alone has none", () => { assert.equal(dissonance([60]), null); assert.equal(dissonance([]), null); });
