// Hand-copied from docs/API_CONTRACT.md v1.0 section 2-4 (no cross-folder imports, SPEC section 4).

export type Workload = "idle" | "cpu_stress" | "io_stress";
export type Policy = "SCHED_FIFO" | "SCHED_RR" | "SCHED_OTHER";
export type Metric = "wake" | "rtt";
export type RunStatus = "queued" | "starting" | "running" | "stopping" | "completed" | "failed" | "aborted";
export type TargetKind = "qnx-qemu" | "qnx-hw" | "simulated";

export interface RunConfig {
  workload: Workload;
  policy: Policy;
  priority: number;
  runmask: number | null;
  mlockall: boolean;
  period_us: number;
  payload_bytes: number;
  duration_s: number;
  stress: { threads: number | null; priority: number; policy: Policy };
  measure: Metric[];
}

export type RunConfigPatch = Partial<Omit<RunConfig, "stress">> & { stress?: Partial<RunConfig["stress"]> };

export interface GateConfig {
  wake_budget_us: number;
  rtt_budget_us: number;
  max_miss_ratio: number;
  hard_limit_multiplier: number;
  baseline_run_id: string | null;
  max_regression_pct: number;
}

export interface Histogram {
  edges_us: number[];
  counts: number[];
}

export interface MetricStats {
  count: number;
  min_us: number;
  mean_us: number;
  stddev_us: number;
  p50_us: number;
  p90_us: number;
  p99_us: number;
  p999_us: number;
  max_us: number;
  jitter_p999_us: number;
  budget_us: number;
  misses: number;
  miss_ratio: number;
  longest_miss_streak: number;
  histogram: Histogram;
}

export interface TimelinePoint {
  i: number;
  t_ms: number;
  samples: number;
  wake_p50_us: number;
  wake_p99_us: number;
  wake_max_us: number;
  wake_misses: number;
  rtt_p50_us: number;
  rtt_p99_us: number;
  rtt_max_us: number;
  rtt_misses: number;
}

export interface Spike {
  rank: number;
  metric: Metric;
  latency_us: number;
  t_ms: number;
  index: number;
  over_budget_us: number;
}

export interface GateRule {
  id: string;
  metric: Metric;
  description: string;
  comparator: "<=";
  limit: number;
  actual: number;
  unit: "us" | "ratio";
  passed: boolean;
}

export interface GateResult {
  passed: boolean;
  evaluated_at: string;
  config: GateConfig;
  rules: GateRule[];
  summary: string;
}

export interface TargetInfo {
  kind: TargetKind;
  host: string;
  port: number;
  os: string;
  os_release: string;
  arch: string;
  hostname: string;
  cpus: number;
  cycles_per_sec: number;
  clock_res_ns: number;
  probe_version: string;
  proto: number;
}

/** GET /api/target: TargetInfo + connection state. When connected=false, fields other than kind/host/port are null. */
export interface Target {
  kind: TargetKind;
  host: string;
  port: number;
  os: string | null;
  os_release: string | null;
  arch: string | null;
  hostname: string | null;
  cpus: number | null;
  cycles_per_sec: number | null;
  clock_res_ns: number | null;
  probe_version: string | null;
  proto: number | null;
  connected: boolean;
  busy: boolean;
  last_seen_at: string | null;
  note?: string;
  error?: { code: string; message: string };
}

export interface Run {
  id: string;
  label: string;
  preset: string | null;
  status: RunStatus;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  target: TargetInfo;
  config: RunConfig;
  gate_config: GateConfig;
  progress: { elapsed_s: number; duration_s: number; pct: number };
  samples: { wake: number; rtt: number; dropped: number };
  metrics: { wake?: MetricStats; rtt?: MetricStats } | null;
  timeline: TimelinePoint[];
  spikes: Spike[];
  gate: GateResult | null;
  error: { code: string; message: string } | null;
}

export interface RunHeadline {
  wake_p50_us: number;
  wake_p999_us: number;
  wake_max_us: number;
  wake_misses: number;
  rtt_p50_us: number;
  rtt_p999_us: number;
  rtt_max_us: number;
  rtt_misses: number;
  samples: number;
}

