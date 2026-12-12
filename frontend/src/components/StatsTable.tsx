"use client";
import { fmtInt, fmtRatio } from "@/lib/format";
import type { Metric, MetricStats } from "@/lib/types";
import { Us } from "./Format";
import { cx, Panel, Skeleton, SyntheticChip } from "./ui";

type Row = { key: string; label: string; get: (s: MetricStats) => number; latency?: boolean; hint?: string };
const ROWS: Row[] = [
  { key: "p50", label: "p50", get: (s) => s.p50_us, latency: true },
  { key: "p90", label: "p90", get: (s) => s.p90_us, latency: true },
  { key: "p99", label: "p99", get: (s) => s.p99_us, latency: true },
  { key: "p999", label: "p99.9", get: (s) => s.p999_us, latency: true, hint: "the gate's tail percentile" },
  { key: "max", label: "max", get: (s) => s.max_us, latency: true },
  { key: "mean", label: "mean", get: (s) => s.mean_us, latency: true },
  { key: "stddev", label: "stddev", get: (s) => s.stddev_us },
  { key: "jitter", label: "jitter (p99.9 − p50)", get: (s) => s.jitter_p999_us },
];

export function StatsTable({ metrics, measured, synthetic, live }: { metrics: { wake?: MetricStats; rtt?: MetricStats } | null; measured: Metric[]; synthetic?: boolean; live?: boolean }) {
  const cols = measured.filter((m) => metrics?.[m] || !metrics);
  return (
    <Panel testId="stats-table" title={<>Percentile stats <SyntheticChip show={!!synthetic} /></>} right={live ? <span className="text-[0.78rem] text-fg-dim">partial, updates every 1 s</span> : null} bodyClass="!pt-0">
      {!metrics ? (
        <div className="space-y-3 py-3">{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-6 w-full" />)}</div>
      ) : (
        <table className="w-full text-[0.9rem]">
          <thead>
            <tr className="border-b border-ink-600 text-left text-[0.78rem] text-fg-muted">
              <th className="py-2 pr-3 font-medium">Statistic</th>
              {cols.map((m) => (
                <th key={m} className="py-2 pl-3 text-right font-medium">{m === "wake" ? "Wake-up" : "MsgSend RTT"}</th>
              ))}
            </tr>
          </thead>
          <tbody className="num">
            <tr className="border-b border-ink-700 text-fg-muted">
              <td className="py-1.5 pr-3">budget</td>
              {cols.map((m) => <td key={m} className="py-1.5 pl-3 text-right"><Us value={metrics[m]?.budget_us} /></td>)}
            </tr>
            {ROWS.map((r) => (
              <tr key={r.key} className={cx("border-b border-ink-700", r.key === "p999" && "bg-ink-900")}>
                <td className={cx("py-1.5 pr-3", r.key === "p999" ? "font-semibold text-fg" : "text-fg-muted")}>
                  {r.label}{r.hint && <span className="ml-2 text-[0.72rem] font-normal text-fg-dim">{r.hint}</span>}
                </td>
                {cols.map((m) => {
                  const s = metrics[m];
                  const v = s ? r.get(s) : NaN;
                  const over = !!s && r.latency && v > s.budget_us;
                  return (
                    <td key={m} className={cx("py-1.5 pl-3 text-right", over ? "font-medium text-fail" : "text-fg", r.key === "p999" && "text-[1.05rem] font-semibold")} data-testid={`stat-${m}-${r.key}`} data-us={Number.isNaN(v) ? undefined : v}>
                      <Us value={Number.isNaN(v) ? null : v} />
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <td className="border-t border-ink-600 py-2 pr-3 font-semibold text-fg">deadline misses</td>
              {cols.map((m) => {
                const s = metrics[m];
                return (
                  <td key={m} className={cx("border-t border-ink-600 py-2 pl-3 text-right font-semibold", s && s.misses > 0 ? "text-fail" : "text-fg")} data-testid={`stat-${m}-misses`} data-misses={s?.misses}>
                    {fmtInt(s?.misses)} <span className="whitespace-nowrap text-[0.8rem] font-medium text-fg-muted">({fmtRatio(s?.miss_ratio)}{s && s.longest_miss_streak > 0 ? ` · streak ${s.longest_miss_streak}` : ""})</span>
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      )}
    </Panel>
  );
}
