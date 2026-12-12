#!/usr/bin/env node
// jitterbug-gate: CI gate CLI (API_CONTRACT section 5). In-process collector by default; --server URL drives a running backend.
// Exit codes: 0 PASS, 1 FAIL, 2 usage/validation, 3 target unreachable, 4 run did not complete, 5 internal.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadConfig } from '../config.js';
import { ApiError } from '../errors.js';
import { RunStore } from '../store/run-store.js';
import { RunManager, RunEvent, TargetEndpoint } from '../collector/run-manager.js';
import { FakeProbe } from '../sim/fake-probe.js';
import { PRESETS } from '../collector/options.js';
import type { GateRule, Run } from '../types.js';

export const EXIT = { PASS: 0, FAIL: 1, USAGE: 2, UNREACHABLE: 3, INCOMPLETE: 4, INTERNAL: 5 } as const;

class CliError extends Error { constructor(public exitCode: number, public code: string, message: string) { super(message); } }
const usageErr = (msg: string) => new CliError(EXIT.USAGE, 'VALIDATION_FAILED', msg);

const USAGE = `jitterbug-gate: run a latency measurement and fail the build when a deadline slips

Usage: npm run gate -- [flags]
  --preset <id>                 ${PRESETS.map((p) => p.id).join(' | ')}
  --workload idle|cpu_stress|io_stress   --policy SCHED_FIFO|SCHED_RR|SCHED_OTHER   --priority <1-63>
  --runmask <int>  --mlockall  --period-us <n>  --payload-bytes <n>  --duration-s <n>
  --wake-budget-us <n>  --rtt-budget-us <n>  --max-miss-ratio <x>  --hard-limit-multiplier <x>
  --baseline <run_id|report.json>  --max-regression-pct <n>
  --target <host:port>  --simulate  --server <url>
  --out <file> (default ./jitterbug-report.json)  --json  --timeout-s <n> (default duration_s + 30)
Exit codes: 0 PASS, 1 FAIL, 2 usage/validation, 3 target unreachable, 4 run did not complete, 5 internal error`;

export interface CliArgs {
  body: { preset?: string; config: Record<string, unknown>; gate: Record<string, unknown> };
  baseline: string | null; target: string | null; simulate: boolean; server: string | null; out: string; json: boolean; timeoutS: number | null; help: boolean;
}

const NUM_FLAGS: Record<string, [section: 'config' | 'gate', key: string, kind: 'int' | 'num']> = {
  '--priority': ['config', 'priority', 'int'], '--runmask': ['config', 'runmask', 'int'], '--period-us': ['config', 'period_us', 'int'],
  '--payload-bytes': ['config', 'payload_bytes', 'int'], '--duration-s': ['config', 'duration_s', 'int'],
  '--wake-budget-us': ['gate', 'wake_budget_us', 'num'], '--rtt-budget-us': ['gate', 'rtt_budget_us', 'num'],
  '--max-miss-ratio': ['gate', 'max_miss_ratio', 'num'], '--hard-limit-multiplier': ['gate', 'hard_limit_multiplier', 'num'],
  '--max-regression-pct': ['gate', 'max_regression_pct', 'num'],
};

export function parseArgs(argv: string[]): CliArgs {
  const a: CliArgs = { body: { config: {}, gate: {} }, baseline: null, target: null, simulate: false, server: null, out: './jitterbug-report.json', json: false, timeoutS: null, help: false };
  for (let i = 0; i < argv.length; i++) {
    let flag = argv[i];
    let val: string | undefined;
    const eq = flag.indexOf('=');
    if (flag.startsWith('--') && eq > 0) { val = flag.slice(eq + 1); flag = flag.slice(0, eq); }
    const next = () => {
      if (val !== undefined) return val;
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw usageErr(`${flag} needs a value`);
      return v;
    };
    if (flag in NUM_FLAGS) {
      const [sec, key, kind] = NUM_FLAGS[flag];
      const raw = next();
      const n = Number(raw);
      if (raw.trim() === '' || !Number.isFinite(n) || (kind === 'int' && !Number.isInteger(n)))
        throw usageErr(`${flag} must be ${kind === 'int' ? 'an integer' : 'a number'}`);
      a.body[sec][key] = n;
      continue;
    }
    switch (flag) {
      case '-h': case '--help': a.help = true; break;
      case '--preset': a.body.preset = next(); break;
      case '--workload': a.body.config.workload = next(); break;
      case '--policy': a.body.config.policy = next(); break;
      case '--mlockall': a.body.config.mlockall = true; break;
      case '--baseline': a.baseline = next(); break;
      case '--target': a.target = next(); break;
      case '--simulate': a.simulate = true; break;
      case '--server': a.server = next(); break;
      case '--out': a.out = next(); break;
      case '--json': a.json = true; break;
      case '--timeout-s': { const n = Number(next()); if (!Number.isFinite(n) || n <= 0) throw usageErr('--timeout-s must be a number > 0'); a.timeoutS = n; break; }
      default: throw usageErr(`unknown flag ${flag}`);
    }
  }
  return a;
}

