import assert from "node:assert/strict";
import test from "node:test";
import { createLineBreaker } from "../assets/js/line-breaking.js";

function pathDemerits(breaker, breaks, target) {
  let total = 0;
  for (let line = 1; line < breaks.length; line++) {
    total += breaker.lineDemerits(
      breaker.lineMetrics(breaks[line - 1], breaks[line], target),
      line === breaks.length - 1,
      target,
    );
  }
  return total;
}

function assertPartition(breaks, length) {
  assert.equal(breaks[0], 0);
  assert.equal(breaks.at(-1), length);
  for (let i = 1; i < breaks.length; i++) {
    assert.ok(breaks[i] > breaks[i - 1], "lines must preserve all words in order");
  }
}

// Independent oracle: enumerate every partition and compute its visible spacing
// directly from the word widths, without the breaker's metrics or DP helpers.
function exhaustiveCost(widths, space, target, boundaryKerning = []) {
  let best = Infinity;
  for (let mask = 0; mask < 2 ** (widths.length - 1); mask++) {
    const breaks = [0];
    for (let end = 1; end < widths.length; end++) {
      if (mask & (1 << (end - 1))) breaks.push(end);
    }
    breaks.push(widths.length);
    let total = 0;
    for (let line = 1; line < breaks.length; line++) {
      const start = breaks[line - 1];
      const end = breaks[line];
      const gaps = end - start - 1;
      let natural = widths.slice(start, end).reduce((sum, width) => sum + width, 0)
        + gaps * space;
      for (let boundary = start; boundary < end - 1; boundary++) {
        natural += boundaryKerning[boundary] ?? 0;
      }
      if (line === breaks.length - 1) {
        total += natural <= target ? 1 : Infinity;
      } else if (gaps === 0) {
        total += natural <= target && target - natural <= 2 ? 1 : Infinity;
      } else {
        const delta = target - natural;
        const ratio = delta / (gaps * space / (delta >= 0 ? 2 : 3));
        total += ratio >= -1 ? (1 + Math.abs(ratio) ** 3) ** 2 : Infinity;
      }
    }
    best = Math.min(best, total);
  }
  return best;
}

test("spacing costs keep increasing beyond TeX's badness ceiling", () => {
  const breaker = createLineBreaker([20, 20], 4);
  const loose = breaker.lineMetrics(0, 2, 54);
  const extreme = breaker.lineMetrics(0, 2, 86);
  assert.equal(loose.ratio, 5);
  assert.equal(extreme.ratio, 21);
  assert.ok(loose.badness > 10000);
  assert.ok(extreme.badness > loose.badness);
  assert.equal(breaker.lineDemerits(loose, false, 54), 126 ** 2);
  assert.ok(
    breaker.lineDemerits(extreme, false, 86) > breaker.lineDemerits(loose, false, 54),
  );
});

test("total fit redistributes words instead of sacrificing one enormous gap (#31)", () => {
  const widths = [16, 46, 18, 13, 28, 32, 18, 42, 12, 44, 47, 38];
  const breaker = createLineBreaker(widths, 4);
  const breaks = breaker.optimalBreaks(100);
  const cappedBreaks = [0, 3, 7, 9, 11, 12];
  assert.deepEqual(breaks, [0, 3, 6, 9, 11, 12]);
  assertPartition(breaks, widths.length);
  const worstRatio = (path) => Math.max(
    ...path.slice(1, -1).map((end, i) => breaker.lineMetrics(path[i], end, 100).ratio),
  );
  assert.equal(worstRatio(cappedBreaks), 21);
  assert.equal(worstRatio(breaks), 5);
  assert.ok(pathDemerits(breaker, breaks, 100) < pathDemerits(breaker, cappedBreaks, 100));
  assert.deepEqual(breaker.optimalBreaks(100), breaks, "breaks must be deterministic");
});

test("the last line fits at natural width because it is never justified", () => {
  const breaker = createLineBreaker([60, 35], 6);
  const metrics = breaker.lineMetrics(0, 2, 100);
  assert.equal(metrics.natural, 101);
  assert.equal(metrics.ratio, -0.5);
  assert.ok(Number.isFinite(breaker.lineDemerits(metrics, false, 100)));
  assert.equal(breaker.lineDemerits(metrics, true, 100), Infinity);
  assert.deepEqual(breaker.optimalBreaks(100), [0, 1, 2]);
  assert.equal(breaker.lineDemerits(metrics, true, 101), 1);

  const short = breaker.lineMetrics(1, 2, 100);
  assert.equal(breaker.lineDemerits(short, true, 100), 1);
});

