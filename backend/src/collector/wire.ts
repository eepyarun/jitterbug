// Target <-> host wire protocol v1 (API_CONTRACT section 6).
import type { Metric, RunConfig } from '../types.js';

export const PROTO_VERSION = 1;

export interface HelloMsg { type: 'hello'; proto: number; probe_version: string; os: string; os_release: string; arch: string;
  hostname: string; cpus: number; cycles_per_sec: number; clock_res_ns: number; prio_min: number; prio_max: number }
export interface StartedMsg { type: 'started'; run: string; t0_ns: number; stress_pids: number[]; echo_pid: number }
export interface BatchMsg { type: 'batch'; run: string; metric: Metric; seq: number; first_index: number; period_ns: number; lat_ns: number[] }
export interface HeartbeatMsg { type: 'heartbeat'; run: string; t_ns: number; emitted: { wake: number; rtt: number }; dropped: number }
export interface DoneMsg { type: 'done'; run: string; reason: 'completed' | 'stopped'; emitted: { wake: number; rtt: number }; dropped: number; duration_ns: number }
export interface ErrorMsg { type: 'error'; run: string | null; code: string; message: string }
export interface PongMsg { type: 'pong'; t_ns: number }
export type TargetMsg = HelloMsg | StartedMsg | BatchMsg | HeartbeatMsg | DoneMsg | ErrorMsg | PongMsg;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';

export class WireParseError extends Error {}

/** Parse and type-check one NDJSON line from the target. Throws WireParseError on malformed input. */
export function parseTargetLine(line: string): TargetMsg {
  let o: any;
  try { o = JSON.parse(line); } catch { throw new WireParseError(`invalid JSON: ${line.slice(0, 120)}`); }
  if (!o || typeof o !== 'object' || !isStr(o.type)) throw new WireParseError('message without "type"');
  const need = (cond: boolean, what: string) => { if (!cond) throw new WireParseError(`bad ${o.type} message: ${what}`); };
  switch (o.type) {
    case 'hello':
      need(isNum(o.proto), 'proto'); need(isStr(o.os) && isStr(o.os_release) && isStr(o.arch) && isStr(o.hostname), 'uname fields');
      need(isNum(o.cpus), 'cpus');
      o.probe_version = isStr(o.probe_version) ? o.probe_version : 'unknown';
      o.cycles_per_sec = isNum(o.cycles_per_sec) ? o.cycles_per_sec : 0;
      o.clock_res_ns = isNum(o.clock_res_ns) ? o.clock_res_ns : 0;
      o.prio_min = isNum(o.prio_min) ? o.prio_min : 1; o.prio_max = isNum(o.prio_max) ? o.prio_max : 63;
      return o as HelloMsg;
    case 'started':
      need(isStr(o.run) && isNum(o.t0_ns), 'run/t0_ns');
      o.stress_pids = Array.isArray(o.stress_pids) ? o.stress_pids : []; o.echo_pid = isNum(o.echo_pid) ? o.echo_pid : 0;
      return o as StartedMsg;
    case 'batch':
      need(isStr(o.run) && (o.metric === 'wake' || o.metric === 'rtt'), 'run/metric');
      need(isNum(o.first_index) && isNum(o.period_ns) && Array.isArray(o.lat_ns), 'first_index/period_ns/lat_ns');
      need(o.lat_ns.every(isNum), 'lat_ns values');
      o.seq = isNum(o.seq) ? o.seq : 0;
      return o as BatchMsg;
    case 'heartbeat':
      need(isStr(o.run), 'run');
      o.emitted = o.emitted ?? { wake: 0, rtt: 0 }; o.dropped = isNum(o.dropped) ? o.dropped : 0; o.t_ns = isNum(o.t_ns) ? o.t_ns : 0;
      return o as HeartbeatMsg;
    case 'done':
      need(isStr(o.run) && (o.reason === 'completed' || o.reason === 'stopped'), 'run/reason');
      o.emitted = o.emitted ?? { wake: 0, rtt: 0 }; o.dropped = isNum(o.dropped) ? o.dropped : 0; o.duration_ns = isNum(o.duration_ns) ? o.duration_ns : 0;
      return o as DoneMsg;
    case 'error':
      need(isStr(o.code), 'code');
      o.run = isStr(o.run) ? o.run : null; o.message = isStr(o.message) ? o.message : o.code;
      return o as ErrorMsg;
    case 'pong':
      return { type: 'pong', t_ns: isNum(o.t_ns) ? o.t_ns : 0 };
    default:
      throw new WireParseError(`unknown message type "${o.type}"`);
  }
}

/** Host -> target START command line (no trailing newline). */
export function startCommand(runId: string, c: RunConfig): string {
  return [
    'START', `run=${runId}`, `workload=${c.workload}`, `policy=${c.policy}`, `priority=${c.priority}`,
    `runmask=${c.runmask === null ? 'none' : c.runmask}`, `mlockall=${c.mlockall ? 1 : 0}`, `period_us=${c.period_us}`,
    `payload_bytes=${c.payload_bytes}`, `duration_s=${c.duration_s}`, `stress_threads=${c.stress.threads ?? 0}`,
    `stress_priority=${c.stress.priority}`, `stress_policy=${c.stress.policy}`, `measure=${c.measure.join(',')}`,
  ].join(' ');
}

/** Parse a host -> target command line: VERB key=value ... */
export function parseCommand(line: string): { verb: string; args: Record<string, string> } {
  const parts = line.trim().split(/\s+/).filter(Boolean);
  const verb = (parts.shift() ?? '').toUpperCase();
  const args: Record<string, string> = {};
  for (const p of parts) { const i = p.indexOf('='); if (i > 0) args[p.slice(0, i)] = p.slice(i + 1); }
  return { verb, args };
}

/** Incremental newline splitter. */
export class LineSplitter {
  private buf = '';
  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, '');
      this.buf = this.buf.slice(i + 1);
      if (line.trim()) out.push(line);
    }
    if (this.buf.length > 16 * 1024 * 1024) throw new WireParseError('line too long');
    return out;
  }
}
