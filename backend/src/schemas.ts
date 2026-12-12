// zod schemas for every contract type (API_CONTRACT sections 1-4). Used by tests against docs/MOCK_DATA.json and live responses.
import { z } from 'zod';

export const Workload = z.enum(['idle', 'cpu_stress', 'io_stress']);
export const Policy = z.enum(['SCHED_FIFO', 'SCHED_RR', 'SCHED_OTHER']);
export const Metric = z.enum(['wake', 'rtt']);
export const RunStatus = z.enum(['queued', 'starting', 'running', 'stopping', 'completed', 'failed', 'aborted']);
export const TargetKind = z.enum(['qnx-qemu', 'qnx-hw', 'simulated']);
const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, 'ISO 8601 UTC second precision');
const runId = z.string().regex(/^run_[0-9a-f]{8}$/);
const us = z.number().refine((x) => Math.abs(x * 10 - Math.round(x * 10)) < 1e-6, 'at most 1 decimal');

export const RunConfig = z.object({
  workload: Workload, policy: Policy, priority: z.number().int().min(1).max(63), runmask: z.number().int().positive().nullable(),
  mlockall: z.boolean(), period_us: z.number().int().min(100).max(100000), payload_bytes: z.number().int().min(8).max(4096),
  duration_s: z.number().int().min(5).max(120),
  stress: z.object({ threads: z.number().int().positive().nullable(), priority: z.number().int().min(1).max(63), policy: Policy }).strict(),
  measure: z.array(Metric).min(1),
}).strict();

export const GateConfig = z.object({
  wake_budget_us: z.number().positive(), rtt_budget_us: z.number().positive(), max_miss_ratio: z.number().min(0).max(1),
  hard_limit_multiplier: z.number().min(1), baseline_run_id: z.string().nullable(), max_regression_pct: z.number().min(0),
}).strict();

export const HIST_EDGES = [0, 5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 2000, 5000, 10000];
export const Histogram = z.object({
  edges_us: z.array(z.number()).refine((e) => JSON.stringify(e) === JSON.stringify(HIST_EDGES), 'fixed edges'),
  counts: z.array(z.number().int().min(0)).length(HIST_EDGES.length),
}).strict();

export const MetricStats = z.object({
  count: z.number().int().min(0), min_us: us, mean_us: us, stddev_us: us, p50_us: us, p90_us: us, p99_us: us, p999_us: us, max_us: us,
  jitter_p999_us: us, budget_us: z.number().positive(), misses: z.number().int().min(0), miss_ratio: z.number().min(0).max(1),
  longest_miss_streak: z.number().int().min(0), histogram: Histogram,
}).strict();

export const TimelinePoint = z.object({
  i: z.number().int().min(0), t_ms: z.number().min(0), samples: z.number().int().min(0),
  wake_p50_us: us, wake_p99_us: us, wake_max_us: us, wake_misses: z.number().int().min(0),
  rtt_p50_us: us, rtt_p99_us: us, rtt_max_us: us, rtt_misses: z.number().int().min(0),
}).strict();

export const Spike = z.object({
  rank: z.number().int().min(1), metric: Metric, latency_us: us, t_ms: z.number().min(0), index: z.number().int().min(0), over_budget_us: z.number().min(0),
}).strict();

export const GateRule = z.object({
  id: z.string().regex(/^(wake|rtt)\.(miss_ratio|p999|max|baseline_p999)$/), metric: Metric, description: z.string(), comparator: z.literal('<='),
  limit: z.number(), actual: z.number(), unit: z.enum(['us', 'ratio']), passed: z.boolean(),
}).strict();

export const GateResult = z.object({
  passed: z.boolean(), evaluated_at: iso, config: GateConfig, rules: z.array(GateRule),
  summary: z.string().regex(/^(PASS: all \d+ rules satisfied|FAIL: \d+ of \d+ rules failed \(.+\))$/),
}).strict();

export const TargetInfo = z.object({
  kind: TargetKind, host: z.string(), port: z.number().int(), os: z.string(), os_release: z.string(), arch: z.string(), hostname: z.string(),
  cpus: z.number().int(), cycles_per_sec: z.number(), clock_res_ns: z.number(), probe_version: z.string(), proto: z.number().int(),
}).strict();

