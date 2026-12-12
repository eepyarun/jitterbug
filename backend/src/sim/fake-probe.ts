// In-process simulated probe: a TCP server speaking wire protocol v1 exactly like jitterbug-probe on QNX.
// Latencies come from sim/model.ts (SYNTHETIC). Test-only fault injection via SIM_FAULT:
//   SIM_FAULT=drop:<ms>   close the connection <ms> after START (collector should mark the run failed / TARGET_LOST)
//   SIM_FAULT=esched      reply E_SCHED to START
//   SIM_FAULT=stall:<ms>  stop sending anything <ms> after START (liveness timeout)
import { Server, Socket, createServer } from 'node:net';
import type { Metric, Policy, RunConfig, Workload } from '../types.js';
import { METRICS, POLICIES, WORKLOADS } from '../types.js';
import { LineSplitter, PROTO_VERSION, parseCommand } from '../collector/wire.js';
import { LatencyModel } from './model.js';

export interface FakeProbeOptions { host?: string; port?: number; speed?: number; fault?: string | null; log?: (m: string) => void }

export const SIM_HELLO = {
  probe_version: '0.1.0-sim', os: 'QNX Neutrino (simulated)', os_release: '8.0.0-sim', arch: 'x86_64',
  hostname: 'qnx-jitterbug-sim', cpus: 4, cycles_per_sec: 2995200000, clock_res_ns: 1000, prio_min: 1, prio_max: 63,
};

const monoNs = () => Number(process.hrtime.bigint());

interface ActiveRun {
  id: string; config: RunConfig; model: LatencyModel; t0: number; total: number; produced: number;
  buf: Record<Metric, number[]>; seq: Record<Metric, number>; timer: NodeJS.Timeout; hb: NodeJS.Timeout; sock: Socket; faultTimer?: NodeJS.Timeout;
  stalled: boolean;
}

export class FakeProbe {
  private server: Server | null = null;
  private client: Socket | null = null;
  private run: ActiveRun | null = null;
  readonly host: string;
  port: number;
  private speed: number;
  private fault: string | null;
  private log: (m: string) => void;

  constructor(opts: FakeProbeOptions = {}) {
    this.host = opts.host ?? '127.0.0.1';
    this.port = opts.port ?? 7700;
    this.speed = opts.speed ?? 1;
    this.fault = opts.fault ?? process.env.SIM_FAULT ?? null;
    this.log = opts.log ?? (() => {});
  }