/** Map contract field names back to CLI flags in validation messages (config.priority -> --priority). */
function flagify(msg: string): string {
  const map: Record<string, string> = {};
  for (const [flag, [sec, key]] of Object.entries(NUM_FLAGS)) map[`${sec}.${key}`] = flag;
  Object.assign(map, { 'config.workload': '--workload', 'config.policy': '--policy', preset: '--preset', 'gate.baseline_run_id': '--baseline' });
  return msg.replace(/\b(config|gate)\.[a-z_]+|\bpreset\b/g, (m) => map[m] ?? m);
}

function fmtActual(r: GateRule): string {
  if (r.unit === 'us') return r.actual.toFixed(1);
  return Number.isInteger(r.actual) ? r.actual.toFixed(1) : String(r.actual);
}

export function renderTable(run: Run, targetLabel: string): string {
  const c = run.config;
  const lines = [`jitterbug-gate  target=${targetLabel}  ${c.policy} prio=${c.priority}  workload=${c.workload}  duration=${c.duration_s}s`];
  lines.push('metric  p50      p99      p99.9    max      budget  misses');
  for (const m of ['wake', 'rtt'] as const) {
    const s = run.metrics?.[m];
    if (!s) continue;
    lines.push(`${m.padEnd(8)}${s.p50_us.toFixed(1).padEnd(9)}${s.p99_us.toFixed(1).padEnd(9)}${s.p999_us.toFixed(1).padEnd(9)}${s.max_us.toFixed(1).padEnd(9)}${String(s.budget_us).padEnd(8)}${s.misses} (${(s.miss_ratio * 100).toFixed(2)}%)`);
  }
  for (const r of run.gate?.rules ?? []) lines.push(`  [${r.passed ? 'ok' : 'FAIL'}] ${r.id}: ${fmtActual(r)} <= ${r.limit}`);
  if (run.status === 'completed' && run.gate) lines.push(`GATE: ${run.gate.summary}`);
  else if (run.status === 'aborted') lines.push(`GATE: FAIL: run aborted before completion${run.gate ? ` (${run.gate.summary})` : ''}`);
  else lines.push(`GATE: FAIL: run did not complete (${run.status}${run.error ? `: ${run.error.code} ${run.error.message}` : ''})`);
  return lines.join('\n');
}

function exitFor(run: Run): number {
  if (run.status === 'completed' && run.gate) return run.gate.passed ? EXIT.PASS : EXIT.FAIL;
  return EXIT.INCOMPLETE;
}

/** Load a baseline: run id from DATA_DIR store, or a path to a report JSON (a Run). */
function loadBaseline(spec: string, store: RunStore): Run {
  const byId = store.get(spec);
  if (byId) return byId;
  const p = resolve(spec);
  if (existsSync(p)) {
    try {
      const r = JSON.parse(readFileSync(p, 'utf8')) as Run;
      if (r && typeof r.id === 'string' && r.metrics) return r;
    } catch { /* fall through */ }
    throw usageErr(`--baseline ${spec} is not a valid jitterbug report (Run JSON)`);
  }
  throw usageErr(`unknown baseline '${spec}' (not a run id in ${store.dir} nor a report file)`);
}

function parseTarget(t: string): { host: string; port: number } {
  const m = /^\[?([^\]]+?)\]?(?::(\d+))?$/.exec(t.trim());
  if (!m) throw usageErr(`--target must be host:port`);
  const port = m[2] ? Number(m[2]) : 7700;
  if (!(port > 0 && port < 65536)) throw usageErr('--target port must be 1..65535');
  return { host: m[1], port };
}