export const Run = z.object({
  id: runId, label: z.string(), preset: z.string().nullable(), status: RunStatus,
  created_at: iso, started_at: iso.nullable(), finished_at: iso.nullable(),
  target: TargetInfo, config: RunConfig, gate_config: GateConfig,
  progress: z.object({ elapsed_s: z.number().min(0), duration_s: z.number(), pct: z.number().min(0).max(100) }).strict(),
  samples: z.object({ wake: z.number().int().min(0), rtt: z.number().int().min(0), dropped: z.number().int().min(0) }).strict(),
  metrics: z.object({ wake: MetricStats.optional(), rtt: MetricStats.optional() }).strict().nullable(),
  timeline: z.array(TimelinePoint), spikes: z.array(Spike).max(10), gate: GateResult.nullable(),
  error: z.object({ code: z.string(), message: z.string() }).strict().nullable(),
}).strict();

export const RunSummary = z.object({
  id: runId, label: z.string(), status: RunStatus, created_at: iso, finished_at: iso.nullable(), source: TargetKind, config: RunConfig,
  gate_passed: z.boolean().nullable(), gate_failed_rules: z.number().int().min(0).nullable(),
  headline: z.object({ wake_p50_us: us, wake_p999_us: us, wake_max_us: us, wake_misses: z.number().int(), rtt_p50_us: us, rtt_p999_us: us,
    rtt_max_us: us, rtt_misses: z.number().int(), samples: z.number().int() }).strict(),
}).strict();

export const ErrorBody = z.object({
  error: z.object({ code: z.enum(['VALIDATION_FAILED', 'RUN_NOT_FOUND', 'BASELINE_NOT_FOUND', 'RUN_ALREADY_ACTIVE', 'RUN_ACTIVE', 'RUN_NOT_ACTIVE',
    'RUN_NOT_FINISHED', 'TARGET_UNREACHABLE', 'INTERNAL']), message: z.string(), details: z.record(z.unknown()).nullable() }).strict(),
}).strict();

export const Health = z.object({
  status: z.literal('ok'), version: z.string(), mode: z.enum(['live', 'simulated']), time: iso, uptime_s: z.number().int().min(0),
  target_connected: z.boolean(), ai_provider: z.enum(['mock', 'openai-compatible']), store: z.object({ runs: z.number().int().min(0) }).strict(),
}).strict();

const nullableInfo = {
  os: z.string().nullable(), os_release: z.string().nullable(), arch: z.string().nullable(), hostname: z.string().nullable(), cpus: z.number().int().nullable(),
  cycles_per_sec: z.number().nullable(), clock_res_ns: z.number().nullable(), probe_version: z.string().nullable(), proto: z.number().int().nullable(),
};
export const Target = z.object({
  kind: TargetKind, host: z.string(), port: z.number().int(), ...nullableInfo, connected: z.boolean(), busy: z.boolean(), last_seen_at: iso.nullable(),
  note: z.string().optional(), error: z.object({ code: z.string(), message: z.string() }).strict().optional(),
}).strict().superRefine((t, ctx) => {
  if (!t.connected && t.os !== null) ctx.addIssue({ code: 'custom', message: 'disconnected target must have null info fields' });
  if (t.connected && t.os === null) ctx.addIssue({ code: 'custom', message: 'connected target must have info fields' });
});

const Partial = z.object({
  workload: Workload.optional(), policy: Policy.optional(), priority: z.number().int().min(1).max(63).optional(), runmask: z.number().int().positive().nullable().optional(),
  mlockall: z.boolean().optional(), period_us: z.number().int().optional(), payload_bytes: z.number().int().optional(), duration_s: z.number().int().optional(),
  stress: z.object({ threads: z.number().int().positive().nullable().optional(), priority: z.number().int().min(1).max(63).optional(), policy: Policy.optional() }).strict().optional(),
  measure: z.array(Metric).min(1).optional(),
}).strict();