  /** Start listening. If the port is taken and allowFallback, use an ephemeral port. Resolves with the bound port. */
  async listen(allowFallback = true): Promise<number> {
    const tryListen = (port: number) => new Promise<number>((resolve, reject) => {
      const srv = createServer((s) => this.onConnection(s));
      srv.once('error', reject);
      srv.listen(port, this.host, () => { this.server = srv; resolve((srv.address() as { port: number }).port); });
    });
    try { this.port = await tryListen(this.port); }
    catch (e) {
      if (!allowFallback || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
      this.log(`simulated probe: port ${this.port} in use, using an ephemeral port`);
      this.port = await tryListen(0);
    }
    return this.port;
  }

  async close(): Promise<void> {
    this.endRun();
    this.client?.destroy();
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
    this.server = null;
  }

  private send(sock: Socket, o: object): void { if (!sock.destroyed) sock.write(JSON.stringify(o) + '\n'); }

  private onConnection(sock: Socket): void {
    sock.setNoDelay(true);
    if (this.client && !this.client.destroyed) {
      this.send(sock, { type: 'error', run: null, code: 'E_BUSY', message: 'probe already serves a client' });
      sock.end();
      return;
    }
    this.client = sock;
    this.send(sock, { type: 'hello', proto: PROTO_VERSION, ...SIM_HELLO });
    const splitter = new LineSplitter();
    sock.setEncoding('utf8');
    sock.on('data', (chunk: string) => {
      let lines: string[] = [];
      try { lines = splitter.push(chunk); } catch { sock.destroy(); return; }
      for (const l of lines) this.onCommand(sock, l);
    });
    const cleanup = () => { if (this.run?.sock === sock) this.endRun(); if (this.client === sock) this.client = null; };
    sock.on('close', cleanup);
    sock.on('error', cleanup);
  }

  private onCommand(sock: Socket, line: string): void {
    const { verb, args } = parseCommand(line);
    switch (verb) {
      case 'PING': this.send(sock, { type: 'pong', t_ns: monoNs() }); return;
      case 'QUIT': this.endRun(); sock.end(); return;
      case 'STOP':
        if (this.run && (!args.run || args.run === this.run.id)) this.finish('stopped');
        else this.send(sock, { type: 'error', run: args.run ?? null, code: 'E_BAD_CMD', message: 'no such active run' });
        return;
      case 'START': this.start(sock, args); return;
      default: this.send(sock, { type: 'error', run: null, code: 'E_BAD_CMD', message: `unknown command ${verb}` });
    }
  }

  private start(sock: Socket, a: Record<string, string>): void {
    const runId = a.run ?? null;
    const bad = (msg: string) => this.send(sock, { type: 'error', run: runId, code: 'E_BAD_CMD', message: msg });
    if (this.run) { this.send(sock, { type: 'error', run: runId, code: 'E_BUSY', message: 'a run is already active' }); return; }
    const int = (k: string, lo: number, hi: number) => { const v = Number(a[k]); return Number.isInteger(v) && v >= lo && v <= hi ? v : null; };
    if (!runId) return bad('missing run=');
    const workload = a.workload as Workload, policy = a.policy as Policy, spol = a.stress_policy as Policy;
    if (!WORKLOADS.includes(workload)) return bad('bad workload');
    if (!POLICIES.includes(policy) || !POLICIES.includes(spol)) return bad('bad policy');
    const priority = int('priority', 1, 63), period_us = int('period_us', 1, 1_000_000), duration_s = int('duration_s', 1, 3600);
    const payload = int('payload_bytes', 1, 65536), sprio = int('stress_priority', 1, 63), sthreads = int('stress_threads', 0, 1024);
    if (priority === null || period_us === null || duration_s === null || payload === null || sprio === null || sthreads === null) return bad('bad numeric argument');
    const measure = (a.measure ?? 'wake,rtt').split(',').filter((m): m is Metric => (METRICS as string[]).includes(m));
    if (measure.length === 0) return bad('bad measure');
    const runmask = a.runmask && a.runmask !== 'none' ? Number(a.runmask) : null;
    if (this.fault === 'esched' && policy === 'SCHED_FIFO') {
      this.send(sock, { type: 'error', run: runId, code: 'E_SCHED', message: 'pthread_setschedparam failed: errno=1 (EPERM); run the probe as root' });
      return;
    }
    const config: RunConfig = { workload, policy, priority, runmask, mlockall: a.mlockall === '1', period_us, payload_bytes: payload, duration_s,
      stress: { threads: sthreads || null, priority: sprio, policy: spol }, measure };
    const t0 = monoNs();
    const nStress = workload === 'idle' ? 0 : sthreads || SIM_HELLO.cpus;
    const base = 20000 + Math.floor(Math.random() * 10000);
    this.send(sock, { type: 'started', run: runId, t0_ns: t0, stress_pids: Array.from({ length: nStress }, (_, i) => base + 1 + i), echo_pid: base });
    const run: ActiveRun = {
      id: runId, config, model: new LatencyModel(config, runId), t0, total: Math.floor((duration_s * 1e6) / period_us), produced: 0,
      buf: { wake: [], rtt: [] }, seq: { wake: 0, rtt: 0 }, sock, stalled: false,
      timer: setInterval(() => this.tick(), 250 / this.speed),
      hb: setInterval(() => this.heartbeat(), 1000 / this.speed),
    };
    this.run = run;
    const [kind, ms] = (this.fault ?? '').split(':');
    if (kind === 'drop' && ms) run.faultTimer = setTimeout(() => { this.log('SIM_FAULT drop'); sock.destroy(); this.endRun(); }, Number(ms));
    if (kind === 'stall' && ms) run.faultTimer = setTimeout(() => { this.log('SIM_FAULT stall'); run.stalled = true; }, Number(ms));
  }

  /** Generate the samples whose deadlines have passed and send them as batches. */
  private produceDue(upTo?: number): void {
    const r = this.run;
    if (!r) return;
    const periodNs = r.config.period_us * 1000;
    const elapsed = (monoNs() - r.t0) * this.speed;
    const due = Math.min(r.total, upTo ?? Math.floor(elapsed / periodNs));
    const first = r.produced;
    const w: number[] = [], t: number[] = [];
    while (r.produced < due) { const s = r.model.next(); w.push(s.wake); t.push(s.rtt); r.produced++; }
    if (w.length === 0 || r.stalled) return;
    for (const m of r.config.measure) {
      this.send(r.sock, { type: 'batch', run: r.id, metric: m, seq: r.seq[m]++, first_index: first, period_ns: periodNs, lat_ns: m === 'wake' ? w : t });
    }
  }

  private tick(): void {
    const r = this.run;
    if (!r) return;
    this.produceDue();
    if (r.produced >= r.total) this.finish('completed');
  }

  private heartbeat(): void {
    const r = this.run;
    if (!r || r.stalled) return;
    const em = { wake: r.config.measure.includes('wake') ? r.produced : 0, rtt: r.config.measure.includes('rtt') ? r.produced : 0 };
    this.send(r.sock, { type: 'heartbeat', run: r.id, t_ns: monoNs(), emitted: em, dropped: 0 });
  }

  private finish(reason: 'completed' | 'stopped'): void {
    const r = this.run;
    if (!r) return;
    this.produceDue();
    const em = { wake: r.config.measure.includes('wake') ? r.produced : 0, rtt: r.config.measure.includes('rtt') ? r.produced : 0 };
    if (!r.stalled) this.send(r.sock, { type: 'done', run: r.id, reason, emitted: em, dropped: 0, duration_ns: Math.round(r.produced * r.config.period_us * 1000) });
    this.endRun();
  }

  private endRun(): void {
    const r = this.run;
    if (!r) return;
    clearInterval(r.timer); clearInterval(r.hb); if (r.faultTimer) clearTimeout(r.faultTimer);
    this.run = null;
  }
}
