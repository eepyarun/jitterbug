// Deterministic rule-based explainer (the logic behind the MOCK_DATA explanations). No network.
import type { DeepPartialConfig, Explanation, Finding, Metric, MetricStats, Run, Suggestion } from '../types.js';
import { configDiff } from '../collector/summary.js';
import { isoNow } from '../util.js';

const f1 = (x: number) => x.toFixed(1);
const wl = (w: string) => w.replace('_', ' ');
const pct1 = (r: number) => (r * 100).toFixed(1);
const shortId = (id: string) => id.replace(/^run_/, '');
const noun = (m: Metric) => (m === 'wake' ? 'wake-up deadlines' : 'message round trips');

export function caveatsFor(runs: Run[]): string[] {
  const out: string[] = [];
  if (runs.some((r) => r.target.kind === 'simulated')) out.push('Numbers come from a simulated target in mock mode.');
  if (runs.some((r) => r.target.kind === 'simulated' || r.target.kind === 'qnx-qemu'))
    out.push('On QEMU, absolute latencies include host scheduling noise; compare runs relative to each other.');
  if (runs.some((r) => r.samples.dropped > 0)) out.push('Some samples were dropped by the target ring buffer; statistics cover the received samples only.');
  if (runs.some((r) => r.status === 'aborted')) out.push('At least one run was stopped early; its statistics are partial.');
  return out;
}

function failedMetrics(r: Run): Metric[] {
  const ids = (r.gate?.rules ?? []).filter((x) => !x.passed).map((x) => x.metric);
  return (['wake', 'rtt'] as Metric[]).filter((m) => ids.includes(m));
}

function sharesWithLoad(r: Run): 'same' | 'below' | null {
  const c = r.config;
  if (c.workload === 'idle') return null;
  if (c.priority === c.stress.priority) return 'same';
  if (c.priority < c.stress.priority) return 'below';
  return null;
}

