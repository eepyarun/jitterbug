import { describe, expect, it } from 'vitest';
import { bucketIndex, computeStats, histogramOf, nearestRank, topSpikes, windowPoint, windowStart, histPercentile } from '../src/collector/stats.js';

describe('nearest-rank percentiles', () => {
  it('matches sorted[ceil(p/100*N)-1]', () => {
    const s = Array.from({ length: 1000 }, (_, i) => i + 1); // 1..1000
    expect(nearestRank(s, 500)).toBe(500);
    expect(nearestRank(s, 990)).toBe(990);
    expect(nearestRank(s, 999)).toBe(999);
    expect(nearestRank(s, 1000)).toBe(1000);
  });
  it('avoids floating point off-by-one (p99.9 of 15000 = rank 14985)', () => {
    const s = Array.from({ length: 15000 }, (_, i) => i + 1);
    expect(nearestRank(s, 999)).toBe(14985);
  });
  it('small N', () => {
    expect(nearestRank([7], 999)).toBe(7);
    expect(nearestRank([1, 2, 3], 500)).toBe(2);
    expect(nearestRank([], 500)).toBe(0);
  });
});

describe('histogram buckets', () => {
  it('bucket i covers [edge_i, edge_i+1); last is open-ended', () => {
    expect(bucketIndex(0)).toBe(0);
    expect(bucketIndex(4999)).toBe(0);
    expect(bucketIndex(5000)).toBe(1);
    expect(bucketIndex(199999)).toBe(10);
    expect(bucketIndex(200000)).toBe(11);
    expect(bucketIndex(10_000_000)).toBe(18);
    expect(bucketIndex(99_000_000)).toBe(18);
  });
  it('counts sum to N', () => {
    const ns = [1000, 6000, 250000, 12_000_000, 12_000_000];
    const h = histogramOf(ns);
    expect(h.counts.reduce((a, b) => a + b, 0)).toBe(5);
    expect(h.counts[18]).toBe(2);
  });
});

describe('computeStats', () => {
  it('computes mean, population stddev, misses (strictly greater), streak, rounding', () => {
    // us: 10, 20, 300, 400, 30 ; budget 200
    const ns = [10000, 20000, 300000, 400000, 30000];
    const s = computeStats(ns, 200);
    expect(s.count).toBe(5);
    expect(s.min_us).toBe(10);
    expect(s.max_us).toBe(400);
    expect(s.mean_us).toBe(152);
    const mean = 152, sd = Math.sqrt([10, 20, 300, 400, 30].reduce((a, x) => a + (x - mean) ** 2, 0) / 5);
    expect(s.stddev_us).toBe(Math.round(sd * 10) / 10);
    expect(s.misses).toBe(2);
    expect(s.miss_ratio).toBe(0.4);
    expect(s.longest_miss_streak).toBe(2);
    expect(s.p50_us).toBe(30);
    expect(s.jitter_p999_us).toBe(370);
  });
  it('exactly-at-budget is not a miss', () => {
    expect(computeStats([200000, 200001], 200).misses).toBe(1);
  });
  it('rounds to 0.1 us after computing on ns', () => {
    const s = computeStats([12345, 12355], 200);
    expect(s.min_us).toBe(12.3);
    expect(s.max_us).toBe(12.4);
  });
  it('empty input', () => {
    expect(computeStats([], 100).count).toBe(0);
  });
});

describe('windows and spikes', () => {
  it('windows are 250 ms of nominal time', () => {
    expect(windowStart(1, 1000)).toBe(250);
    expect(windowStart(1, 300)).toBe(834);
    const data = { wake: Array.from({ length: 500 }, (_, i) => (i === 300 ? 900000 : 10000)) };
    const p = windowPoint(1, 1000, data, { wake: 500 }, { wake: 200, rtt: 150 });
    expect(p).toMatchObject({ i: 1, t_ms: 250, samples: 250, wake_max_us: 900, wake_misses: 1, rtt_p50_us: 0 });
  });
  it('top spikes merge metrics, rank 1 = worst, t_ms = index * period', () => {
    const wake = [10000, 500000, 20000, 30000];
    const rtt = [600000, 1000, 1000, 1000];
    const sp = topSpikes({ wake, rtt }, { wake: 4, rtt: 4 }, { wake: 200, rtt: 150 }, 1000, 3);
    expect(sp.map((s) => [s.rank, s.metric, s.latency_us, s.index, s.t_ms, s.over_budget_us])).toEqual([
      [1, 'rtt', 600, 0, 0, 450], [2, 'wake', 500, 1, 1, 300], [3, 'wake', 30, 3, 3, 0]]);
  });
  it('histogram percentile estimate stays within the bucket', () => {
    const ns = Array.from({ length: 1000 }, (_, i) => (i < 990 ? 12000 : 3_000_000));
    const h = histogramOf(ns);
    const p50 = histPercentile(h, 500, 3_000_000);
    expect(p50).toBeGreaterThanOrEqual(10000);
    expect(p50).toBeLessThan(15000);
  });
});
