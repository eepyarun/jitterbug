// Run state machine (starting -> running -> (stopping ->) completed | aborted | failed), single active run,
// SSE fan-out with a 500-event ring buffer for Last-Event-ID, live windows/histograms/spikes, final exact stats + gate.
import { EventEmitter } from 'node:events';
import { ApiError } from '../errors.js';
import type { GateConfig, Metric, MetricStats, Run, RunStatus, TargetInfo, TargetKind } from '../types.js';
import { clone, isoNow, newRunId, round1, round6 } from '../util.js';
import type { RunStore } from '../store/run-store.js';
import { ProbeLink, TargetUnreachableError, probeHandshake } from './link.js';
import { HelloMsg, TargetMsg, startCommand } from './wire.js';
import { resolveRunRequest } from './validate.js';
import { SpikeCand, pushTop, bucketIndex, computeStats, emptyHistogram, expectedSamples, histPercentile, nearestRank, spikeOf, topSpikes, windowPoint, windowStart } from './stats.js';
import { baselineFromRun, budgetOf, evaluateGate } from './gate.js';
import type { Histogram } from '../types.js';

export interface TargetEndpoint { mode: 'live' | 'simulated'; host: string; port: number; kind: TargetKind }
export interface RunEvent { type: string; run_id: string; seq: number; [k: string]: unknown }
export type Subscriber = (e: RunEvent) => void;

export interface RunManagerOptions {
  log?: (level: 'info' | 'warn' | 'error', msg: string) => void;
  helloTimeoutMs?: number;     // 2000 (contract)
  livenessMs?: number;         // 5000 (contract)
  startAckMs?: number;         // 5000
  stopGraceMs?: number;        // 5000
  bufferSize?: number;         // 500
}

const LIVE_EXACT_MAX = 200_000;

interface Agg { count: number; sum: number; sumSq: number; minNs: number; maxNs: number; misses: number; streak: number; longest: number; hist: Histogram }
const newAgg = (): Agg => ({ count: 0, sum: 0, sumSq: 0, minNs: Infinity, maxNs: 0, misses: 0, streak: 0, longest: 0, hist: emptyHistogram() });

interface Active {
  run: Run;
  link: ProbeLink;
  hello: HelloMsg;
  data: Record<Metric, number[]>;
  counts: Record<Metric, number>;
  agg: Record<Metric, Agg>;
  windowsDone: number;
  seq: number;
  buffer: RunEvent[];
  subs: Set<Subscriber>;
  stopRequested: boolean;
  lastDataAt: number;
  timers: NodeJS.Timeout[];
  finalized: boolean;
  periodNs: number;
  startedWall: number;
  top: SpikeCand[];
}

export function targetInfoFromHello(h: HelloMsg, ep: TargetEndpoint): TargetInfo {
  const kind: TargetKind = /simulated/i.test(h.os) ? 'simulated' : ep.kind;
  return { kind, host: ep.host, port: ep.port, os: h.os, os_release: h.os_release, arch: h.arch, hostname: h.hostname, cpus: h.cpus,
    cycles_per_sec: h.cycles_per_sec, clock_res_ns: h.clock_res_ns, probe_version: h.probe_version, proto: h.proto };
}

export class RunManager extends EventEmitter {
  private active: Active | null = null;
  private pendingId: string | null = null;
  private targetCache: { at: number; body: Record<string, unknown> } | null = null;
  private lastSeenOk: string | null = null;
  private lastGoodTarget: Record<string, unknown> | null = null;
  private opts: Required<Omit<RunManagerOptions, 'log'>> & { log: NonNullable<RunManagerOptions['log']> };

  constructor(public store: RunStore, private endpoint: () => TargetEndpoint, opts: RunManagerOptions = {}) {
    super();
    this.opts = { log: opts.log ?? (() => {}), helloTimeoutMs: opts.helloTimeoutMs ?? 2000, livenessMs: opts.livenessMs ?? 5000,
      startAckMs: opts.startAckMs ?? 5000, stopGraceMs: opts.stopGraceMs ?? 5000, bufferSize: opts.bufferSize ?? 500 };
  }

