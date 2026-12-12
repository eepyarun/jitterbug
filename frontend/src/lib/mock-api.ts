// USE_MOCK=true client (SPEC section 9 "Mock behaviour"). Reads /mock/mock-data.json (copied from
// docs/MOCK_DATA.json by scripts/sync-mock.mjs) and never calls the backend. Same interface as http-api.
// All numbers here are SYNTHETIC (MOCK_DATA _meta.synthetic) and the UI labels them as such.
import { ApiError, type ApiClient, type SubscribeHandlers, type Subscription } from "./api-types";
import { deepMerge, defaultLabel } from "./config";
import { evaluateGate } from "./gate";
import { applyEvent, initLive, type LiveState } from "./live";
import type {
  ApiErrorBody, Comparison, Delta, Explanation, GateConfig, GateResult, Health, ListRunsQuery, Metric, Options,
  Run, RunConfig, RunList, RunSummary, StartRunRequest, StatKey, StreamEvent, Target, TimelinePoint,
} from "./types";
import { ACTIVE_STATUSES } from "./types";

export interface ReplayEvent {
  delay_ms: number;
  event: string;
  id: number;
  data: Record<string, unknown>;
}
export interface MockData {
  _meta: Record<string, unknown>;
  responses: Record<string, Record<string, unknown>>;
  runs: Record<string, Run>;
  comparisons: Record<string, Comparison>;
  explanations: Record<string, Explanation>;
  stream_replays: Record<string, { note?: string; events: ReplayEvent[] }>;
}

