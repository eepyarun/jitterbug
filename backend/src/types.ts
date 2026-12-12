// Types copied from docs/API_CONTRACT.md section 2 (source of truth). Keep in sync by hand.
export type Workload = 'idle' | 'cpu_stress' | 'io_stress';
export type Policy = 'SCHED_FIFO' | 'SCHED_RR' | 'SCHED_OTHER';
export type Metric = 'wake' | 'rtt';
export type RunStatus = 'queued' | 'starting' | 'running' | 'stopping' | 'completed' | 'failed' | 'aborted';
export type TargetKind = 'qnx-qemu' | 'qnx-hw' | 'simulated';

export const WORKLOADS: Workload[] = ['idle', 'cpu_stress', 'io_stress'];
export const POLICIES: Policy[] = ['SCHED_FIFO', 'SCHED_RR', 'SCHED_OTHER'];
export const METRICS: Metric[] = ['wake', 'rtt'];
export const RUN_STATUSES: RunStatus[] = ['queued', 'starting', 'running', 'stopping', 'completed', 'failed', 'aborted'];
export const TERMINAL_STATUSES: RunStatus[] = ['completed', 'failed', 'aborted'];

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

export interface GateConfig {
  wake_budget_us: number;
  rtt_budget_us: number;
  max_miss_ratio: number;
  hard_limit_multiplier: number;
  baseline_run_id: string | null;
  max_regression_pct: number;
}

export interface Histogram { edges_us: number[]; counts: number[] }

export interface MetricStats {
  count: number;
  min_us: number; mean_us: number; stddev_us: number;
  p50_us: number; p90_us: number; p99_us: number; p999_us: number; max_us: number;
  jitter_p999_us: number;
  budget_us: number;
  misses: number;
  miss_ratio: number;
  longest_miss_streak: number;
  histogram: Histogram;
}

export interface TimelinePoint {
  i: number; t_ms: number; samples: number;
  wake_p50_us: number; wake_p99_us: number; wake_max_us: number; wake_misses: number;
  rtt_p50_us: number; rtt_p99_us: number; rtt_max_us: number; rtt_misses: number;
}

export interface Spike {
  rank: number; metric: Metric; latency_us: number; t_ms: number; index: number; over_budget_us: number;
}

export interface GateRule {
  id: string; metric: Metric; description: string; comparator: '<=';
  limit: number; actual: number; unit: 'us' | 'ratio'; passed: boolean;
}

export interface GateResult {
  passed: boolean; evaluated_at: string; config: GateConfig; rules: GateRule[]; summary: string;
}

export interface TargetInfo {
  kind: TargetKind; host: string; port: number;
  os: string; os_release: string; arch: string; hostname: string; cpus: number;
  cycles_per_sec: number; clock_res_ns: number; probe_version: string; proto: number;
}

export interface Run {
  id: string; label: string; preset: string | null;
  status: RunStatus;
  created_at: string; started_at: string | null; finished_at: string | null;
  target: TargetInfo; config: RunConfig; gate_config: GateConfig;
  progress: { elapsed_s: number; duration_s: number; pct: number };
  samples: { wake: number; rtt: number; dropped: number };
  metrics: { wake?: MetricStats; rtt?: MetricStats } | null;
  timeline: TimelinePoint[];
  spikes: Spike[];
  gate: GateResult | null;
  error: { code: string; message: string } | null;
}

export interface RunSummary {
  id: string; label: string; status: RunStatus; created_at: string; finished_at: string | null;
  source: TargetKind; config: RunConfig;
  gate_passed: boolean | null; gate_failed_rules: number | null;
  headline: {
    wake_p50_us: number; wake_p999_us: number; wake_max_us: number; wake_misses: number;
    rtt_p50_us: number; rtt_p999_us: number; rtt_max_us: number; rtt_misses: number; samples: number;
  };
}

export type StatKey = 'p50_us' | 'p99_us' | 'p999_us' | 'max_us' | 'mean_us' | 'miss_ratio';
export interface Delta { a: number; b: number; delta: number; delta_pct: number | null }
export interface Comparison {
  a: RunSummary; b: RunSummary;
  config_diff: { field: string; a: unknown; b: unknown }[];
  metrics: { wake: Record<StatKey, Delta>; rtt: Record<StatKey, Delta> };
  verdict: { winner: 'a' | 'b' | 'tie'; gate_a_passed: boolean; gate_b_passed: boolean; headline: string };
}

export type DeepPartialConfig = Partial<Omit<RunConfig, 'stress'>> & { stress?: Partial<RunConfig['stress']> };

export interface Finding { severity: 'critical' | 'warning' | 'info'; title: string; detail: string; evidence: Record<string, unknown> }
export interface Suggestion { title: string; rationale: string; config_patch: DeepPartialConfig; expected_effect: string }
export interface Explanation {
  id: string; run_id: string; compare_to_run_id: string | null;
  provider: 'mock' | 'openai-compatible' | 'fallback-rules'; model: string | null; generated_at: string;
  summary: string; findings: Finding[]; suggestions: Suggestion[]; caveats: string[];
}

/** Stored raw samples file: DATA_DIR/runs/<id>.samples.json */
export interface SamplesFile { period_ns: number; wake: number[]; rtt: number[] }