  get activeRunId(): string | null { return this.active?.run.id ?? this.pendingId; }
  isActive(id: string): boolean { return this.active?.run.id === id || this.pendingId === id; }

  /** Current state of a run (live object for the active run). */
  getRun(id: string): Run | undefined {
    if (this.active?.run.id === id) return this.active.run;
    return this.store.get(id);
  }

  // ---------------------------------------------------------------- create
  async createRun(body: unknown): Promise<Run> {
    const req = resolveRunRequest(body);
    if (req.gate.baseline_run_id) {
      const b = this.store.get(req.gate.baseline_run_id);
      if (!b) throw new ApiError('BASELINE_NOT_FOUND', `gate.baseline_run_id '${req.gate.baseline_run_id}' does not exist`, { baseline_run_id: req.gate.baseline_run_id });
      if (b.status !== 'completed' || !b.metrics) throw new ApiError('BASELINE_NOT_FOUND', `gate.baseline_run_id '${req.gate.baseline_run_id}' is not a completed run (status ${b.status})`, { baseline_run_id: req.gate.baseline_run_id });
    }
    const activeId = this.activeRunId;
    if (activeId) throw new ApiError('RUN_ALREADY_ACTIVE', 'A run is already in progress; stop it or wait for it to finish', { active_run_id: activeId });
    let id = newRunId();
    while (this.store.has(id)) id = newRunId();
    this.pendingId = id;
    const ep = this.endpoint();
    const link = new ProbeLink(ep.host, ep.port);
    let hello: HelloMsg;
    try {
      hello = await link.connect(this.opts.helloTimeoutMs);
    } catch (e) {
      this.pendingId = null;
      const reason = e instanceof TargetUnreachableError ? e.reason : (e as Error).message;
      this.targetCache = null;
      throw new ApiError('TARGET_UNREACHABLE',
        `Cannot reach the QNX probe at ${ep.host}:${ep.port} (${reason}). Start the target with \`npm run target:up\` or run in simulated mode.`,
        { host: ep.host, port: ep.port });
    }
    const target = targetInfoFromHello(hello, ep);
    const c = req.config;
    const run: Run = {
      id, label: req.label, preset: req.preset, status: 'starting', created_at: isoNow(), started_at: null, finished_at: null,
      target, config: c, gate_config: req.gate,
      progress: { elapsed_s: 0, duration_s: c.duration_s, pct: 0 },
      samples: { wake: 0, rtt: 0, dropped: 0 }, metrics: null, timeline: [], spikes: [], gate: null, error: null,
    };
    const a: Active = {
      run, link, hello, data: { wake: [], rtt: [] }, counts: { wake: 0, rtt: 0 }, agg: { wake: newAgg(), rtt: newAgg() },
      windowsDone: 0, seq: 0, buffer: [], subs: new Set(), stopRequested: false, lastDataAt: Date.now(), timers: [], finalized: false,
      periodNs: c.period_us * 1000, startedWall: Date.now(), top: [],
    };
    this.active = a;
    this.pendingId = null;
    this.lastSeenOk = isoNow();
    this.store.save(run);
    this.emitEvent(a, 'status', { state: 'starting', message: `Connected to target ${ep.host}:${ep.port} (${hello.os} ${hello.os_release}, ${hello.arch}); sending START` });

    link.on('message', (m: TargetMsg) => this.onMessage(a, m));
    link.on('close', (reason: string) => { if (!a.finalized) this.finalize(a, 'failed', { code: 'TARGET_LOST', message: `Connection to the probe was lost (${reason})` }); });
    link.on('protocol_error', (msg: string) => this.opts.log('warn', `wire protocol: ${msg}`));
    link.send(startCommand(id, c));

    const watchdog = setInterval(() => this.watchdog(a), 500);
    a.timers.push(watchdog);
    this.opts.log('info', `run ${id} starting on ${target.kind} ${ep.host}:${ep.port}`);
    return clone(run);
  }

