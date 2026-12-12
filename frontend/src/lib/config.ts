import type { Options, Preset, RunConfig, RunConfigPatch } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep merge (objects merge, arrays/scalars replace). Used for defaults <- preset <- config and config_patch. */
export function deepMerge<T>(base: T, ...patches: unknown[]): T {
  let out: unknown = structuredCloneSafe(base);
  for (const p of patches) {
    if (!isObj(p)) continue;
    out = mergeTwo(out as Obj, p);
  }
  return out as T;
}
function mergeTwo(a: Obj, b: Obj): Obj {
  const out: Obj = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(a[k]) ? mergeTwo(a[k] as Obj, v) : structuredCloneSafe(v);
  }
  return out;
}
function structuredCloneSafe<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

export function applyPatch(config: RunConfig, patch: RunConfigPatch): RunConfig {
  return deepMerge(config, patch);
}

/** Returns the preset whose config_patch is fully satisfied by config, preferring the most specific one. */
export function matchPreset(config: RunConfig, presets: Preset[]): Preset | null {
  const matches = presets.filter((p) =>
    Object.entries(p.config_patch).every(([k, v]) => JSON.stringify((config as unknown as Obj)[k]) === JSON.stringify(v)),
  );
  matches.sort((a, b) => Object.keys(b.config_patch).length - Object.keys(a.config_patch).length);
  return matches[0] ?? null;
}

export function defaultLabel(options: Options, presetId: string | null, workload: string): string {
  const p = options.presets.find((x) => x.id === presetId);
  const w = options.workloads.find((x) => x.id === workload);
  return `${p ? shortPresetLabel(p) : "Custom"} · ${w?.label ?? workload}`;
}

export function shortPresetLabel(p: Preset): string {
  return p.label;
}

export function isPatchEmpty(patch: RunConfigPatch | null | undefined): boolean {
  return !patch || Object.keys(patch).length === 0;
}

export function describeConfig(c: RunConfig): string {
  const pol = c.policy.replace("SCHED_", "");
  const parts = [`${pol}@${c.priority}`];
  if (c.mlockall) parts.push("mlockall");
  if (c.runmask !== null) parts.push(`mask 0x${c.runmask.toString(16)}`);
  return parts.join(" · ");
}