export interface MockOptions {
  load?: () => Promise<MockData>;
  /** artificial latency for request/response calls (ms); 0 in tests */
  latencyMs?: number;
  /** AI "thinking" delay for explain (ms) */
  explainDelayMs?: number;
  /** replay speed multiplier (1 = recorded delay_ms) */
  speed?: number;
  /** fill the gaps between recorded window events from the stored run's timeline so the chart grows smoothly */
  densifyWindows?: boolean;
  now?: () => Date;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (h: unknown) => void;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

function errFrom(body: unknown, status: number, patch?: { message?: string; details?: Record<string, unknown> }): ApiError {
  const e = (body as ApiErrorBody)?.error ?? { code: "INTERNAL", message: "mock error", details: null };
  return new ApiError(status, e.code, patch?.message ?? e.message, patch?.details ?? e.details ?? null);
}

export function toSummary(run: Run): RunSummary {
  const w = run.metrics?.wake;
  const r = run.metrics?.rtt;
  const n = (x: number | undefined) => (x === undefined || Number.isNaN(x) ? 0 : x);
  return {
    id: run.id, label: run.label, status: run.status, created_at: run.created_at, finished_at: run.finished_at,
    source: run.target.kind, config: run.config,
    gate_passed: run.gate ? run.gate.passed : null,
    gate_failed_rules: run.gate ? run.gate.rules.filter((x) => !x.passed).length : null,
    headline: {
      wake_p50_us: n(w?.p50_us), wake_p999_us: n(w?.p999_us), wake_max_us: n(w?.max_us), wake_misses: n(w?.misses),
      rtt_p50_us: n(r?.p50_us), rtt_p999_us: n(r?.p999_us), rtt_max_us: n(r?.max_us), rtt_misses: n(r?.misses),
      samples: n(w?.count) + n(r?.count),
    },
  };
}

const STAT_KEYS: StatKey[] = ["p50_us", "p99_us", "p999_us", "max_us", "mean_us", "miss_ratio"];

/** Used when a pre-computed comparison does not exist or a session run changed (e.g. aborted). Mirrors API_CONTRACT. */
export function computeComparison(a: Run, b: Run): Comparison {
  const keys: (keyof RunConfig)[] = ["workload", "policy", "priority", "runmask", "mlockall", "period_us", "payload_bytes", "duration_s", "stress", "measure"];
  const config_diff = keys
    .filter((k) => JSON.stringify(a.config[k]) !== JSON.stringify(b.config[k]))
    .map((k) => ({ field: k, a: a.config[k], b: b.config[k] }));
  const metrics = { wake: {}, rtt: {} } as Comparison["metrics"];
  for (const m of ["wake", "rtt"] as Metric[]) {
    for (const k of STAT_KEYS) {
      const va = (a.metrics?.[m]?.[k] as number) ?? 0;
      const vb = (b.metrics?.[m]?.[k] as number) ?? 0;
      const digits = k === "miss_ratio" ? 1e6 : 10;
      const d: Delta = {
        a: va, b: vb, delta: Math.round((vb - va) * digits) / digits,
        delta_pct: va === 0 ? null : Math.round(((vb - va) / va) * 1000) / 10,
      };
      metrics[m][k] = d;
    }
  }
  const wa = metrics.wake.p999_us, ra = metrics.rtt.p999_us;
  const close = (d: Delta) => d.a === 0 ? d.b === 0 : Math.abs(d.b - d.a) / d.a < 0.05;
  const winner = close(wa) && close(ra) ? "tie" : wa.b < wa.a ? "b" : "a";
  const pct = (d: Delta) => (d.delta_pct === null ? "n/a" : `${d.delta_pct > 0 ? "+" : ""}${d.delta_pct.toFixed(1)}%`);
  const g = (r: Run) => (r.gate ? (r.gate.passed ? "PASS" : "FAIL") : "n/a");
  return {
    a: toSummary(a), b: toSummary(b), config_diff, metrics,
    verdict: {
      winner, gate_a_passed: !!a.gate?.passed, gate_b_passed: !!b.gate?.passed,
      headline: `B vs A: wake p99.9 ${pct(wa)} (${wa.a.toFixed(1)} us → ${wa.b.toFixed(1)} us), message round-trip p99.9 ${pct(ra)} (${ra.a.toFixed(1)} us → ${ra.b.toFixed(1)} us); gate ${g(a)} → ${g(b)}`,
    },
  };
}

interface ActiveReplay {
  id: string;
  label: string;
  createdAt: string;
  state: LiveState;
  queue: ReplayEvent[];
  pos: number;
  timer: unknown;
  started: boolean;
  stopping: boolean;
  subs: Set<SubscribeHandlers>;
  seq: number;
}

export function createMockApi(opts: MockOptions = {}): ApiClient & { _reset(): void } {
  const load = opts.load ?? (async () => {
    const res = await fetch("/mock/mock-data.json", { cache: "force-cache" });
    if (!res.ok) throw new ApiError(res.status, "MOCK_DATA_MISSING", "Mock data not found at /mock/mock-data.json. Run `npm run dev` (predev copies docs/MOCK_DATA.json).");
    return (await res.json()) as MockData;
  });
  const latency = opts.latencyMs ?? 180;
  const explainDelay = opts.explainDelayMs ?? 1100;
  const speed = opts.speed ?? 1;
  const densify = opts.densifyWindows ?? true;
  const now = opts.now ?? (() => new Date());
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));

  let dataP: Promise<MockData> | null = null;
  const data = () => (dataP ??= load().catch((e) => { dataP = null; throw e; }));
  const wait = (ms: number) => new Promise<void>((r) => (ms > 0 ? setTimer(r, ms) : r()));
  const respond = async <T>(fn: (d: MockData) => T | Promise<T>): Promise<T> => {
    const d = await data();
    await wait(latency);
    return fn(d);
  };

  const session = new Map<string, Run>(); // runs started (and finished) in this browser session
  const sessionOrder: string[] = [];
  const deleted = new Set<string>();
  const modified = new Set<string>(); // session runs whose numbers differ from the stored run (aborted)
  let active: ActiveReplay | null = null;

  const findRun = (d: MockData, id: string): Run | null => {
    if (deleted.has(id)) return null;
    if (active && active.id === id) return clone(active.state.run);
    return clone(session.get(id) ?? d.runs[id] ?? null);
  };
  const notFound = (d: MockData, endpoint: string, id: string) =>
    errFrom(d.responses[endpoint]["404"], 404, { message: `Run '${id}' not found`, details: { id } });

  // ---------- replay ----------
  function buildQueue(d: MockData, runId: string): ReplayEvent[] {
    const rec = d.stream_replays[runId]?.events ?? [];
    if (!densify) return clone(rec);
    const final = d.runs[runId];
    const tl: TimelinePoint[] = final?.timeline ?? [];
    const out: ReplayEvent[] = [];
    let lastI = -1;
    const cum = (upto: number) => {
      const c: Record<string, { count: number; max_us: number; misses: number }> = {};
      for (const m of final.config.measure) {
        let count = 0, max = 0, misses = 0;
        for (const p of tl.slice(0, upto + 1)) {
          count += p.samples;
          max = Math.max(max, m === "wake" ? p.wake_max_us : p.rtt_max_us);
          misses += m === "wake" ? p.wake_misses : p.rtt_misses;
        }
        c[m] = { count, max_us: Math.round(max * 10) / 10, misses };
      }
      return c;
    };
    for (const ev of clone(rec)) {
      if (ev.event === "window") {
        const w = ev.data.window as TimelinePoint;
        const gap = tl.filter((p) => p.i > lastI && p.i < w.i);
        if (gap.length) {
          const slice = 0; // re-paced below
          for (const p of gap) {
            const elapsed = Math.round(((p.t_ms + 250) / 1000) * 10) / 10;
            out.push({
              delay_ms: slice, event: "window", id: 0,
              data: {
                type: "window", run_id: runId, seq: 0, window: p, cumulative: cum(p.i),
                progress: { elapsed_s: elapsed, duration_s: final.config.duration_s, pct: Math.round((elapsed / final.config.duration_s) * 1000) / 10 },
                synthetic_fill: true,
              },
            });
          }
        }
        lastI = w.i;
      }
      out.push(ev);
    }
    // Pace every window evenly over the recorded window time so progress and the timeline grow smoothly.
    const windows = out.filter((e) => e.event === "window");
    const total = rec.filter((e) => e.event === "window").reduce((n, e) => n + e.delay_ms, 0);
    const per = windows.length ? Math.round(total / windows.length) : 0;
    for (const w of windows) w.delay_ms = per;
    return out;
  }

  function patchRun(run: Run, a: ActiveReplay): Run {
    return { ...run, label: a.label, created_at: a.createdAt };
  }

  function emit(a: ActiveReplay, raw: ReplayEvent) {
    a.seq += 1;
    const e = { ...clone(raw.data), type: raw.event, run_id: a.id, seq: a.seq } as unknown as StreamEvent;
    if ("run" in e && e.run) {
      (e as { run: Run }).run = patchRun(e.run as Run, a);
      if (e.type === "snapshot") (e as { run: Run }).run.status = "starting"; // replay always starts from the beginning
    }
    a.state = applyEvent(a.state, e);
    for (const s of [...a.subs]) s.onEvent(e);
    if (e.type === "completed" || e.type === "aborted" || e.type === "failed") finish(a, (e as { run: Run }).run);
  }

  function finish(a: ActiveReplay, run: Run) {
    session.set(a.id, clone(run));
    if (!sessionOrder.includes(a.id)) sessionOrder.push(a.id);
    if (active === a) active = null;
    a.subs.clear();
  }

  function step(a: ActiveReplay) {
    if (a.pos >= a.queue.length || active !== a) return;
    const ev = a.queue[a.pos];
    a.timer = setTimer(() => {
      if (active !== a || a.stopping) return;
      a.pos += 1;
      emit(a, ev);
      step(a);
    }, Math.max(0, ev.delay_ms / speed));
  }

  function snapshotFor(a: ActiveReplay): StreamEvent {
    return { type: "snapshot", run_id: a.id, seq: a.seq, run: clone(a.state.run) };
  }

  // ---------- validation (subset of backend zod rules, enough for demo + error states) ----------
  function validate(d: MockData, options: Options, cfg: RunConfig, gate: GateConfig) {
    const fail = (field: string, value: unknown, message: string) =>
      errFrom(d.responses["POST /api/runs"]["422"], 422, { message, details: { field, value } });
    if (!options.workloads.some((w) => w.id === cfg.workload)) throw fail("config.workload", cfg.workload, "config.workload must be one of idle, cpu_stress, io_stress");
    if (!options.policies.includes(cfg.policy)) throw fail("config.policy", cfg.policy, "config.policy must be one of SCHED_FIFO, SCHED_RR, SCHED_OTHER");
    const intIn = (v: number, lo: number, hi: number) => Number.isInteger(v) && v >= lo && v <= hi;
    if (!intIn(cfg.priority, options.priority.min, options.priority.max)) throw fail("config.priority", cfg.priority, `config.priority must be an integer between ${options.priority.min} and ${options.priority.max}`);
    const L = options.limits;
    if (!intIn(cfg.period_us, L.period_us.min, L.period_us.max)) throw fail("config.period_us", cfg.period_us, `config.period_us must be an integer between ${L.period_us.min} and ${L.period_us.max}`);
    if (!intIn(cfg.duration_s, L.duration_s.min, L.duration_s.max)) throw fail("config.duration_s", cfg.duration_s, `config.duration_s must be an integer between ${L.duration_s.min} and ${L.duration_s.max}`);
    if (!intIn(cfg.payload_bytes, L.payload_bytes.min, L.payload_bytes.max)) throw fail("config.payload_bytes", cfg.payload_bytes, `config.payload_bytes must be an integer between ${L.payload_bytes.min} and ${L.payload_bytes.max}`);
    if (cfg.runmask !== null && !(Number.isInteger(cfg.runmask) && cfg.runmask > 0)) throw fail("config.runmask", cfg.runmask, "config.runmask must be a positive integer bitmask or null");
    if (!cfg.measure?.length) throw fail("config.measure", cfg.measure, "config.measure must be a non-empty list of wake, rtt");
    if (!(gate.wake_budget_us > 0)) throw fail("gate.wake_budget_us", gate.wake_budget_us, "gate.wake_budget_us must be a number > 0");
    if (!(gate.rtt_budget_us > 0)) throw fail("gate.rtt_budget_us", gate.rtt_budget_us, "gate.rtt_budget_us must be a number > 0");
  }

  const api: ApiClient & { _reset(): void } = {
    kind: "mock",

    getHealth: () => respond((d) => {
      const h = clone(d.responses["GET /api/health"]["200"]) as Health;
      h.time = iso(now());
      return h;
    }),

    getOptions: () => respond((d) => clone(d.responses["GET /api/options"]["200"]) as Options),

    getTarget: () => respond((d) => {
      const t = clone(d.responses["GET /api/target"]["200_simulated"]) as Target;
      t.busy = !!active;
      t.last_seen_at = iso(now());
      return t;
    }),

    listRuns: (q: ListRunsQuery = {}) => respond((d) => {
      const limit = q.limit ?? 50, offset = q.offset ?? 0;
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw errFrom(d.responses["GET /api/runs"]["422"], 422);
      if (!Number.isInteger(offset) || offset < 0) throw errFrom(d.responses["GET /api/runs"]["422"], 422, { message: "Invalid query parameter 'offset': must be an integer >= 0", details: { field: "offset" } });
      const base = (d.responses["GET /api/runs"]["200"] as RunList).items;
      const items = new Map<string, RunSummary>();
      const sessionIds = [...sessionOrder].reverse();
      if (active) items.set(active.id, toSummary(active.state.run));
      for (const id of sessionIds) if (!items.has(id)) items.set(id, toSummary(session.get(id)!));
      for (const s of base) if (!items.has(s.id)) items.set(s.id, clone(s));
      // Runs started in this session come first (newest first); the recorded runs follow by created_at desc.
      const sessionCount = (active ? 1 : 0) + sessionIds.filter((id) => id !== active?.id).length;
      const all = [...items.values()];
      const recorded = all.slice(sessionCount).sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
      let list = [...all.slice(0, sessionCount), ...recorded].filter((s) => !deleted.has(s.id));
      if (q.status) list = list.filter((s) => s.status === q.status);
      if (q.workload) list = list.filter((s) => s.config.workload === q.workload);
      return { items: list.slice(offset, offset + limit), total: list.length, limit, offset };
    }),

    getRun: (id) => respond((d) => {
      const r = findRun(d, id);
      if (!r) throw notFound(d, "GET /api/runs/:id", id);
      return r;
    }),

    startRun: (body: StartRunRequest) => respond((d) => {
      const options = d.responses["GET /api/options"]["200"] as Options;
      if (active) {
        throw errFrom(d.responses["POST /api/runs"]["409"], 409, { details: { active_run_id: active.id } });
      }
      const preset = body.preset ? options.presets.find((p) => p.id === body.preset) : null;
      if (body.preset && !preset) {
        throw errFrom(d.responses["POST /api/runs"]["422"], 422, { message: `preset '${body.preset}' is not one of ${options.presets.map((p) => p.id).join(", ")}`, details: { field: "preset", value: body.preset } });
      }
      const cfg = deepMerge(options.defaults.config, preset?.config_patch, body.config);
      const gate = deepMerge(options.defaults.gate, body.gate);
      validate(d, options, cfg, gate);
      if (gate.baseline_run_id && !findRun(d, gate.baseline_run_id)) {
        throw errFrom(d.responses["POST /api/runs"]["404"], 404, { message: `gate.baseline_run_id '${gate.baseline_run_id}' does not exist`, details: { baseline_run_id: gate.baseline_run_id } });
      }
      const scenario = options.scenarios.find((s) => s.match.workload === cfg.workload && (!s.match.policy || s.match.policy === cfg.policy));
      const runId = scenario?.run_id ?? "run_c5d20e87";
      const stored = d.runs[runId];
      const label = body.label?.trim() || defaultLabel(options, preset?.id ?? null, cfg.workload);
      const createdAt = iso(now());
      deleted.delete(runId);
      modified.delete(runId);
      const run: Run = {
        ...clone(stored), label, created_at: createdAt, status: "starting", started_at: null, finished_at: null,
        progress: { elapsed_s: 0, duration_s: stored.config.duration_s, pct: 0 },
        samples: { wake: 0, rtt: 0, dropped: 0 }, metrics: null, timeline: [], spikes: [], gate: null, error: null,
      };
      active = {
        id: runId, label, createdAt, state: initLive(run), queue: buildQueue(d, runId), pos: 0, timer: null,
        started: false, stopping: false, subs: new Set(), seq: 0,
      };
      return clone(run);
    }),

    stopRun: (id) => respond((d) => {
      const r = findRun(d, id);
      if (!r) throw notFound(d, "POST /api/runs/:id/stop", id);
      const a = active;
      if (!a || a.id !== id || a.stopping) {
        throw errFrom(d.responses["POST /api/runs/:id/stop"]["409"], 409, { message: `Run '${id}' already finished (status ${r.status})`, details: { id, status: r.status } });
      }
      a.stopping = true;
      if (a.timer) clearTimer(a.timer);
      const stoppingEv: ReplayEvent = { delay_ms: 0, event: "status", id: 0, data: { state: "stopping", message: "Stop requested; sending STOP to probe" } };
      emit(a, stoppingEv);
      const snapshot = clone(a.state.run);
      setTimer(() => {
        if (active !== a) return;
        const partial = clone(a.state.run);
        // align the partial stats with the window counters seen so far (histogram events lag by up to 1 s)
        for (const m of ["wake", "rtt"] as Metric[]) {
          const cm = a.state.cumulative[m];
          const st = partial.metrics?.[m];
          if (cm && st) {
            st.count = cm.count;
            st.misses = cm.misses;
            st.max_us = Math.max(st.max_us, cm.max_us);
            st.miss_ratio = cm.count ? Math.round((cm.misses / cm.count) * 1e6) / 1e6 : 0;
          }
        }
        const stored = d.runs[a.id];
        const baseline = partial.gate_config.baseline_run_id ? findRun(d, partial.gate_config.baseline_run_id)?.metrics : undefined;
        const gate = partial.metrics ? evaluateGate(partial.metrics, partial.gate_config, { baseline, evaluatedAt: iso(now()) }) : null;
        if (gate) emit(a, { delay_ms: 0, event: "gate", id: 0, data: { gate } });
        const final: Run = { ...partial, status: "aborted", finished_at: iso(now()), gate, target: stored.target };
        modified.add(a.id);
        emit(a, { delay_ms: 0, event: "status", id: 0, data: { state: "aborted", message: "Run stopped by user; partial data kept" } });
        emit(a, { delay_ms: 0, event: "aborted", id: 0, data: { run: final } });
      }, 600 / speed);
      return snapshot;
    }),

    deleteRun: (id) => respond((d) => {
      const r = findRun(d, id);
      if (!r) throw notFound(d, "DELETE /api/runs/:id", id);
      if (ACTIVE_STATUSES.includes(r.status)) throw errFrom(d.responses["DELETE /api/runs/:id"]["409"], 409, { message: `Run '${id}' is still active; stop it before deleting`, details: { id } });
      deleted.add(id);
      return undefined;
    }),

    compare: (a, b) => respond((d) => {
      if (!a || !b || a === b) throw errFrom(d.responses["GET /api/compare"]["422"], 422);
      const ra = findRun(d, a), rb = findRun(d, b);
      if (!ra) throw notFound(d, "GET /api/compare", a);
      if (!rb) throw notFound(d, "GET /api/compare", b);
      for (const r of [ra, rb]) {
        if (ACTIVE_STATUSES.includes(r.status)) throw new ApiError(409, "RUN_NOT_FINISHED", `Run '${r.id}' has not finished`, { id: r.id, status: r.status });
      }
      const stored = d.comparisons[`${a}|${b}`];
      if (!stored || modified.has(a) || modified.has(b)) return computeComparison(ra, rb);
      const c = clone(stored);
      c.a = { ...c.a, label: ra.label, created_at: ra.created_at };
      c.b = { ...c.b, label: rb.label, created_at: rb.created_at };
      return c;
    }),

    explain: async (runId, compareTo) => {
      const d = await data();
      await wait(explainDelay);
      if (!runId) throw errFrom(d.responses["POST /api/explain"]["422"], 422);
      const r = findRun(d, runId);
      if (!r) throw notFound(d, "POST /api/explain", runId);
      if (ACTIVE_STATUSES.includes(r.status)) throw errFrom(d.responses["POST /api/explain"]["409"], 409, { message: `Run '${runId}' has not finished`, details: { id: runId, status: r.status } });
      if (compareTo && !findRun(d, compareTo)) throw notFound(d, "POST /api/explain", compareTo);
      const e = clone((compareTo && d.explanations[`${runId}|${compareTo}`]) || d.explanations[runId]);
      if (!e) throw new ApiError(500, "INTERNAL", `No mock explanation for ${runId}`);
      if (modified.has(runId)) e.caveats = [...e.caveats, "This run was stopped early; the explanation describes the full pre-recorded run."];
      e.generated_at = iso(now());
      return e;
    },

    regate: (id, patch: Partial<GateConfig>) => respond((d) => {
      const r = findRun(d, id);
      if (!r) throw notFound(d, "POST /api/runs/:id/gate", id);
      if (ACTIVE_STATUSES.includes(r.status)) throw errFrom(d.responses["POST /api/runs/:id/gate"]["409"], 409, { message: `Run '${id}' has not finished; gate can only be evaluated on completed runs`, details: { id, status: r.status } });
      const cfg = deepMerge(r.gate_config, patch);
      for (const k of ["wake_budget_us", "rtt_budget_us"] as const) {
        if (!(typeof cfg[k] === "number" && cfg[k] > 0)) throw errFrom(d.responses["POST /api/runs/:id/gate"]["422"], 422, { message: `${k} must be a number > 0`, details: { field: k, value: cfg[k] } });
      }
      const baseline = cfg.baseline_run_id ? findRun(d, cfg.baseline_run_id)?.metrics : undefined;
      if (cfg.baseline_run_id && !baseline) throw new ApiError(404, "BASELINE_NOT_FOUND", `baseline_run_id '${cfg.baseline_run_id}' does not exist`, { baseline_run_id: cfg.baseline_run_id });
      return evaluateGate(r.metrics, cfg, { baseline, evaluatedAt: iso(now()) }) as GateResult;
    }),

    subscribe(runId: string, handlers: SubscribeHandlers): Subscription {
      let closed = false;
      const sub: SubscribeHandlers = {
        onEvent: (e) => { if (!closed) handlers.onEvent(e); },
        onConnectionError: (m, f) => { if (!closed) handlers.onConnectionError?.(m, f); },
      };
      data().then((d) => {
        if (closed) return;
        const a = active;
        if (a && a.id === runId) {
          if (a.started) sub.onEvent(snapshotFor(a)); // late subscriber: current state first, like the backend
          a.subs.add(sub);
          if (!a.started) {
            a.started = true;
            step(a);
          }
          return;
        }
        const r = findRun(d, runId);
        if (!r) {
          sub.onConnectionError?.(`Run '${runId}' not found`, true);
          return;
        }
        // finished run: snapshot then its terminal event, then close (API_CONTRACT GET /stream)
        setTimer(() => {
          sub.onEvent({ type: "snapshot", run_id: r.id, seq: 1, run: r });
          const t = (r.status === "aborted" || r.status === "failed" ? r.status : "completed") as "completed";
          sub.onEvent({ type: t, run_id: r.id, seq: 2, run: r });
        }, 0);
      }).catch((e: Error) => sub.onConnectionError?.(e.message, true));
      return {
        close() {
          closed = true;
          if (active) active.subs.delete(sub);
        },
      };
    },

    _reset() {
      if (active?.timer) clearTimer(active.timer);
      active = null;
      session.clear();
      sessionOrder.length = 0;
      deleted.clear();
      modified.clear();
    },
  };
  return api;
}