  private watchdog(a: Active): void {
    if (a.finalized) return;
    const now = Date.now();
    const s = a.run.status;
    if (s === 'starting' && now - a.startedWall > this.opts.startAckMs) {
      this.finalize(a, 'failed', { code: 'TARGET_LOST', message: `The probe did not acknowledge START within ${this.opts.startAckMs / 1000} s` });
    } else if ((s === 'running' || s === 'stopping') && now - a.lastDataAt > this.opts.livenessMs) {
      this.finalize(a, 'failed', { code: 'TARGET_LOST', message: `No heartbeat or batch from the probe for ${this.opts.livenessMs / 1000} s` });
    } else if (now - a.startedWall > (a.run.config.duration_s + 30) * 1000) {
      this.finalize(a, 'failed', { code: 'TARGET_LOST', message: 'The run exceeded duration + 30 s without finishing' });
    }
  }

  // ---------------------------------------------------------------- wire messages
  private onMessage(a: Active, m: TargetMsg): void {
    if (a.finalized) return;
    const run = a.run;
    if ('run' in m && m.run && m.run !== run.id) return;
    switch (m.type) {
      case 'started': {
        a.lastDataAt = Date.now();
        if (run.status === 'starting') this.setStatus(a, 'running', this.startedMessage(a, m.stress_pids.length));
        run.started_at = isoNow();
        this.store.save(run);
        break;
      }
      case 'batch': {
        a.lastDataAt = Date.now();
        if (!run.config.measure.includes(m.metric)) break;
        const arr = a.data[m.metric];
        const lat = m.lat_ns;
        for (let i = 0; i < lat.length; i++) arr[m.first_index + i] = lat[i] >>> 0 === lat[i] ? lat[i] : Math.min(0xffffffff, Math.max(0, Math.round(lat[i])));
        // fill any gap (should not happen: indices are contiguous per metric) with 0 so arrays stay dense
        for (let i = a.counts[m.metric]; i < m.first_index; i++) if (arr[i] === undefined) arr[i] = 0;
        a.counts[m.metric] = Math.max(a.counts[m.metric], m.first_index + lat.length);
        this.processWindows(a, false);
        break;
      }
      case 'heartbeat': {
        a.lastDataAt = Date.now();
        if (m.dropped > run.samples.dropped) {
          run.samples.dropped = m.dropped;
          this.emitEvent(a, 'status', { state: run.status, message: `target dropped ${m.dropped} samples (ring buffer overflow)` });
        }
        break;
      }
      case 'done': {
        a.lastDataAt = Date.now();
        run.samples.dropped = Math.max(run.samples.dropped, m.dropped);
        this.finalize(a, m.reason === 'stopped' || a.stopRequested ? 'aborted' : 'completed');
        break;
      }
      case 'error': {
        this.finalize(a, 'failed', { code: m.code, message: m.message });
        break;
      }
      default: break;
    }
  }

  private startedMessage(a: Active, nStress: number): string {
    const c = a.run.config;
    const load = c.workload === 'idle' ? 'no stress load' : `stress threads=${nStress} @ ${c.stress.policy} ${c.stress.priority}`;
    return `probe started: ${c.policy} prio=${c.priority}; workload=${c.workload}; ${load}`;
  }

  private setStatus(a: Active, s: RunStatus, message: string): void {
    a.run.status = s;
    this.emitEvent(a, 'status', { state: s, message });
  }

