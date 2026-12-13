import { test } from "node:test";
import assert from "node:assert/strict";
import { normInv, detectableD, detectableProportion } from "../../docs/js/power.js";

const close = (a, b, tol) => assert.ok(Math.abs(a - b) < tol, `${a} not within ${tol} of ${b}`);

test("normInv matches standard quantiles", () => {
  close(normInv(0.975), 1.959964, 1e-6);
  close(normInv(0.8), 0.841621, 1e-6);
  close(normInv(0.5), 0, 1e-12);
  close(normInv(1.25e-6), -4.708129, 1e-5);
});

test("detectable d: 145 vs 90 over 20,000 antigens", () => {
  // (z_{1-0.05/20000/2} + z_0.8) * sqrt(1/145 + 1/90)
  close(detectableD({ n1: 145, n2: 90, alpha: 0.05, m: 20000, power: 0.8 }), 0.7448, 1e-3);
});

test("one test, 64 per group, d = 0.5 at 80% power (textbook value)", () => {
  close(detectableD({ n1: 64, n2: 64, alpha: 0.05, m: 1, power: 0.8 }), 0.4952, 1e-3);
});

test("detectable proportion grows from p0 and saturates to null", () => {
  const p1 = detectableProportion({ n1: 145, n2: 90, alpha: 0.05, m: 20000, power: 0.8, p0: 0.02 });
  assert.ok(p1 > 0.02 && p1 < 1);
  assert.equal(detectableProportion({ n1: 3, n2: 3, alpha: 0.05, m: 20000, power: 0.8, p0: 0.02 }), null);
});

test("invalid inputs give null", () => {
  assert.equal(detectableD({ n1: 1, n2: 50, alpha: 0.05, m: 100, power: 0.8 }), null);
  assert.equal(detectableD({ n1: 50, n2: 50, alpha: 0, m: 100, power: 0.8 }), null);
});