async function runInProcess(args: CliArgs, timeoutS: number): Promise<{ run: Run; targetLabel: string }> {
  const cfg = loadConfig();
  const persistent = new RunStore({ dataDir: cfg.dataDir, persist: false });
  persistent.load();
  const mem = new RunStore({ dataDir: cfg.dataDir, persist: false });
  if (args.baseline) {
    const b = loadBaseline(args.baseline, persistent);
    if (b.status !== 'completed') throw usageErr(`baseline '${args.baseline}' is not a completed run (status ${b.status})`);
    mem.save(b);
    args.body.gate.baseline_run_id = b.id;
  }
  let ep: TargetEndpoint;
  let probe: FakeProbe | null = null;
  const live = args.target ?? (!args.simulate && cfg.mode === 'live' && cfg.targetHost ? `${cfg.targetHost}:${cfg.targetPort}` : null);
  if (live && !args.simulate) {
    const t = parseTarget(live);
    ep = { mode: 'live', host: t.host, port: t.port, kind: cfg.targetKind };
  } else {
    probe = new FakeProbe({ host: '127.0.0.1', port: 0 });
    const port = await probe.listen(true);
    ep = { mode: 'simulated', host: '127.0.0.1', port, kind: 'simulated' };
  }
  const manager = new RunManager(mem, () => ep, { log: (lvl, m) => { if (lvl !== 'info') process.stderr.write(`${lvl}: ${m}\n`); } });
  try {
    const finished = new Promise<Run>((res) => manager.once('finished', (r: Run) => res(r)));
    let started: Run;
    try { started = await manager.createRun(args.body); } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === 'TARGET_UNREACHABLE') throw new CliError(EXIT.UNREACHABLE, e.code, `cannot reach the QNX probe at ${ep.host}:${ep.port} (${/\(([^)]*)\)/.exec(e.message)?.[1] ?? 'unreachable'})`);
        if (e.code === 'VALIDATION_FAILED' || e.code === 'BASELINE_NOT_FOUND') throw new CliError(EXIT.USAGE, e.code, flagify(e.message));
      }
      throw e;
    }
    if (!args.json) process.stderr.write(`run ${started.id} started on ${ep.mode === 'simulated' ? 'simulated target (SYNTHETIC data)' : `${ep.host}:${ep.port}`}; ${started.config.duration_s}s...\n`);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((res) => { timer = setTimeout(() => res('timeout'), timeoutS * 1000); });
    const r = await Promise.race([finished, timeout]);
    clearTimeout(timer);
    if (r === 'timeout') {
      try { manager.stopRun(started.id); } catch { /* ignore */ }
      const run = await Promise.race([finished, new Promise<Run>((res) => setTimeout(() => res(manager.getRun(started.id)!), 6000))]);
      run.status = run.status === 'completed' ? 'completed' : run.status;
      if (run.status === 'completed') return { run, targetLabel: ep.mode === 'simulated' ? 'simulated' : `${ep.host}:${ep.port}` };
      run.error = run.error ?? { code: 'TIMEOUT', message: `run did not finish within --timeout-s ${timeoutS}` };
      if (run.status !== 'failed' && run.status !== 'aborted') run.status = 'failed';
      return { run, targetLabel: ep.mode === 'simulated' ? 'simulated' : `${ep.host}:${ep.port}` };
    }
    return { run: r, targetLabel: ep.mode === 'simulated' ? 'simulated' : `${ep.host}:${ep.port}` };
  } finally {
    manager.shutdown();
    if (probe) await probe.close();
  }
}