  // ---------------------------------------------------------------- windows, histograms, spikes
  private processWindows(a: Active, final: boolean): void {
    const run = a.run, c = run.config, M = c.measure;
    const K = Math.min(...M.map((m) => a.counts[m]));
    const maxCount = Math.max(...M.map((m) => a.counts[m]));
    const budgets = { wake: run.gate_config.wake_budget_us, rtt: run.gate_config.rtt_budget_us };
    const total = expectedSamples(c.duration_s, c.period_us);
    for (;;) {
      const w = a.windowsDone;
      const s = windowStart(w, c.period_us), e = windowStart(w + 1, c.period_us);
      const complete = e <= K || (K >= total && s < K);
      if (!complete && !(final && s < maxCount)) break;
      const point = windowPoint(w, c.period_us, a.data, a.counts, budgets);
      run.timeline.push(point);
      const spikeEvents: Record<string, unknown>[] = [];
      const cumulative: Record<string, unknown> = {};
      for (const m of M) {
        const ag = a.agg[m], arr = a.data[m], end = Math.min(e, a.counts[m]);
        const prevMax = ag.maxNs;
        let wMax = -1, wMaxIdx = -1;
        const bNs = budgets[m] * 1000;
        for (let i = s; i < end; i++) {
          const v = arr[i];
          ag.count++; ag.sum += v; ag.sumSq += v * v;
          if (v < ag.minNs) ag.minNs = v;
          if (v > ag.maxNs) ag.maxNs = v;
          ag.hist.counts[bucketIndex(v)]++;
          if (v > bNs) { ag.misses++; ag.streak++; if (ag.streak > ag.longest) ag.longest = ag.streak; } else ag.streak = 0;
          if (v > wMax) { wMax = v; wMaxIdx = i; }
          if (a.top.length < 10 || v >= a.top[a.top.length - 1].ns) pushTop(a.top, { metric: m, ns: v, index: i });
        }
        if (wMax > prevMax && wMax > bNs) {
          const sp = spikeOf(m, wMax, wMaxIdx, budgets[m], c.period_us);
          spikeEvents.push({ metric: m, latency_us: sp.latency_us, t_ms: sp.t_ms, index: sp.index, over_budget_us: sp.over_budget_us });
        }
        cumulative[m] = { count: ag.count, max_us: round1(ag.maxNs / 1000), misses: ag.misses };
      }
      run.samples.wake = M.includes('wake') ? a.agg.wake.count : 0;
      run.samples.rtt = M.includes('rtt') ? a.agg.rtt.count : 0;
      const doneSamples = Math.max(run.samples.wake, run.samples.rtt);
      const elapsed = Math.min(c.duration_s, complete && e <= total ? (e * c.period_us) / 1e6 : (doneSamples * c.period_us) / 1e6);
      run.progress = { elapsed_s: round1(elapsed), duration_s: c.duration_s, pct: round1(Math.min(100, (elapsed / c.duration_s) * 100)) };
      run.spikes = a.top.map((t, i) => spikeOf(t.metric, t.ns, t.index, budgets[t.metric], c.period_us, i + 1));
      a.windowsDone++;
      this.emitEvent(a, 'window', { window: point, cumulative, progress: { ...run.progress } });
      for (const sp of spikeEvents) this.emitEvent(a, 'spike', sp);
      if (a.windowsDone % 4 === 0) {
        run.metrics = this.liveMetrics(a);
        const h: Record<string, unknown> = { t_ms: a.windowsDone * 250 };
        for (const m of M) {
          const st = run.metrics[m]!;
          h[m] = { count: st.count, p50_us: st.p50_us, p99_us: st.p99_us, p999_us: st.p999_us, max_us: st.max_us, misses: st.misses, histogram: st.histogram };
        }
        this.emitEvent(a, 'histogram', h);
      }
    }
  }

  /** Partial stats so far: exact percentiles up to 200k samples, histogram-interpolated above. */
  private liveMetrics(a: Active): { wake?: MetricStats; rtt?: MetricStats } {
    const out: { wake?: MetricStats; rtt?: MetricStats } = {};
    for (const m of a.run.config.measure) {
      const ag = a.agg[m];
      const budget = budgetOf(a.run.gate_config, m);
      if (ag.count <= LIVE_EXACT_MAX) { out[m] = computeStats(a.data[m], budget, 0, ag.count); continue; }
      const mean = ag.sum / ag.count;
      const sd = Math.sqrt(Math.max(0, ag.sumSq / ag.count - mean * mean));
      const p = (t: number) => histPercentile(ag.hist, t, ag.maxNs);
      const p50 = p(500), p999 = p(999);
      out[m] = { count: ag.count, min_us: round1(ag.minNs / 1000), mean_us: round1(mean / 1000), stddev_us: round1(sd / 1000),
        p50_us: round1(p50 / 1000), p90_us: round1(p(900) / 1000), p99_us: round1(p(990) / 1000), p999_us: round1(p999 / 1000),
        max_us: round1(ag.maxNs / 1000), jitter_p999_us: round1((p999 - p50) / 1000), budget_us: budget, misses: ag.misses,
        miss_ratio: round6(ag.misses / ag.count), longest_miss_streak: ag.longest, histogram: clone(ag.hist) };
    }
    return out;
  }

