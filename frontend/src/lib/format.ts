// Number formatting rules (SPEC section 9): monospace numerals; >= 1000 us shown as ms in "auto" units.
export type UnitMode = "auto" | "us";

const nbsp = "\u00a0";

export function fmtUs(us: number | null | undefined, mode: UnitMode = "auto"): string {
  if (us === null || us === undefined || Number.isNaN(us)) return "—";
  if (mode === "auto" && Math.abs(us) >= 1000) {
    const ms = us / 1000;
    const digits = Math.abs(ms) >= 100 ? 1 : 2;
    return `${ms.toFixed(digits)}${nbsp}ms`;
  }
  return `${us.toFixed(1)}${nbsp}µs`;
}

/** Splits a latency into value + unit so the UI can style them separately. */
export function splitUs(us: number | null | undefined, mode: UnitMode = "auto"): { value: string; unit: string } {
  const s = fmtUs(us, mode);
  const i = s.lastIndexOf(nbsp);
  return i < 0 ? { value: s, unit: "" } : { value: s.slice(0, i), unit: s.slice(i + 1) };
}

export function fmtInt(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Math.round(n).toLocaleString("en-US");
}

export function fmtRatio(r: number | null | undefined): string {
  if (r === null || r === undefined || Number.isNaN(r)) return "—";
  const pct = r * 100;
  if (pct === 0) return "0%";
  if (pct < 0.01) return `${pct.toFixed(4)}%`;
  if (pct < 1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(1)}%`;
}

export function fmtPct(p: number | null | undefined, signed = true): string {
  if (p === null || p === undefined || Number.isNaN(p)) return "—";
  const sign = signed && p > 0 ? "+" : "";
  return `${sign}${p.toFixed(1)}%`;
}

export function fmtSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(2)}${nbsp}s`;
}

/** "x times the budget" e.g. 20.6x */
export function fmtTimes(value: number, budget: number): string {
  if (!budget) return "—";
  const x = value / budget;
  return x >= 10 ? `${x.toFixed(0)}×` : `${x.toFixed(1)}×`;
}

/** Compact bucket label for histogram axes: <5, 5–10, ..., 750–1k, 1k–2k, ≥10k */
export function compactUs(us: number): string {
  if (us >= 1000) return `${us / 1000}k`;
  return String(us);
}
export function bucketLabel(edges: number[], i: number, compact = true): string {
  const f = compact ? compactUs : String;
  if (i === 0) return `<${f(edges[1])}`;
  if (i === edges.length - 1) return `≥${f(edges[i])}`;
  return `${f(edges[i])}–${f(edges[i + 1])}`;
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export const workloadLabel: Record<string, string> = { idle: "Idle", cpu_stress: "CPU stress", io_stress: "I/O stress" };
export const policyShort: Record<string, string> = { SCHED_FIFO: "FIFO", SCHED_RR: "RR", SCHED_OTHER: "OTHER" };

export function fmtConfigValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "on" : "off";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
