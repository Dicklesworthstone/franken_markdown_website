/* Measured-word line breaking for the typography lab. The Rust renderer also
   handles hyphenation, fitness classes and page layout; this demo compares
   first-fit with an exact total-fit search over word boundaries. */

export function createLineBreaker(wordWidths, spaceWidth, boundaryKerning = []) {
  const n = wordWidths.length;
  const stretch = spaceWidth / 2;
  const shrink = spaceWidth / 3;
  const prefix = [0];
  for (const width of wordWidths) prefix.push(prefix[prefix.length - 1] + width);
  const kernPrefix = [0];
  let monotoneWidths = true;
  for (let i = 1; i < n; i++) {
    const kern = boundaryKerning[i - 1] ?? 0;
    kernPrefix.push(kernPrefix[i - 1] + kern);
    if (spaceWidth + kern < shrink) monotoneWidths = false;
  }

  function lineMetrics(i, j, target) {
    const spaces = j - i - 1;
    const natural = prefix[j] - prefix[i] + spaces * spaceWidth
      + kernPrefix[j - 1] - kernPrefix[i];
    const diff = target - natural;
    const ratio =
      diff >= 0
        ? spaces > 0 ? diff / (spaces * stretch) : diff > 2 ? Infinity : 0
        : spaces > 0 ? diff / (spaces * shrink) : -Infinity;
    // Do not saturate badness: without TeX's tolerance passes, a cap makes
    // one enormous gap cost the same as one moderately over-stretched line.
    // That let the old DP sacrifice "were all beautiful;" at 280px (#31).
    const badness =
      ratio < -1 || !Number.isFinite(ratio) ? Infinity : 100 * Math.abs(ratio) ** 3;
    return { natural, spaces, ratio, badness };
  }

  function lineDemerits(metrics, isLast, target) {
    // The final line is painted solid, so it cannot borrow shrink that the
    // painter will never apply. Its unused space carries no stretch cost.
    if (isLast) return metrics.natural <= target ? 1 : Infinity;
    return (1 + metrics.badness / 100) ** 2;
  }

  function greedyBreaks(target) {
    const breaks = [0];
    let lineStart = 0;
    let width = 0;
    for (let k = 0; k < n; k++) {
      const add = wordWidths[k]
        + (k === lineStart ? 0 : spaceWidth + (boundaryKerning[k - 1] ?? 0));
      if (k > lineStart && width + add > target) {
        breaks.push(k);
        lineStart = k;
        width = wordWidths[k];
      } else {
        width += add;
      }
    }
    if (n > 0) breaks.push(n);
    return breaks;
  }

  function optimalBreaks(target) {
    if (n === 0) return [0];
    // Prefix widths make each candidate O(1), keeping the total-fit DP O(n²).
    // Use exactly the objective shown beneath both rendered panels.
    const cost = new Array(n + 1).fill(Infinity);
    const prev = new Array(n + 1).fill(-1);
    cost[0] = 0;
    for (let j = 1; j <= n; j++) {
      const isLast = j === n;
      for (let i = j - 1; i >= 0; i--) {
        const metrics = lineMetrics(i, j, target);
        // Extending left adds a word and a nonnegative minimum space, so an
        // overfull line cannot recover. Unusual negative kerning can defeat
        // that bound; keep the exhaustive scan for those metrics.
        if (metrics.ratio < -1 || (isLast && metrics.natural > target)) {
          if (monotoneWidths) break;
          continue;
        }
        const candidate = cost[i] + lineDemerits(metrics, isLast, target);
        if (candidate < cost[j]) {
          cost[j] = candidate;
          prev[j] = i;
        }
      }
    }
    // An unbreakable word may make full justification impossible. Preserve
    // every word with the same first-fit fallback as the original demo.
    if (prev[n] === -1) return greedyBreaks(target);
    const breaks = [];
    for (let k = n; k >= 0; k = prev[k]) {
      breaks.push(k);
      if (k === 0) break;
    }
    return breaks.reverse();
  }

  return { lineMetrics, lineDemerits, greedyBreaks, optimalBreaks };
}
