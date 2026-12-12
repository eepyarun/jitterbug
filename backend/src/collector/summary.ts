import type { Comparison, Delta, Metric, Run, RunConfig, RunSummary, StatKey } from '../types.js';
import { round1, round6 } from '../util.js';

export function toSummary(r: Run): RunSummary {
  const w = r.metrics?.wake, t = r.metrics?.rtt;
  return {
    id: r.id, label: r.label, status: r.status, created_at: r.created_at, finished_at: r.finished_at,
    source: r.target.kind, config: r.config,
    gate_passed: r.gate ? r.gate.passed : null,
    gate_failed_rules: r.gate ? r.gate.rules.filter((x) => !x.passed).length : null,
    headline: {
      wake_p50_us: w?.p50_us ?? 0, wake_p999_us: w?.p999_us ?? 0, wake_max_us: w?.max_us ?? 0, wake_misses: w?.misses ?? 0,
      rtt_p50_us: t?.p50_us ?? 0, rtt_p999_us: t?.p999_us ?? 0, rtt_max_us: t?.max_us ?? 0, rtt_misses: t?.misses ?? 0,
      samples: r.samples.wake + r.samples.rtt,
    },
  };
}

const STAT_KEYS: StatKey[] = ['p50_us', 'p99_us', 'p999_us', 'max_us', 'mean_us', 'miss_ratio'];

/** Flattened RunConfig fields in contract order (stress.* expanded). */
export function flattenConfig(c: RunConfig): [string, unknown][] {
  return [
    ['workload', c.workload], ['policy', c.policy], ['priority', c.priority], ['runmask', c.runmask], ['mlockall', c.mlockall],
    ['period_us', c.period_us], ['payload_bytes', c.payload_bytes], ['duration_s', c.duration_s],
    ['stress.threads', c.stress.threads], ['stress.priority', c.stress.priority], ['stress.policy', c.stress.policy],
    ['measure', c.measure],
  ];
}

export function configDiff(a: RunConfig, b: RunConfig): { field: string; a: unknown; b: unknown }[] {
  const fb = new Map(flattenConfig(b));
  return flattenConfig(a)
    .filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(fb.get(k)))
    .map(([k, v]) => ({ field: k, a: v, b: fb.get(k) }));
}

function delta(a: number, b: number, ratio: boolean): Delta {
  const d = ratio ? round6(b - a) : round1(b - a);
  return { a, b, delta: d, delta_pct: a === 0 ? null : round1(((b - a) / a) * 100) };
}

const fmt1 = (x: number) => x.toFixed(1);
export const pctStr = (p: number | null) => (p === null ? 'n/a' : `${p.toFixed(1)}%`);

export function compareRuns(a: Run, b: Run): Comparison {
  const metrics = {} as Comparison['metrics'];
  for (const m of ['wake', 'rtt'] as Metric[]) {
    const sa = a.metrics?.[m], sb = b.metrics?.[m];
    const rec = {} as Record<StatKey, Delta>;
    for (const k of STAT_KEYS) rec[k] = delta(sa?.[k] ?? 0, sb?.[k] ?? 0, k === 'miss_ratio');
    metrics[m] = rec;
  }
  const w = metrics.wake.p999_us, r = metrics.rtt.p999_us;
  const relDiff = (d: Delta) => (d.a === 0 && d.b === 0 ? 0 : Math.abs(d.b - d.a) / Math.max(Math.abs(d.a), 1e-9));
  const hasWake = !!(a.metrics?.wake && b.metrics?.wake), hasRtt = !!(a.metrics?.rtt && b.metrics?.rtt);
  let winner: 'a' | 'b' | 'tie';
  const wakeClose = !hasWake || relDiff(w) < 0.05, rttClose = !hasRtt || relDiff(r) < 0.05;
  if (wakeClose && rttClose) winner = 'tie';
  else if (hasWake) winner = w.b < w.a ? 'b' : w.b > w.a ? 'a' : 'tie';
  else winner = r.b < r.a ? 'b' : r.b > r.a ? 'a' : 'tie';
  const ga = !!a.gate?.passed, gb = !!b.gate?.passed;
  const parts: string[] = [];
  if (hasWake) parts.push(`wake p99.9 ${pctStr(w.delta_pct)} (${fmt1(w.a)} us → ${fmt1(w.b)} us)`);
  if (hasRtt) parts.push(`message round-trip p99.9 ${pctStr(r.delta_pct)} (${fmt1(r.a)} us → ${fmt1(r.b)} us)`);
  const headline = `B vs A: ${parts.join(', ')}; gate ${ga ? 'PASS' : 'FAIL'} → ${gb ? 'PASS' : 'FAIL'}`;
  return { a: toSummary(a), b: toSummary(b), config_diff: configDiff(a.config, b.config), metrics,
    verdict: { winner, gate_a_passed: ga, gate_b_passed: gb, headline } };
}