async function runViaServer(args: CliArgs, timeoutS: number): Promise<{ run: Run; targetLabel: string }> {
  const base = args.server!.replace(/\/+$/, '');
  if (args.target || args.simulate) process.stderr.write('note: --target/--simulate are ignored with --server (the backend decides its target)\n');
  if (args.baseline) {
    let id = args.baseline;
    if (existsSync(resolve(id))) { try { id = JSON.parse(readFileSync(resolve(id), 'utf8')).id; } catch { throw usageErr(`--baseline ${args.baseline} is not a valid report`); } }
    args.body.gate.baseline_run_id = id;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutS * 1000);
  try {
    let res: Response;
    try {
      res = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args.body), signal: ctrl.signal });
    } catch (e) { throw new CliError(EXIT.UNREACHABLE, 'TARGET_UNREACHABLE', `cannot reach the backend at ${base} (${(e as Error).message})`); }
    const body: any = await res.json().catch(() => ({}));
    if (res.status !== 202) {
      const code = body?.error?.code ?? 'INTERNAL', msg = body?.error?.message ?? `HTTP ${res.status}`;
      if (res.status === 422 || code === 'BASELINE_NOT_FOUND') throw new CliError(EXIT.USAGE, code, flagify(msg));
      if (res.status === 503) throw new CliError(EXIT.UNREACHABLE, code, msg);
      if (res.status === 409) throw new CliError(EXIT.INCOMPLETE, code, msg);
      throw new CliError(EXIT.INTERNAL, code, msg);
    }
    const id: string = body.id;
    if (!args.json) process.stderr.write(`run ${id} started via ${base}; ${body.config.duration_s}s...\n`);
    const target = body.target?.kind === 'simulated' ? 'simulated' : `${body.target?.host}:${body.target?.port}`;
    // follow SSE until a terminal event
    let final: Run | null = null;
    try {
      const sse = await fetch(`${base}/api/runs/${id}/stream`, { signal: ctrl.signal, headers: { Accept: 'text/event-stream' } });
      const reader = sse.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      outer: for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(block)?.[1];
          const data = /^data: (.*)$/m.exec(block)?.[1];
          if (ev && data && ['completed', 'aborted', 'failed'].includes(ev)) { final = (JSON.parse(data) as RunEvent).run as Run; break outer; }
        }
      }
      ctrl.abort();
    } catch (e) {
      if (!final) {
        const r = await fetch(`${base}/api/runs/${id}`).then((x) => x.json()).catch(() => null) as Run | null;
        if (r && ['completed', 'aborted', 'failed'].includes(r.status)) final = r;
        else {
          await fetch(`${base}/api/runs/${id}/stop`, { method: 'POST' }).catch(() => {});
          const rr = r ?? (body as Run);
          return { run: { ...rr, status: 'failed', error: { code: 'TIMEOUT', message: `run did not finish within ${timeoutS}s (${(e as Error).message})` } }, targetLabel: target };
        }
      }
    }
    if (!final) throw new CliError(EXIT.INCOMPLETE, 'TARGET_LOST', 'event stream ended without a terminal event');
    return { run: final, targetLabel: target };
  } finally { clearTimeout(timer); }
}

export async function main(argv: string[]): Promise<number> {
  let args: CliArgs;
  try {
    args = parseArgs(argv);
    if (args.help) { process.stdout.write(USAGE + '\n'); return EXIT.PASS; }
    const duration = typeof args.body.config.duration_s === 'number' ? (args.body.config.duration_s as number) : 15;
    const timeoutS = args.timeoutS ?? duration + 30;
    const { run, targetLabel } = args.server ? await runViaServer(args, timeoutS) : await runInProcess(args, timeoutS);
    const out = resolve(args.out);
    try { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(run, null, 2)); } catch (e) { process.stderr.write(`warning: cannot write ${out}: ${(e as Error).message}\n`); }
    if (args.json) process.stdout.write(JSON.stringify(run, null, 2) + '\n');
    else process.stdout.write(`${renderTable(run, targetLabel)}\nreport: ${args.out}  run=${run.id}\n`);
    return exitFor(run);
  } catch (e) {
    if (e instanceof CliError) {
      process.stderr.write(`error ${e.code}: ${e.message}\n`);
      if (e.exitCode === EXIT.USAGE) process.stderr.write(`run with --help for usage\n`);
      return e.exitCode;
    }
    process.stderr.write(`error INTERNAL: ${(e as Error).stack ?? e}\n`);
    return EXIT.INTERNAL;
  }
}

const isMain = (() => {
  try { return process.argv[1] && resolve(process.argv[1]).replace(/\.[jt]s$/, '') === resolve(new URL(import.meta.url).pathname).replace(/\.[jt]s$/, ''); } catch { return false; }
})();
if (isMain) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; setTimeout(() => process.exit(code), 100).unref(); });
}