  // ---------------------------------------------------------------- finish
  private finalize(a: Active, status: 'completed' | 'aborted' | 'failed', error: { code: string; message: string } | null = null): void {
    if (a.finalized) return;
    a.finalized = true;
    for (const t of a.timers) { clearInterval(t); clearTimeout(t); }
    a.link.quit();
    const run = a.run, c = run.config, M = c.measure;
    try { this.processWindows(a, true); } catch (e) { this.opts.log('error', `final window processing failed: ${(e as Error).message}`); }
    const budgets = { wake: run.gate_config.wake_budget_us, rtt: run.gate_config.rtt_budget_us };
    const hasData = M.some((m) => a.counts[m] > 0);
    if (hasData) {
      const metrics: { wake?: MetricStats; rtt?: MetricStats } = {};
      for (const m of M) metrics[m] = computeStats(a.data[m], budgets[m], 0, a.counts[m]);
      run.metrics = metrics;
      run.spikes = topSpikes(a.data, a.counts, budgets, c.period_us);
    }
    run.samples.wake = M.includes('wake') ? a.counts.wake : 0;
    run.samples.rtt = M.includes('rtt') ? a.counts.rtt : 0;
    const done = Math.max(run.samples.wake, run.samples.rtt);
    const elapsed = Math.min(c.duration_s, (done * c.period_us) / 1e6);
    run.progress = { elapsed_s: round1(elapsed), duration_s: c.duration_s, pct: round1(Math.min(100, (elapsed / c.duration_s) * 100)) };
    run.status = status;
    run.finished_at = isoNow();
    run.error = status === 'failed' ? (error ?? { code: 'INTERNAL', message: 'run failed' }) : null;
    if ((status === 'completed' || status === 'aborted') && run.metrics) {
      const baseline = run.gate_config.baseline_run_id ? this.store.get(run.gate_config.baseline_run_id) : null;
      run.gate = evaluateGate(run.metrics, run.gate_config, baselineFromRun(baseline), run.finished_at);
    }
    try {
      this.store.save(run);
      if (hasData) this.store.saveSamples(run.id, { period_ns: a.periodNs, wake: M.includes('wake') ? a.data.wake.slice(0, a.counts.wake) : [], rtt: M.includes('rtt') ? a.data.rtt.slice(0, a.counts.rtt) : [] });
    } catch (e) { this.opts.log('error', `cannot persist run ${run.id}: ${(e as Error).message}`); }
    if (run.gate) this.emitEvent(a, 'gate', { gate: run.gate });
    this.emitEvent(a, status, { run: clone(run) });
    this.opts.log(status === 'failed' ? 'warn' : 'info', `run ${run.id} ${status}${run.gate ? ` (${run.gate.summary})` : ''}${error ? ` ${error.code}: ${error.message}` : ''}`);
    if (this.active === a) this.active = null;
    a.subs.clear();
    this.emit('finished', run);
  }

  // ---------------------------------------------------------------- stop
  stopRun(id: string): Run {
    const a = this.active;
    if (a && a.run.id === id) {
      if (a.run.status === 'starting' || a.run.status === 'running') {
        a.stopRequested = true;
        a.link.send(`STOP run=${id}`);
        this.setStatus(a, 'stopping', 'Stop requested by user; waiting for the probe to finish');
        a.timers.push(setTimeout(() => { if (!a.finalized) this.finalize(a, 'aborted'); }, this.opts.stopGraceMs));
      }
      return clone(a.run);
    }
    const r = this.store.get(id);
    if (!r) throw new ApiError('RUN_NOT_FOUND', `Run '${id}' not found`, { id });
    throw new ApiError('RUN_NOT_ACTIVE', `Run '${id}' already finished (status ${r.status})`, { id, status: r.status });
  }