export interface RunSummary {
  id: string;
  label: string;
  status: RunStatus;
  created_at: string;
  finished_at: string | null;
  source: TargetKind;
  config: RunConfig;
  gate_passed: boolean | null;
  gate_failed_rules: number | null;
  headline: RunHeadline;
}

export interface Health {
  status: "ok";
  version: string;
  mode: "live" | "simulated";
  time: string;
  uptime_s: number;
  target_connected: boolean;
  ai_provider: string;
  store: { runs: number };
}

export interface Preset {
  id: string;
  label: string;
  description: string;
  config_patch: RunConfigPatch;
}

export interface Options {
  workloads: { id: Workload; label: string; description: string }[];
  policies: Policy[];
  priority: { min: number; max: number; default: number };
  limits: {
    period_us: { min: number; max: number };
    duration_s: { min: number; max: number };
    payload_bytes: { min: number; max: number };
  };
  defaults: { config: RunConfig; gate: GateConfig };
  presets: Preset[];
  hist_edges_us: number[];
  scenarios: { match: { workload: Workload; policy?: Policy }; run_id: string }[];
}

export interface RunList {
  items: RunSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface ListRunsQuery {
  limit?: number;
  offset?: number;
  status?: RunStatus;
  workload?: Workload;
}

export interface StartRunRequest {
  label?: string;
  preset?: string | null;
  config?: RunConfigPatch;
  gate?: Partial<GateConfig>;
}

export type StatKey = "p50_us" | "p99_us" | "p999_us" | "max_us" | "mean_us" | "miss_ratio";
export interface Delta {
  a: number;
  b: number;
  delta: number;
  delta_pct: number | null;
}

export interface Comparison {
  a: RunSummary;
  b: RunSummary;
  config_diff: { field: string; a: unknown; b: unknown }[];
  metrics: { wake: Record<StatKey, Delta>; rtt: Record<StatKey, Delta> };
  verdict: { winner: "a" | "b" | "tie"; gate_a_passed: boolean; gate_b_passed: boolean; headline: string };
}

export type Severity = "critical" | "warning" | "info";
export interface Explanation {
  id: string;
  run_id: string;
  compare_to_run_id: string | null;
  provider: "mock" | "openai-compatible" | "fallback-rules";
  model: string | null;
  generated_at: string;
  summary: string;
  findings: { severity: Severity; title: string; detail: string; evidence: Record<string, unknown> }[];
  suggestions: { title: string; rationale: string; config_patch: RunConfigPatch; expected_effect: string }[];
  caveats: string[];
}

export interface ApiErrorBody {
  error: { code: string; message: string; details: Record<string, unknown> | null };
}

// ---- SSE (API_CONTRACT section 4) ----
interface EventBase {
  run_id: string;
  seq: number;
  [extra: string]: unknown;
}
export interface CumulativeMetric {
  count: number;
  max_us: number;
  misses: number;
}
export interface LiveMetricHistogram {
  count: number;
  p50_us: number;
  p99_us: number;
  p999_us: number;
  max_us: number;
  misses: number;
  histogram: Histogram;
}
export type StreamEvent =
  | (EventBase & { type: "snapshot"; run: Run })
  | (EventBase & { type: "status"; state: RunStatus; message: string })
  | (EventBase & {
      type: "window";
      window: TimelinePoint;
      cumulative: { wake?: CumulativeMetric; rtt?: CumulativeMetric };
      progress: Run["progress"];
    })
  | (EventBase & { type: "histogram"; t_ms: number; wake?: LiveMetricHistogram; rtt?: LiveMetricHistogram })
  | (EventBase & { type: "spike"; metric: Metric; latency_us: number; t_ms: number; index: number; over_budget_us: number })
  | (EventBase & { type: "gate"; gate: GateResult })
  | (EventBase & { type: "completed" | "aborted" | "failed"; run: Run });

export const TERMINAL_EVENTS = ["completed", "aborted", "failed"] as const;
export const STREAM_EVENT_NAMES = ["snapshot", "status", "window", "histogram", "spike", "gate", "completed", "aborted", "failed"] as const;
export const ACTIVE_STATUSES: RunStatus[] = ["queued", "starting", "running", "stopping"];