export function explainRun(r: Run): Omit<Explanation, 'provider' | 'model'> {
  const c = r.config, g = r.gate_config;
  const findings: Finding[] = [];
  const suggestions: Suggestion[] = [];
  const failing = failedMetrics(r);
  const passed = r.gate ? r.gate.passed : failing.length === 0;
  const w = r.metrics?.wake, t = r.metrics?.rtt;
  const contention = sharesWithLoad(r);
  let summary: string;

  if (!passed) {
    const pm: Metric = failing.includes('wake') ? 'wake' : 'rtt';
    const s = r.metrics![pm]!;
    const budget = pm === 'wake' ? g.wake_budget_us : g.rtt_budget_us;
    const cause = contention
      ? 'The cause is scheduling contention rather than the message path itself.'
      : c.workload === 'idle'
        ? 'With no load running, the remaining tail points at the platform itself (timer resolution or host/QEMU noise).'
        : 'The probe already outranks the load, so look at higher-priority system work, interrupts or host/QEMU noise.';
    summary = pm === 'wake'
      ? `Run ${r.id} fails the gate: the probe at ${c.policy} priority ${c.priority} misses its ${budget} us wake-up deadline in ${pct1(s.miss_ratio)}% of periods under ${wl(c.workload)}, with a worst case of ${f1(s.max_us)} us. ${cause}`
      : `Run ${r.id} fails the gate: wake-ups stay within budget but the MsgSend/MsgReceive round trip misses its ${budget} us budget in ${pct1(s.miss_ratio)}% of samples, with a worst case of ${f1(s.max_us)} us. The delay is in the message path (echo server scheduling or payload size).`;
    findings.push({
      severity: 'critical', title: c.workload === 'idle' ? 'Deadline misses' : 'Deadline misses under load',
      detail: `${s.misses} of ${s.count} ${noun(pm)} (${pct1(s.miss_ratio)}%) exceeded the ${budget} us budget; worst case ${f1(s.max_us)} us (${f1(s.max_us / budget)}x budget).`,
      evidence: { metric: pm, p999_us: s.p999_us, max_us: s.max_us, miss_ratio: s.miss_ratio },
    });
    if (s.p50_us > 0 && s.p999_us / s.p50_us >= 5) {
      findings.push({
        severity: 'warning', title: 'Heavy latency tail',
        detail: `p99.9 is ${Math.round(s.p999_us / s.p50_us)}x the median (${f1(s.p999_us)} us vs ${f1(s.p50_us)} us): typical ${pm === 'wake' ? 'wake-ups' : 'round trips'} are fine but the tail is not.`,
        evidence: { metric: pm, p50_us: s.p50_us, p999_us: s.p999_us },
      });
    }
    if (contention === 'same') {
      findings.push({
        severity: 'warning', title: 'Probe shares priority and policy with the load',
        detail: `The probe runs at ${c.policy} priority ${c.priority}, the same as the ${c.workload} workload threads, so they time-slice (round-robin) and the probe waits for a slice to expire before it runs. Worst cases cluster near a few milliseconds, the order of the default round-robin timeslice.`,
        evidence: { policy: c.policy, priority: c.priority, stress_priority: c.stress.priority },
      });
    } else if (contention === 'below') {
      findings.push({
        severity: 'warning', title: 'Probe runs below the load',
        detail: `The probe runs at ${c.policy} priority ${c.priority}, below the ${c.workload} workload threads at priority ${c.stress.priority}, so it only runs when they block or are preempted.`,
        evidence: { policy: c.policy, priority: c.priority, stress_priority: c.stress.priority },
      });
    }
    if (pm === 'wake' && t && failing.includes('rtt')) {
      findings.push({
        severity: 'info', title: 'Message passing is affected the same way',
        detail: `MsgSend/MsgReceive round-trip p99.9 is ${f1(t.p999_us)} us against a ${g.rtt_budget_us} us budget (p50 ${f1(t.p50_us)} us), so the sender inherits the scheduling delay.`,
        evidence: { metric: 'rtt', p50_us: t.p50_us, p999_us: t.p999_us },
      });
    }
    if (r.samples.dropped > 0) {
      findings.push({ severity: 'warning', title: 'Samples dropped on the target',
        detail: `${r.samples.dropped} samples were overwritten in the target ring buffer before they could be sent.`, evidence: { dropped: r.samples.dropped } });
    }
    if (contention || (c.policy !== 'SCHED_FIFO' && c.workload !== 'idle')) {
      const prio = Math.min(63, Math.max(60, c.stress.priority + 10));
      suggestions.push({
        title: 'Raise the probe above the load and use SCHED_FIFO',
        rationale: 'A higher fixed priority with FIFO scheduling means the probe preempts load threads as soon as its timer fires and is never time-sliced out.',
        config_patch: { policy: 'SCHED_FIFO', priority: prio, mlockall: true },
        expected_effect: 'Wake p99.9 should fall by an order of magnitude or more, into the tens of microseconds.',
      });
      suggestions.push({
        title: 'Keep load threads well below the probe',
        rationale: 'Leave headroom between the real-time task and best-effort work so a future higher-priority helper does not recreate the problem.',
        config_patch: { stress: { priority: Math.min(c.stress.priority, 10) } },
        expected_effect: 'Prevents regression when more tasks are added.',
      });
    } else {
      if (c.runmask === null) suggestions.push({ title: 'Pin the probe to one CPU', rationale: 'A fixed runmask avoids migrations and cache refills between CPUs.',
        config_patch: { runmask: 1 }, expected_effect: 'Trims the residual tail caused by thread migration.' });
      if (!c.mlockall) suggestions.push({ title: 'Lock memory', rationale: 'mlockall() prevents page faults in the measurement loop.',
        config_patch: { mlockall: true }, expected_effect: 'Removes rare page-fault spikes.' });
      if (suggestions.length === 0) suggestions.push({ title: 'Relax the budget or reduce the load', rationale: 'The configuration is already tuned; the remaining tail comes from the platform.',
        config_patch: {}, expected_effect: 'Shows the smallest budget this platform can guarantee.' });
    }
  } else {
    const parts: string[] = [];
    if (w) parts.push(`wake p99.9 ${f1(w.p999_us)} us`);
    if (t) parts.push(`round-trip p99.9 ${f1(t.p999_us)} us`);
    const worst = [w, t].filter(Boolean).map((s) => `${f1(s!.max_us)} us`).join(' / ');
    summary = `Run ${r.id} passes the gate (${wl(c.workload)}): ${parts.join(', ')}, worst case ${worst}.`;
    const d: string[] = [];
    if (w) d.push(`Wake p99.9 is ${f1(w.p999_us)} us (${Math.round((w.p999_us / g.wake_budget_us) * 100)}% of the ${g.wake_budget_us} us budget)`);
    if (t) d.push(`message round-trip p99.9 is ${f1(t.p999_us)} us (${Math.round((t.p999_us / g.rtt_budget_us) * 100)}% of ${g.rtt_budget_us} us)`);
    const ev: Record<string, unknown> = {};
    if (w) ev.wake_p999_us = w.p999_us;
    if (t) ev.rtt_p999_us = t.p999_us;
    findings.push({ severity: 'info', title: 'Within budget',
      detail: `${d.join('; ')}. Worst cases: ${[w, t].filter(Boolean).map((s) => `${f1(s!.max_us)} us`).join(' and ')}.`, evidence: ev });
    const wm = w?.misses ?? 0, tm = t?.misses ?? 0;
    if (wm + tm > 0) {
      findings.push({ severity: 'warning', title: 'Isolated deadline misses',
        detail: `${wm} wake and ${tm} round-trip samples exceeded their budgets but stayed under the allowed miss ratio of ${g.max_miss_ratio}.`,
        evidence: { wake_misses: wm, rtt_misses: tm } });
    }
    suggestions.push({ title: 'Tighten the budget to find the real margin',
      rationale: 'There is headroom; lowering the budget shows how close the system is to failing.', config_patch: {},
      expected_effect: 'Reveals the smallest budget this configuration can guarantee.' });
  }
  return { id: `exp_${shortId(r.id)}`, run_id: r.id, compare_to_run_id: null, generated_at: isoNow(), summary, findings, suggestions, caveats: caveatsFor([r]) };
}