test("exact shrink capacity is legal and excess shrink is rejected", () => {
  const breaker = createLineBreaker([50, 46], 6);
  const fitting = breaker.lineMetrics(0, 2, 100);
  const overfull = breaker.lineMetrics(0, 2, 99.99);
  assert.equal(fitting.ratio, -1);
  assert.equal(breaker.lineDemerits(fitting, false, 100), 4);
  assert.equal(overfull.badness, Infinity);
  assert.equal(breaker.lineDemerits(overfull, false, 99.99), Infinity);
});

test("candidate metrics include only kerning within the chosen line", () => {
  const breaker = createLineBreaker([10, 20, 30, 40], 6, [-1, 2, -3]);
  assert.equal(breaker.lineMetrics(0, 4, 120).natural, 116);
  assert.equal(breaker.lineMetrics(0, 2, 120).natural, 35);
  assert.equal(breaker.lineMetrics(1, 3, 120).natural, 58);
  assert.equal(breaker.lineMetrics(2, 4, 120).natural, 73);
  assert.equal(breaker.lineMetrics(1, 2, 120).natural, 20);
  assert.equal(breaker.lineMetrics(1, 4, 120).natural, 101);
});

test("both algorithms fit the measured kerning of the final line", () => {
  const contracted = createLineBreaker([60, 35], 6, [-2]);
  const unkerned = createLineBreaker([60, 35], 6);
  assert.equal(contracted.lineMetrics(0, 2, 100).natural, 99);
  for (const method of ["greedyBreaks", "optimalBreaks"]) {
    assert.deepEqual(contracted[method](100), [0, 2]);
    assert.deepEqual(unkerned[method](100), [0, 1, 2]);
  }
  const expanded = createLineBreaker([45, 48], 6, [2]);
  assert.equal(expanded.lineMetrics(0, 2, 100).natural, 101);
  assert.deepEqual(expanded.greedyBreaks(100), [0, 1, 2]);
  assert.deepEqual(expanded.optimalBreaks(100), [0, 1, 2]);
});

test("negative boundary adjustments cannot cause invalid early pruning", () => {
  // A deliberately extreme boundary makes the longer candidate narrower.
  // Rejecting the last word alone must not discard the fitting whole line.
  const widths = [20, 120];
  const kerning = [-50];
  const breaker = createLineBreaker(widths, 6, kerning);
  assert.equal(breaker.lineMetrics(1, 2, 100).natural, 120);
  assert.equal(breaker.lineMetrics(0, 2, 100).natural, 96);
  assert.deepEqual(breaker.optimalBreaks(100), [0, 2]);
  assert.equal(pathDemerits(breaker, [0, 2], 100), exhaustiveCost(widths, 6, 100, kerning));
});

test("optimized costs match exhaustive paragraph partitions", () => {
  const corpora = [
    [16, 46, 18, 13, 28, 32, 18, 42],
    [30, 30, 30, 30, 30, 30, 30, 30],
    [60, 35, 36, 11, 22, 18, 40],
    [25.5, 12.25, 18.75, 47.5, 31.25, 9.5],
    [3, 61, 7, 34, 9, 45, 12, 30],
  ];
  let feasible = 0;
  for (const widths of corpora) {
    for (const space of [4, 6]) {
      for (const kerning of [
        [],
        widths.slice(1).map((_, i) => i % 2 === 0 ? -0.75 : 0.5),
        widths.slice(1).map((_, i) => i % 3 === 0 ? -space * 2 : 1),
      ]) {
        const breaker = createLineBreaker(widths, space, kerning);
        for (const target of [60, 72, 88, 100, 112, 128, 144, 160]) {
          const breaks = breaker.optimalBreaks(target);
          assertPartition(breaks, widths.length);
          const expected = exhaustiveCost(widths, space, target, kerning);
          if (!Number.isFinite(expected)) continue;
          feasible++;
          const actual = pathDemerits(breaker, breaks, target);
          assert.ok(
            Math.abs(actual - expected) <= Math.max(1e-9, Math.abs(expected) * 1e-10),
            JSON.stringify({ widths, space, kerning, target, breaks, actual, expected }),
          );
        }
      }
    }
  }
  assert.ok(feasible >= 150, `expected many feasible paragraph shapes, got ${feasible}`);
});

test("empty, singleton, and impossible measures preserve the input", () => {
  const empty = createLineBreaker([], 4);
  assert.deepEqual(empty.greedyBreaks(100), [0]);
  assert.deepEqual(empty.optimalBreaks(100), [0]);
  for (const widths of [[40], [140], [140, 15, 22, 30], [20, 30, 40]]) {
    const breaker = createLineBreaker(widths, 4);
    for (const target of [0, 1, 50, 100]) {
      const breaks = breaker.optimalBreaks(target);
      assertPartition(breaks, widths.length);
      assert.deepEqual(breaker.optimalBreaks(target), breaks);
    }
  }
});
