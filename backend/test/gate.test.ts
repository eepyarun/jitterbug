import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluateGate, baselineFromRun, regate } from '../src/collector/gate.js';
import { MOCK_DATA_PATH } from '../src/paths.js';
import type { Run } from '../src/types.js';

const mock = JSON.parse(readFileSync(MOCK_DATA_PATH, 'utf8'));
const runs = mock.runs as Record<string, Run>;

describe('gate rules reproduce MOCK_DATA runs[*].gate from runs[*].metrics', () => {
  for (const [id, run] of Object.entries(runs)) {
    it(id, () => {
      const baseline = run.gate_config.baseline_run_id ? runs[run.gate_config.baseline_run_id] : null;
      const g = evaluateGate(run.metrics!, run.gate_config, baselineFromRun(baseline), run.gate!.evaluated_at);
      expect(g).toEqual(run.gate);
    });
  }
});

describe('gate semantics', () => {
  const stats = { wake: { count: 1000, misses: 1, miss_ratio: 0.001, p999_us: 200, max_us: 1000 } };
  const cfg = { wake_budget_us: 200, rtt_budget_us: 150, max_miss_ratio: 0.001, hard_limit_multiplier: 5, baseline_run_id: null, max_regression_pct: 20 };
  it('actual == limit passes (comparator <=)', () => {
    const g = evaluateGate(stats, cfg, null);
    expect(g.passed).toBe(true);
    expect(g.summary).toBe('PASS: all 3 rules satisfied');
    expect(g.rules.map((r) => r.id)).toEqual(['wake.miss_ratio', 'wake.p999', 'wake.max']);
  });
  it('fail summary lists failed ids', () => {
    const g = evaluateGate({ wake: { ...stats.wake, max_us: 1000.1 } }, cfg, null);
    expect(g.summary).toBe('FAIL: 1 of 3 rules failed (wake.max)');
  });
  it('baseline rule only when baseline_run_id is set', () => {
    const g = evaluateGate(stats, { ...cfg, baseline_run_id: 'run_00000000' }, { wake: { p999_us: 100 } });
    const r = g.rules.find((x) => x.id === 'wake.baseline_p999')!;
    expect(r.limit).toBe(120);
    expect(r.passed).toBe(false);
  });
});

describe('re-gate (POST /api/runs/:id/gate)', () => {
  const a = runs.run_a1f3c9d2;
  it('histogram-bucket fallback for seeded runs (no samples file)', () => {
    const g = regate(a, { ...a.gate_config, wake_budget_us: 1000, rtt_budget_us: 1000 }, null, null);
    const wm = g.rules.find((r) => r.id === 'wake.miss_ratio')!;
    const counts = a.metrics!.wake!.histogram.counts;
    const expected = counts.slice(15).reduce((x, y) => x + y, 0) / a.metrics!.wake!.count; // buckets with edge >= 1000
    expect(wm.actual).toBeCloseTo(expected, 6);
    expect(wm.description).toBe('wake deadline-miss ratio (latency > 1000 us)');
  });
  it('same budget keeps the exact stored misses', () => {
    const g = regate(a, a.gate_config, null, null);
    expect(g.rules.map((r) => [r.id, r.actual])).toEqual(a.gate!.rules.map((r) => [r.id, r.actual]));
  });
  it('exact recount from raw samples', () => {
    const fake: Run = JSON.parse(JSON.stringify(a));
    fake.metrics!.wake!.count = 4; fake.metrics!.rtt!.count = 4;
    const g = regate(fake, { ...a.gate_config, wake_budget_us: 25 }, { period_ns: 1e6, wake: [10000, 30000, 26000, 25000], rtt: [1, 2, 3, 4] }, null);
    expect(g.rules.find((r) => r.id === 'wake.miss_ratio')!.actual).toBe(0.5);
  });
});
