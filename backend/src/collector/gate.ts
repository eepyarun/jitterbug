// Gate rules per API_CONTRACT section 2 (GateRule/GateResult) and SPEC section 7.
import type { GateConfig, GateResult, GateRule, Metric, MetricStats, Run, SamplesFile } from '../types.js';
import { isoNow, round1, round6 } from '../util.js';

type StatsLike = Pick<MetricStats, 'count' | 'misses' | 'miss_ratio' | 'p999_us' | 'max_us'>;

const fmtNum = (x: number) => String(x);

export function budgetOf(g: GateConfig, m: Metric): number { return m === 'wake' ? g.wake_budget_us : g.rtt_budget_us; }

/**
 * Evaluate the gate. `stats` holds, per measured metric, the stats with misses computed against THIS config's budget.
 * `baseline` (optional) supplies p99.9 per metric of the baseline run.
 */
export function evaluateGate(
  stats: Partial<Record<Metric, StatsLike>>, g: GateConfig, baseline: Partial<Record<Metric, { p999_us: number }>> | null,
  evaluatedAt: string = isoNow(),
): GateResult {
  const rules: GateRule[] = [];
  for (const m of ['wake', 'rtt'] as Metric[]) {
    const s = stats[m];
    if (!s) continue;
    const budget = budgetOf(g, m);
    rules.push(rule(`${m}.miss_ratio`, m, `${m} deadline-miss ratio (latency > ${fmtNum(budget)} us)`, g.max_miss_ratio, s.miss_ratio, 'ratio'));
    rules.push(rule(`${m}.p999`, m, `${m} p99.9 latency within budget`, budget, s.p999_us, 'us'));
    rules.push(rule(`${m}.max`, m, `${m} worst case within hard limit (${fmtNum(g.hard_limit_multiplier)}x budget)`,
      round1(budget * g.hard_limit_multiplier), s.max_us, 'us'));
    const bm = baseline?.[m];
    if (g.baseline_run_id && bm) {
      rules.push(rule(`${m}.baseline_p999`, m, `${m} p99.9 regression vs baseline run (max +${fmtNum(g.max_regression_pct)}%)`,
        round1(bm.p999_us * (1 + g.max_regression_pct / 100)), s.p999_us, 'us'));
    }
  }
  const failed = rules.filter((r) => !r.passed);
  const summary = failed.length === 0
    ? `PASS: all ${rules.length} rules satisfied`
    : `FAIL: ${failed.length} of ${rules.length} rules failed (${failed.map((r) => r.id).join(', ')})`;
  return { passed: failed.length === 0, evaluated_at: evaluatedAt, config: { ...g }, rules, summary };
}

function rule(id: string, metric: Metric, description: string, limit: number, actual: number, unit: 'us' | 'ratio'): GateRule {
  return { id, metric, description, comparator: '<=', limit, actual, unit, passed: actual <= limit };
}

export function baselineFromRun(run: Run | null | undefined): Partial<Record<Metric, { p999_us: number }>> | null {
  if (!run || !run.metrics) return null;
  const out: Partial<Record<Metric, { p999_us: number }>> = {};
  for (const m of ['wake', 'rtt'] as Metric[]) { const s = run.metrics[m]; if (s) out[m] = { p999_us: s.p999_us }; }
  return out;
}

/**
 * Re-evaluate a finished run with a new GateConfig (POST /api/runs/:id/gate).
 * Misses are recomputed from raw samples when available; otherwise from whole histogram buckets at or above the budget.
 */
export function regate(run: Run, g: GateConfig, samples: SamplesFile | null, baseline: Run | null): GateResult {
  const stats: Partial<Record<Metric, StatsLike>> = {};
  for (const m of ['wake', 'rtt'] as Metric[]) {
    const s = run.metrics?.[m];
    if (!s) continue;
    const budget = budgetOf(g, m);
    let misses: number;
    const raw = samples?.[m];
    if (raw && raw.length === s.count) {
      const b = budget * 1000;
      misses = 0;
      for (let i = 0; i < raw.length; i++) if (raw[i] > b) misses++;
    } else if (budget === s.budget_us) {
      misses = s.misses;
    } else {
      misses = 0;
      s.histogram.edges_us.forEach((e, i) => { if (e >= budget) misses += s.histogram.counts[i]; });
    }
    stats[m] = { count: s.count, misses, miss_ratio: s.count ? round6(misses / s.count) : 0, p999_us: s.p999_us, max_us: s.max_us };
  }
  return evaluateGate(stats, g, baselineFromRun(baseline));
}
