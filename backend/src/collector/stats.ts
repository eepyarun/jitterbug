// Statistics per SPEC section 7 / API_CONTRACT section 2.
// Inputs are integer nanoseconds; outputs are microseconds rounded to 0.1 us AFTER computing on ns.
import type { Histogram, Metric, MetricStats, Spike, TimelinePoint } from '../types.js';
import { HIST_EDGES_US } from './options.js';
import { round1, round6 } from '../util.js';

export type Samples = ArrayLike<number>;
const EDGES_NS = HIST_EDGES_US.map((e) => e * 1000);

/** Nearest-rank percentile on ascending-sorted values: sorted[ceil(p/100*N) - 1]. p given in tenths (999 = p99.9) to avoid FP error. */
export function nearestRank(sorted: ArrayLike<number>, pTenths: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const rank = Math.ceil((pTenths * n) / 1000);
  return sorted[Math.min(n - 1, Math.max(0, rank - 1))];
}

export function bucketIndex(ns: number): number {
  // edges are ascending; last bucket is [10000us, +inf)
  let lo = 0, hi = EDGES_NS.length - 1;
  if (ns >= EDGES_NS[hi]) return hi;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (EDGES_NS[mid] <= ns) lo = mid; else hi = mid - 1; }
  return lo;
}

export function emptyHistogram(): Histogram { return { edges_us: [...HIST_EDGES_US], counts: new Array(HIST_EDGES_US.length).fill(0) }; }

export function histogramOf(ns: Samples, start = 0, end = ns.length): Histogram {
  const h = emptyHistogram();
  for (let i = start; i < end; i++) h.counts[bucketIndex(ns[i])]++;
  return h;
}

function sortedSlice(ns: Samples, start: number, end: number): Float64Array {
  const a = new Float64Array(end - start);
  for (let i = start; i < end; i++) a[i - start] = ns[i];
  a.sort();
  return a;
}

/** Exact MetricStats from raw ns samples [start, end). */
export function computeStats(ns: Samples, budget_us: number, start = 0, end = ns.length): MetricStats {
  const n = Math.max(0, end - start);
  if (n === 0) {
    return { count: 0, min_us: 0, mean_us: 0, stddev_us: 0, p50_us: 0, p90_us: 0, p99_us: 0, p999_us: 0, max_us: 0,
      jitter_p999_us: 0, budget_us, misses: 0, miss_ratio: 0, longest_miss_streak: 0, histogram: emptyHistogram() };
  }
  const sorted = sortedSlice(ns, start, end);
  const budgetNs = budget_us * 1000;
  let sum = 0, misses = 0, streak = 0, longest = 0;
  const h = emptyHistogram();
  for (let i = start; i < end; i++) {
    const v = ns[i];
    sum += v;
    h.counts[bucketIndex(v)]++;
    if (v > budgetNs) { misses++; streak++; if (streak > longest) longest = streak; } else streak = 0;
  }
  const mean = sum / n;
  let sq = 0;
  for (let i = start; i < end; i++) { const d = ns[i] - mean; sq += d * d; }
  const p50 = nearestRank(sorted, 500), p999 = nearestRank(sorted, 999);
  return {
    count: n,
    min_us: round1(sorted[0] / 1000),
    mean_us: round1(mean / 1000),
    stddev_us: round1(Math.sqrt(sq / n) / 1000),
    p50_us: round1(p50 / 1000),
    p90_us: round1(nearestRank(sorted, 900) / 1000),
    p99_us: round1(nearestRank(sorted, 990) / 1000),
    p999_us: round1(p999 / 1000),
    max_us: round1(sorted[n - 1] / 1000),
    jitter_p999_us: round1((p999 - p50) / 1000),
    budget_us,
    misses,
    miss_ratio: round6(misses / n),
    longest_miss_streak: longest,
    histogram: h,
  };
}

/** Percentile estimate from histogram counts (linear interpolation inside the bucket); used for live stats above 200k samples. */
export function histPercentile(h: Histogram, pTenths: number, maxNs: number): number {
  const n = h.counts.reduce((a, b) => a + b, 0);
  if (n === 0) return 0;
  const rank = Math.max(1, Math.ceil((pTenths * n) / 1000));
  let cum = 0;
  for (let i = 0; i < h.counts.length; i++) {
    const c = h.counts[i];
    if (cum + c >= rank) {
      const lo = h.edges_us[i] * 1000;
      const hi = i + 1 < h.edges_us.length ? h.edges_us[i + 1] * 1000 : Math.max(lo, maxNs);
      return Math.min(maxNs, lo + ((rank - cum) / c) * (hi - lo));
    }
    cum += c;
  }
  return maxNs;
}

