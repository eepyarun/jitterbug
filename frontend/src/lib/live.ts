// Pure reducer that folds SSE events (API_CONTRACT section 4) into a Run. Used by the dashboard store
// and by the mock replay (so mock snapshots/aborts are built from exactly what the UI saw).
import type { CumulativeMetric, LiveMetricHistogram, Metric, MetricStats, Run, Spike, StreamEvent } from "./types";

export interface LiveState {
  run: Run;
  cumulative: { wake?: CumulativeMetric; rtt?: CumulativeMetric };
  statusMessage: string | null;
  lastSeq: number;
  /** last histogram-event time (ms of run time), drives "updated" hints */
  histogramAt: number | null;
}

export function initLive(run: Run): LiveState {
  return { run, cumulative: cumulativeFromRun(run), statusMessage: null, lastSeq: 0, histogramAt: null };
}

export function cumulativeFromRun(run: Run): LiveState["cumulative"] {
  const out: LiveState["cumulative"] = {};
  for (const m of ["wake", "rtt"] as Metric[]) {
    const s = run.metrics?.[m];
    if (s) out[m] = { count: s.count, max_us: s.max_us, misses: s.misses };
  }
  return out;
}

/** Live histogram events carry a subset of MetricStats; unknown fields are NaN (rendered as "—"). */
export function mergeLiveMetric(prev: MetricStats | undefined, live: LiveMetricHistogram, budget: number): MetricStats {
  return {
    min_us: prev?.min_us ?? NaN,
    mean_us: prev?.mean_us ?? NaN,
    stddev_us: prev?.stddev_us ?? NaN,
    p90_us: prev?.p90_us ?? NaN,
    longest_miss_streak: prev?.longest_miss_streak ?? NaN,
    ...prev,
    count: live.count,
    p50_us: live.p50_us,
    p99_us: live.p99_us,
    p999_us: live.p999_us,
    max_us: live.max_us,
    misses: live.misses,
    miss_ratio: live.count ? Math.round((live.misses / live.count) * 1e6) / 1e6 : 0,
    jitter_p999_us: Math.round((live.p999_us - live.p50_us) * 10) / 10,
    budget_us: budget,
    histogram: live.histogram,
  };
}

export function insertSpike(spikes: Spike[], s: Omit<Spike, "rank">, limit = 10): Spike[] {
  const all = [...spikes.filter((x) => !(x.metric === s.metric && x.index === s.index)), { ...s, rank: 0 }];
  all.sort((a, b) => b.latency_us - a.latency_us);
  return all.slice(0, limit).map((x, i) => ({ ...x, rank: i + 1 }));
}

export function applyEvent(state: LiveState, e: StreamEvent): LiveState {
  if (e.run_id && e.run_id !== state.run.id) return state;
  const seq = typeof e.seq === "number" ? Math.max(state.lastSeq, e.seq) : state.lastSeq;
  switch (e.type) {
    case "snapshot":
      return { ...initLive(e.run), statusMessage: state.statusMessage, lastSeq: seq };
    case "status":
      return { ...state, run: { ...state.run, status: e.state }, statusMessage: e.message, lastSeq: seq };
    case "window": {
      const timeline = state.run.timeline.filter((p) => p.i !== e.window.i);
      timeline.push(e.window);
      timeline.sort((a, b) => a.i - b.i);
      const samples = {
        ...state.run.samples,
        wake: e.cumulative.wake?.count ?? state.run.samples.wake,
        rtt: e.cumulative.rtt?.count ?? state.run.samples.rtt,
      };
      const status = state.run.status === "starting" || state.run.status === "queued" ? "running" : state.run.status;
      return {
        ...state,
        run: { ...state.run, status, timeline, progress: e.progress ?? state.run.progress, samples },
        cumulative: { ...state.cumulative, ...e.cumulative },
        lastSeq: seq,
      };
    }
    case "histogram": {
      const metrics: NonNullable<Run["metrics"]> = { ...(state.run.metrics ?? {}) };
      if (e.wake) metrics.wake = mergeLiveMetric(metrics.wake, e.wake, state.run.gate_config.wake_budget_us);
      if (e.rtt) metrics.rtt = mergeLiveMetric(metrics.rtt, e.rtt, state.run.gate_config.rtt_budget_us);
      return { ...state, run: { ...state.run, metrics }, histogramAt: e.t_ms, lastSeq: seq };
    }
    case "spike": {
      const spikes = insertSpike(state.run.spikes, {
        metric: e.metric, latency_us: e.latency_us, t_ms: e.t_ms, index: e.index, over_budget_us: e.over_budget_us,
      });
      return { ...state, run: { ...state.run, spikes }, lastSeq: seq };
    }
    case "gate":
      return { ...state, run: { ...state.run, gate: e.gate }, lastSeq: seq };
    case "completed":
    case "aborted":
    case "failed":
      return { ...state, run: e.run, cumulative: cumulativeFromRun(e.run), lastSeq: seq };
    default:
      return { ...state, lastSeq: seq }; // unknown events are tolerated
  }
}
