import { ApiError, validation } from '../errors.js';
import type { GateConfig, Metric, RunConfig } from '../types.js';
import { METRICS, POLICIES, WORKLOADS } from '../types.js';
import { DEFAULT_CONFIG, DEFAULT_GATE, LIMITS, PRESETS, workloadLabel } from './options.js';
import { clone } from '../util.js';

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

function intIn(v: unknown, field: string, min: number, max: number): number {
  if (!isInt(v) || v < min || v > max) throw validation(field, `${field} must be an integer between ${min} and ${max}`, v);
  return v;
}
function oneOf<T extends string>(v: unknown, field: string, values: readonly T[]): T {
  if (typeof v !== 'string' || !values.includes(v as T)) throw validation(field, `${field} must be one of ${values.join(', ')}`, v);
  return v as T;
}

/** Merge (deep for `stress`) b over a, ignoring undefined. */
function mergeConfig(a: RunConfig, patch: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (k === 'stress' && isObj(v)) out.stress = { ...(a.stress as object), ...v };
    else out[k] = v;
  }
  return out;
}

export function validateRunConfig(c: Record<string, unknown>, prefix = 'config.'): RunConfig {
  const f = (n: string) => prefix + n;
  const workload = oneOf(c.workload, f('workload'), WORKLOADS);
  const policy = oneOf(c.policy, f('policy'), POLICIES);
  const priority = intIn(c.priority, f('priority'), LIMITS.priority.min, LIMITS.priority.max);
  let runmask: number | null = null;
  if (c.runmask !== null && c.runmask !== undefined) runmask = intIn(c.runmask, f('runmask'), 1, 0xffffffff);
  if (typeof c.mlockall !== 'boolean') throw validation(f('mlockall'), `${f('mlockall')} must be a boolean`, c.mlockall);
  const period_us = intIn(c.period_us, f('period_us'), LIMITS.period_us.min, LIMITS.period_us.max);
  const payload_bytes = intIn(c.payload_bytes, f('payload_bytes'), LIMITS.payload_bytes.min, LIMITS.payload_bytes.max);
  const duration_s = intIn(c.duration_s, f('duration_s'), LIMITS.duration_s.min, LIMITS.duration_s.max);
  if (!isObj(c.stress)) throw validation(f('stress'), `${f('stress')} must be an object`, c.stress);
  const s = c.stress;
  let threads: number | null = null;
  if (s.threads !== null && s.threads !== undefined) threads = intIn(s.threads, f('stress.threads'), 1, 256);
  const sp = intIn(s.priority, f('stress.priority'), LIMITS.priority.min, LIMITS.priority.max);
  const spol = oneOf(s.policy, f('stress.policy'), POLICIES);
  if (!Array.isArray(c.measure) || c.measure.length === 0)
    throw validation(f('measure'), `${f('measure')} must be a non-empty array of "wake" | "rtt"`, c.measure);
  const measure: Metric[] = [];
  for (const m of c.measure) {
    const mm = oneOf(m, f('measure'), METRICS);
    if (!measure.includes(mm)) measure.push(mm);
  }
  measure.sort((x, y) => METRICS.indexOf(x) - METRICS.indexOf(y));
  return { workload, policy, priority, runmask, mlockall: c.mlockall, period_us, payload_bytes, duration_s,
    stress: { threads, priority: sp, policy: spol }, measure };
}

/** Validates a (merged) GateConfig. prefix '' for POST /api/runs/:id/gate, 'gate.' for POST /api/runs. */
export function validateGateConfig(g: Record<string, unknown>, prefix = 'gate.'): GateConfig {
  const f = (n: string) => prefix + n;
  const pos = (k: string) => {
    const v = g[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw validation(f(k), `${f(k)} must be a number > 0`, v);
    return v;
  };
  const wake_budget_us = pos('wake_budget_us');
  const rtt_budget_us = pos('rtt_budget_us');
  const mmr = g.max_miss_ratio;
  if (typeof mmr !== 'number' || !Number.isFinite(mmr) || mmr < 0 || mmr > 1)
    throw validation(f('max_miss_ratio'), `${f('max_miss_ratio')} must be a number between 0 and 1`, mmr);
  const hlm = g.hard_limit_multiplier;
  if (typeof hlm !== 'number' || !Number.isFinite(hlm) || hlm < 1)
    throw validation(f('hard_limit_multiplier'), `${f('hard_limit_multiplier')} must be a number >= 1`, hlm);
  const b = g.baseline_run_id;
  if (b !== null && b !== undefined && typeof b !== 'string')
    throw validation(f('baseline_run_id'), `${f('baseline_run_id')} must be a run id string or null`, b);
  const mrp = g.max_regression_pct;
  if (typeof mrp !== 'number' || !Number.isFinite(mrp) || mrp < 0)
    throw validation(f('max_regression_pct'), `${f('max_regression_pct')} must be a number >= 0`, mrp);
  return { wake_budget_us, rtt_budget_us, max_miss_ratio: mmr, hard_limit_multiplier: hlm,
    baseline_run_id: (b as string | null | undefined) ?? null, max_regression_pct: mrp };
}

export interface ResolvedRunRequest { label: string; preset: string | null; config: RunConfig; gate: GateConfig }

/** POST /api/runs body: defaults <- preset.config_patch <- config; defaults.gate <- gate. */
export function resolveRunRequest(body: unknown): ResolvedRunRequest {
  const b = isObj(body) ? body : {};
  if (body !== undefined && body !== null && !isObj(body)) throw validation('body', 'request body must be a JSON object');
  let presetId: string | null = null;
  let patch: Record<string, unknown> = {};
  let presetLabel = 'Custom';
  if (b.preset !== undefined && b.preset !== null) {
    const p = PRESETS.find((x) => x.id === b.preset);
    if (!p) throw validation('preset', `preset must be one of ${PRESETS.map((x) => x.id).join(', ')}`, b.preset);
    presetId = p.id; patch = p.config_patch as Record<string, unknown>; presetLabel = p.label;
  }
  if (b.config !== undefined && b.config !== null && !isObj(b.config)) throw validation('config', 'config must be an object', b.config);
  if (b.gate !== undefined && b.gate !== null && !isObj(b.gate)) throw validation('gate', 'gate must be an object', b.gate);
  const merged = mergeConfig(mergeConfig(clone(DEFAULT_CONFIG), patch) as unknown as RunConfig, (b.config as Record<string, unknown>) ?? {});
  const config = validateRunConfig(merged);
  const gateIn = { ...DEFAULT_GATE, ...stripUndef((b.gate as Record<string, unknown>) ?? {}) };
  const gate = validateGateConfig(gateIn, 'gate.');
  let label: string;
  if (b.label !== undefined && b.label !== null) {
    if (typeof b.label !== 'string' || b.label.trim() === '' || b.label.length > 120)
      throw validation('label', 'label must be a non-empty string of at most 120 characters', b.label);
    label = b.label.trim();
  } else label = `${presetLabel} · ${workloadLabel(config.workload)}`;
  return { label, preset: presetId, config, gate };
}

export function stripUndef(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out;
}

export function assertObjectBody(body: unknown): Record<string, unknown> {
  if (body === undefined || body === null) return {};
  if (!isObj(body)) throw new ApiError('VALIDATION_FAILED', 'request body must be a JSON object', { field: 'body' });
  return body;
}