export const Options = z.object({
  workloads: z.array(z.object({ id: Workload, label: z.string(), description: z.string() }).strict()).length(3),
  policies: z.array(Policy), priority: z.object({ min: z.literal(1), max: z.literal(63), default: z.literal(10) }).strict(),
  limits: z.object({ period_us: z.object({ min: z.number(), max: z.number() }).strict(), duration_s: z.object({ min: z.number(), max: z.number() }).strict(),
    payload_bytes: z.object({ min: z.number(), max: z.number() }).strict() }).strict(),
  defaults: z.object({ config: RunConfig, gate: GateConfig }).strict(),
  presets: z.array(z.object({ id: z.string(), label: z.string(), description: z.string(), config_patch: Partial }).strict()).min(3),
  hist_edges_us: z.array(z.number()),
  scenarios: z.array(z.object({ match: z.object({ workload: Workload, policy: Policy.optional() }).strict(), run_id: runId }).strict()),
}).strict();

export const RunList = z.object({ items: z.array(RunSummary), total: z.number().int().min(0), limit: z.number().int(), offset: z.number().int() }).strict();

const Delta = z.object({ a: z.number(), b: z.number(), delta: z.number(), delta_pct: z.number().nullable() }).strict();
const StatDeltas = z.object({ p50_us: Delta, p99_us: Delta, p999_us: Delta, max_us: Delta, mean_us: Delta, miss_ratio: Delta }).strict();
export const Comparison = z.object({
  a: RunSummary, b: RunSummary, config_diff: z.array(z.object({ field: z.string(), a: z.unknown(), b: z.unknown() }).strict()),
  metrics: z.object({ wake: StatDeltas, rtt: StatDeltas }).strict(),
  verdict: z.object({ winner: z.enum(['a', 'b', 'tie']), gate_a_passed: z.boolean(), gate_b_passed: z.boolean(), headline: z.string() }).strict(),
}).strict();

export const Explanation = z.object({
  id: z.string(), run_id: runId, compare_to_run_id: runId.nullable(), provider: z.enum(['mock', 'openai-compatible', 'fallback-rules']),
  model: z.string().nullable(), generated_at: iso, summary: z.string().min(1),
  findings: z.array(z.object({ severity: z.enum(['critical', 'warning', 'info']), title: z.string(), detail: z.string(), evidence: z.record(z.unknown()) }).strict()),
  suggestions: z.array(z.object({ title: z.string(), rationale: z.string(), config_patch: Partial, expected_effect: z.string() }).strict()),
  caveats: z.array(z.string()),
}).strict();

// ---- SSE payloads (API_CONTRACT section 4)
const envelope = { run_id: runId, seq: z.number().int().min(0) };
const cumMetric = z.object({ count: z.number().int(), max_us: us, misses: z.number().int() }).strict();
const histMetric = z.object({ count: z.number().int(), p50_us: us, p99_us: us, p999_us: us, max_us: us, misses: z.number().int(), histogram: Histogram }).strict();
const progress = z.object({ elapsed_s: z.number(), duration_s: z.number(), pct: z.number() }).strict();
export const SseEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('snapshot'), ...envelope, run: Run }).strict(),
  z.object({ type: z.literal('status'), ...envelope, state: RunStatus, message: z.string() }).strict(),
  z.object({ type: z.literal('window'), ...envelope, window: TimelinePoint, cumulative: z.object({ wake: cumMetric.optional(), rtt: cumMetric.optional() }).strict(), progress }).strict(),
  z.object({ type: z.literal('histogram'), ...envelope, t_ms: z.number(), wake: histMetric.optional(), rtt: histMetric.optional() }).strict(),
  z.object({ type: z.literal('spike'), ...envelope, metric: Metric, latency_us: us, t_ms: z.number(), index: z.number().int(), over_budget_us: z.number() }).strict(),
  z.object({ type: z.literal('gate'), ...envelope, gate: GateResult }).strict(),
  z.object({ type: z.literal('completed'), ...envelope, run: Run }).strict(),
  z.object({ type: z.literal('aborted'), ...envelope, run: Run }).strict(),
  z.object({ type: z.literal('failed'), ...envelope, run: Run }).strict(),
]);