  // ---------------------------------------------------------------- events
  private emitEvent(a: Active, type: string, payload: Record<string, unknown>): void {
    const ev: RunEvent = { type, run_id: a.run.id, seq: ++a.seq, ...payload };
    a.buffer.push(ev);
    if (a.buffer.length > this.opts.bufferSize) a.buffer.shift();
    for (const s of [...a.subs]) { try { s(ev); } catch (e) { this.opts.log('warn', `subscriber error: ${(e as Error).message}`); } }
    this.emit('event', ev);
  }

  /**
   * Subscribe to the active run. Returns the initial events to send (replay after Last-Event-ID when the ring buffer still
   * holds it, otherwise a fresh snapshot) and an unsubscribe function; null if the run is not the active one.
   */
  subscribe(id: string, fn: Subscriber, lastEventId?: number | null): { initial: RunEvent[]; unsubscribe: () => void } | null {
    const a = this.active;
    if (!a || a.run.id !== id || a.finalized) return null;
    let initial: RunEvent[];
    const first = a.buffer[0]?.seq ?? a.seq + 1;
    if (lastEventId !== undefined && lastEventId !== null && Number.isFinite(lastEventId) && lastEventId >= first - 1 && lastEventId <= a.seq) {
      initial = a.buffer.filter((e) => e.seq > lastEventId);
    } else {
      initial = [{ type: 'snapshot', run_id: id, seq: a.seq, run: clone(a.run) }];
    }
    a.subs.add(fn);
    return { initial, unsubscribe: () => a.subs.delete(fn) };
  }

  // ---------------------------------------------------------------- target status
  async targetStatus(): Promise<Record<string, unknown>> {
    const ep = this.endpoint();
    const a = this.active;
    if (a) {
      return { connected: true, busy: true, ...targetInfoFromHello(a.hello, ep), last_seen_at: isoNow(new Date(a.link.lastSeen || Date.now())) };
    }
    if (this.targetCache && Date.now() - this.targetCache.at < 5000) {
      return { ...this.targetCache.body, busy: this.pendingId !== null || this.targetCache.body.busy === true };
    }
    let body: Record<string, unknown>;
    try {
      const hello = await probeHandshake(ep.host, ep.port, this.opts.helloTimeoutMs);
      this.lastSeenOk = isoNow();
      body = { connected: true, busy: false, ...targetInfoFromHello(hello, ep), last_seen_at: this.lastSeenOk };
      this.lastGoodTarget = targetInfoFromHello(hello, ep) as unknown as Record<string, unknown>;
    } catch (e) {
      const reason = e instanceof TargetUnreachableError ? e.reason : (e as Error).message;
      if (/^E_BUSY\b/.test(reason)) {
        // The probe accepted the TCP connection but refused the handshake because another client holds it
        // (the probe serves one client at a time): this backend's own run that is starting or just finished,
        // a CLI gate run, or another collector. The target is reachable, so report it connected and busy.
        const last = this.lastGoodTarget ?? {};
        body = { connected: true, busy: true, kind: ep.kind, host: ep.host, port: ep.port, os: null, os_release: null, arch: null,
          hostname: null, cpus: null, cycles_per_sec: null, clock_res_ns: null, probe_version: null, proto: null, ...last,
          last_seen_at: isoNow(), note: 'probe is serving another client (E_BUSY); target is reachable' };
        this.targetCache = { at: Date.now(), body };
        return body;
      }
      body = { connected: false, busy: false, kind: ep.kind, host: ep.host, port: ep.port, os: null, os_release: null, arch: null, hostname: null,
        cpus: null, cycles_per_sec: null, clock_res_ns: null, probe_version: null, proto: null, last_seen_at: this.lastSeenOk,
        error: { code: 'TARGET_UNREACHABLE', message: `${reason} ${ep.host}:${ep.port}` } };
    }
    this.targetCache = { at: Date.now(), body };
    return body;
  }

  /** Cached connectivity for /api/health (never blocks). */
  cachedConnected(): boolean | null {
    if (this.active) return true;
    if (!this.targetCache) return null;
    return this.targetCache.body.connected as boolean;
  }

  /** Abort the active run (process shutdown). */
  shutdown(): void {
    const a = this.active;
    if (a) { a.link.send(`STOP run=${a.run.id}`); this.finalize(a, 'aborted'); }
  }
}

export type { GateConfig };
