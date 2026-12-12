// Client-side gate evaluation (SPEC section 7 gate rules). Used only by USE_MOCK mode for
// POST /api/runs/:id/gate and for aborted mock runs; the backend is authoritative in live mode.
import type { GateConfig, GateResult, GateRule, Histogram, Metric, MetricStats, Run } from "./types";

const r1 = (x: number) => Math.round(x * 10) / 10;
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Misses from whole histogram buckets at or above the budget (backend fallback for runs without raw samples). */
export function missesFromHistogram(h: Histogram, budgetUs: number): number {
  let n = 0;
  h.edges_us.forEach((edge, i) => {
    if (edge >= budgetUs) n += h.counts[i] ?? 0;
  });
  return n;
}

export function evaluateGate(
  metrics: Run["metrics"],
  cfg: GateConfig,
  opts: { baseline?: Run["metrics"]; evaluatedAt?: string; storedBudgets?: Partial<Record<Metric, number>> } = {},
): GateResult {
  const rules: GateRule[] = [];
  for (const m of ["wake", "rtt"] as Metric[]) {
    const s: MetricStats | undefined = metrics?.[m];
    if (!s) continue;
    const budget = m === "wake" ? cfg.wake_budget_us : cfg.rtt_budget_us;
    const sameBudget = opts.storedBudgets?.[m] === budget || s.budget_us === budget;
    const misses = sameBudget ? s.misses : missesFromHistogram(s.histogram, budget);
    const ratio = s.count ? r6(misses / s.count) : 0;
    rules.push(
      { id: `${m}.miss_ratio`, metric: m, description: `${m} deadline-miss ratio (latency > ${budget} us)`, comparator: "<=", limit: cfg.max_miss_ratio, actual: ratio, unit: "ratio", passed: ratio <= cfg.max_miss_ratio },
      { id: `${m}.p999`, metric: m, description: `${m} p99.9 latency within budget`, comparator: "<=", limit: budget, actual: s.p999_us, unit: "us", passed: s.p999_us <= budget },
      { id: `${m}.max`, metric: m, description: `${m} worst case within hard limit (${cfg.hard_limit_multiplier}x budget)`, comparator: "<=", limit: r1(budget * cfg.hard_limit_multiplier), actual: s.max_us, unit: "us", passed: s.max_us <= budget * cfg.hard_limit_multiplier },
    );
    const b = opts.baseline?.[m];
    if (cfg.baseline_run_id && b) {
      const limit = r1(b.p999_us * (1 + cfg.max_regression_pct / 100));
      rules.push({ id: `${m}.baseline_p999`, metric: m, description: `${m} p99.9 regression vs baseline run (max +${cfg.max_regression_pct}%)`, comparator: "<=", limit, actual: s.p999_us, unit: "us", passed: s.p999_us <= limit });
    }
  }
  const failed = rules.filter((r) => !r.passed);
  return {
    passed: failed.length === 0,
    evaluated_at: opts.evaluatedAt ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    config: cfg,
    rules,
    summary: failed.length === 0
      ? `PASS: all ${rules.length} rules satisfied`
      : `FAIL: ${failed.length} of ${rules.length} rules failed (${failed.map((r) => r.id).join(", ")})`,
  };
}