function patchFromDiff(diff: { field: string; a: unknown; b: unknown }[], side: 'a' | 'b'): DeepPartialConfig {
  const patch: Record<string, unknown> = {};
  for (const d of diff) {
    const v = d[side];
    if (d.field.startsWith('stress.')) {
      const k = d.field.slice(7);
      patch.stress = { ...((patch.stress as object) ?? {}), [k]: v };
    } else if (d.field !== 'duration_s') patch[d.field] = v;
  }
  return patch as DeepPartialConfig;
}

export function explainPair(a: Run, b: Run): Omit<Explanation, 'provider' | 'model'> {
  const findings: Finding[] = [];
  const suggestions: Suggestion[] = [];
  const diff = configDiff(a.config, b.config);
  const ga = !!a.gate?.passed, gb = !!b.gate?.passed;
  const pct = (x: number, y: number) => (x === 0 ? 'n/a' : `${(((y - x) / x) * 100).toFixed(1)}%`);
  const clauses: string[] = [];
  const verb = (x: number, y: number) => (y < x ? 'cuts' : y > x ? 'raises' : 'leaves');
  const wa = a.metrics?.wake, wb = b.metrics?.wake, ta = a.metrics?.rtt, tb = b.metrics?.rtt;
  if (wa && wb) clauses.push(`${verb(wa.p999_us, wb.p999_us)} wake p99.9 from ${f1(wa.p999_us)} us to ${f1(wb.p999_us)} us (${pct(wa.p999_us, wb.p999_us)})`);
  if (ta && tb) clauses.push(`${clauses.length ? '' : `${verb(ta.p999_us, tb.p999_us)} `}message round-trip p99.9 from ${f1(ta.p999_us)} us to ${f1(tb.p999_us)} us (${pct(ta.p999_us, tb.p999_us)})`);
  const sched = diff.some((d) => d.field === 'policy' || d.field === 'priority');
  const lead = sched
    ? `Switching from ${a.config.policy} priority ${a.config.priority} (run ${a.id}) to ${b.config.policy} priority ${b.config.priority} (run ${b.id})`
    : diff.length
      ? `Changing ${diff.map((d) => d.field).join(', ')} (run ${a.id} → run ${b.id})`
      : `Re-running the same configuration (run ${a.id} → run ${b.id})`;
  const gateClause = ga === gb ? `the gate stays ${ga ? 'PASS' : 'FAIL'}` : `the gate goes from ${ga ? 'PASS' : 'FAIL'} to ${gb ? 'PASS' : 'FAIL'}`;
  const summary = `${lead} ${clauses.join(' and ')}; ${gateClause}.`;

  const maxA = Math.max(wa?.max_us ?? 0, ta?.max_us ?? 0), maxB = Math.max(wb?.max_us ?? 0, tb?.max_us ?? 0);
  const ratio = maxB > 0 ? maxA / maxB : Infinity;
  const title = ratio >= 10 ? 'Worst case shrinks by orders of magnitude' : ratio > 1.05 ? 'Worst case shrinks' : ratio < 0.95 ? 'Worst case grows' : 'Worst case about the same';
  const parts: string[] = [];
  const ev: Record<string, unknown> = {};
  if (wa && wb) { parts.push(`Wake max ${f1(wa.max_us)} us → ${f1(wb.max_us)} us`); ev.wake_max_us = [wa.max_us, wb.max_us]; }
  if (ta && tb) { parts.push(`message round-trip max ${f1(ta.max_us)} us → ${f1(tb.max_us)} us`); ev.rtt_max_us = [ta.max_us, tb.max_us]; }
  findings.push({ severity: ratio < 0.95 ? 'warning' : 'info', title, detail: `${parts.join('; ')}.`, evidence: ev });
  const m0: MetricStats | undefined = wa && wb ? wa : ta;
  const m1: MetricStats | undefined = wa && wb ? wb : tb;
  if (m0 && m1 && m0.p50_us > 0 && m0.p999_us > 0) {
    const medChange = Math.abs((m1.p50_us - m0.p50_us) / m0.p50_us), tailChange = Math.abs((m1.p999_us - m0.p999_us) / m0.p999_us);
    if (tailChange > medChange) {
      const name = wa && wb ? 'Wake' : 'Round-trip';
      findings.push({ severity: 'info', title: 'Median barely changes; the tail does',
        detail: `${name} p50 ${f1(m0.p50_us)} us → ${f1(m1.p50_us)} us. Determinism comes from the tail, which is what a real-time guarantee is about.`,
        evidence: { [wa && wb ? 'wake_p50_us' : 'rtt_p50_us']: [m0.p50_us, m1.p50_us] } });
    }
  }
  if (gb) {
    suggestions.push({ title: "Adopt run B's configuration as the CI baseline",
      rationale: 'It passes with large headroom; pin it as baseline_run_id so future regressions fail the gate.',
      config_patch: patchFromDiff(diff, 'b'), expected_effect: `Future builds that regress p99.9 by more than ${b.gate_config.max_regression_pct}% fail the gate.` });
  } else if (ga) {
    suggestions.push({ title: "Revert to run A's configuration", rationale: 'Run A passed the gate and run B does not; the change made things worse.',
      config_patch: patchFromDiff(diff, 'a'), expected_effect: 'Restores the passing behaviour of run A.' });
  } else {
    suggestions.push(...explainRun(b).suggestions);
  }
  return { id: `exp_${shortId(a.id)}_vs_${shortId(b.id)}`, run_id: a.id, compare_to_run_id: b.id, generated_at: isoNow(), summary, findings, suggestions,
    caveats: caveatsFor([a, b]) };
}
