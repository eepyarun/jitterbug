import type { GateConfig, Policy, RunConfig, Workload, DeepPartialConfig } from '../types.js';

export const HIST_EDGES_US = [0, 5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 2000, 5000, 10000];

export const WORKLOAD_OPTIONS: { id: Workload; label: string; description: string }[] = [
  { id: 'idle', label: 'Idle', description: "No background load; measures the platform's floor." },
  { id: 'cpu_stress', label: 'CPU stress', description: 'One busy-loop thread per CPU at the stress priority (default SCHED_RR 10).' },
  { id: 'io_stress', label: 'I/O stress', description: 'Threads doing write/read/fsync on the target filesystem plus CPU burn at the stress priority.' },
];

export const POLICY_OPTIONS: Policy[] = ['SCHED_FIFO', 'SCHED_RR', 'SCHED_OTHER'];

export const LIMITS = {
  priority: { min: 1, max: 63 },
  period_us: { min: 100, max: 100000 },
  duration_s: { min: 5, max: 120 },
  payload_bytes: { min: 8, max: 4096 },
};

export const DEFAULT_CONFIG: RunConfig = {
  workload: 'cpu_stress', policy: 'SCHED_RR', priority: 10, runmask: null, mlockall: false,
  period_us: 1000, payload_bytes: 64, duration_s: 15,
  stress: { threads: null, priority: 10, policy: 'SCHED_RR' },
  measure: ['wake', 'rtt'],
};

export const DEFAULT_GATE: GateConfig = {
  wake_budget_us: 200, rtt_budget_us: 150, max_miss_ratio: 0.001, hard_limit_multiplier: 5,
  baseline_run_id: null, max_regression_pct: 20,
};

export interface Preset { id: string; label: string; description: string; config_patch: DeepPartialConfig }
export const PRESETS: Preset[] = [
  { id: 'default-rr10', label: 'Default (SCHED_RR, prio 10)', description: 'What a process gets if you never touch scheduling.',
    config_patch: { policy: 'SCHED_RR', priority: 10, runmask: null, mlockall: false } },
  { id: 'tuned-fifo60', label: 'Tuned (SCHED_FIFO, prio 60)', description: 'Fixed high priority, no time-slicing, memory locked.',
    config_patch: { policy: 'SCHED_FIFO', priority: 60, runmask: null, mlockall: true } },
  { id: 'tuned-fifo60-pinned', label: 'Tuned + pinned to CPU 0', description: 'As tuned, plus runmask=1 so the probe stays on CPU 0 (stretch).',
    config_patch: { policy: 'SCHED_FIFO', priority: 60, runmask: 1, mlockall: true } },
];

export function workloadLabel(w: Workload): string { return WORKLOAD_OPTIONS.find((x) => x.id === w)?.label ?? w; }

/** GET /api/options body. scenarios is [] in live/simulated mode (it is only for frontend USE_MOCK). */
export function optionsBody() {
  return {
    workloads: WORKLOAD_OPTIONS,
    policies: POLICY_OPTIONS,
    priority: { min: 1, max: 63, default: 10 },
    limits: { period_us: LIMITS.period_us, duration_s: LIMITS.duration_s, payload_bytes: LIMITS.payload_bytes },
    defaults: { config: DEFAULT_CONFIG, gate: DEFAULT_GATE },
    presets: PRESETS,
    hist_edges_us: HIST_EDGES_US,
    scenarios: [] as unknown[],
  };
}