/** Window index of sample k (250 ms windows of nominal time). */
export function windowOf(k: number, period_us: number): number { return Math.floor((k * period_us) / 250000); }
/** First sample index belonging to window w. */
export function windowStart(w: number, period_us: number): number { return Math.ceil((w * 250000) / period_us); }
export function expectedSamples(duration_s: number, period_us: number): number { return Math.floor((duration_s * 1e6) / period_us); }

/** One 250 ms timeline point from raw samples. Fields for an unmeasured metric are 0. */
export function windowPoint(
  w: number, period_us: number, data: Partial<Record<Metric, Samples>>, counts: Partial<Record<Metric, number>>,
  budgets: Record<Metric, number>,
): TimelinePoint {
  const s = windowStart(w, period_us), e = windowStart(w + 1, period_us);
  const p: TimelinePoint = { i: w, t_ms: w * 250, samples: 0, wake_p50_us: 0, wake_p99_us: 0, wake_max_us: 0, wake_misses: 0,
    rtt_p50_us: 0, rtt_p99_us: 0, rtt_max_us: 0, rtt_misses: 0 };
  for (const m of ['wake', 'rtt'] as Metric[]) {
    const arr = data[m];
    if (!arr) continue;
    const end = Math.min(e, counts[m] ?? arr.length);
    if (end <= s) continue;
    const sorted = sortedSlice(arr, s, end);
    const b = budgets[m] * 1000;
    let misses = 0;
    for (let i = 0; i < sorted.length; i++) if (sorted[i] > b) misses++;
    p[`${m}_p50_us`] = round1(nearestRank(sorted, 500) / 1000);
    p[`${m}_p99_us`] = round1(nearestRank(sorted, 990) / 1000);
    p[`${m}_max_us`] = round1(sorted[sorted.length - 1] / 1000);
    p[`${m}_misses`] = misses;
    p.samples = Math.max(p.samples, sorted.length);
  }
  return p;
}

export interface SpikeCand { metric: Metric; ns: number; index: number }

/** Top-N worst samples of the run, both metrics merged, rank 1 = worst. Ties: lower index first, wake before rtt. */
export function topSpikes(
  data: Partial<Record<Metric, Samples>>, counts: Partial<Record<Metric, number>>, budgets: Record<Metric, number>,
  period_us: number, n = 10,
): Spike[] {
  const top: SpikeCand[] = [];
  for (const m of ['wake', 'rtt'] as Metric[]) {
    const arr = data[m];
    if (!arr) continue;
    const len = Math.min(arr.length, counts[m] ?? arr.length);
    for (let i = 0; i < len; i++) {
      const v = arr[i];
      if (top.length === n && v <= top[n - 1].ns) continue;
      pushTop(top, { metric: m, ns: v, index: i }, n);
    }
  }
  return top.map((c, i) => spikeOf(c.metric, c.ns, c.index, budgets[c.metric], period_us, i + 1));
}

const better = (a: SpikeCand, b: SpikeCand) =>
  a.ns > b.ns || (a.ns === b.ns && (a.index < b.index || (a.index === b.index && a.metric === 'wake' && b.metric === 'rtt')));

/** Insert into a descending top-n list (no-op if it does not qualify). */
export function pushTop(top: SpikeCand[], c: SpikeCand, n = 10): void {
  if (top.length === n && !better(c, top[n - 1])) return;
  let pos = top.length;
  while (pos > 0 && better(c, top[pos - 1])) pos--;
  top.splice(pos, 0, c);
  if (top.length > n) top.pop();
}

export function spikeOf(metric: Metric, ns: number, index: number, budget_us: number, period_us: number, rank = 1): Spike {
  const lat = round1(ns / 1000);
  return { rank, metric, latency_us: lat, t_ms: round1((index * period_us) / 1000), index, over_budget_us: round1(Math.max(0, lat - budget_us)) };
}
