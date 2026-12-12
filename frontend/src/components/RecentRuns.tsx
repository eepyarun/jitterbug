"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { getApi } from "@/lib/api";
import { fmtTime, workloadLabel } from "@/lib/format";
import type { RunSummary } from "@/lib/types";
import { Us } from "./Format";
import { cx } from "./ui";

/** Idle dashboard: the bench log of earlier runs, so the first screen shows real measurements instead of empty space. */
export function RecentRuns() {
  const [items, setItems] = useState<RunSummary[] | null>(null);
  useEffect(() => {
    let on = true;
    getApi().listRuns({ limit: 8 }).then((l) => { if (on) setItems(l.items); }).catch(() => { if (on) setItems([]); });
    return () => { on = false; };
  }, []);
  if (!items || items.length === 0) return null;
  return (
    <section className="panel" data-testid="recent-runs">
      <header className="flex min-h-[2.75rem] items-baseline justify-between gap-3 pb-2 pt-3">
        <div className="panel-title">Recent runs <span className="num ml-1 text-[0.8rem] font-normal text-fg-dim">· {items.length}</span></div>
        <Link href="/runs" className="text-[0.82rem] text-fg-muted hover:text-fg hover:underline">All runs and compare</Link>
      </header>
      <table className="w-full text-[0.88rem]">
        <thead>
          <tr className="border-b border-ink-600 text-left text-[0.78rem] text-fg-muted">
            <th className="py-2 pr-3 font-medium">Run</th>
            <th className="px-3 py-2 font-medium">Workload</th>
            <th className="px-3 py-2 font-medium">Policy / prio</th>
            <th className="px-3 py-2 font-medium">Gate</th>
            <th className="px-3 py-2 text-right font-medium">Wake p99.9</th>
            <th className="py-2 pl-3 text-right font-medium">RTT p99.9</th>
          </tr>
        </thead>
        <tbody>
          {items.map((r) => (
            <tr key={r.id} className="border-b border-ink-700 hover:bg-ink-900">
              <td className="py-2 pr-3">
                <Link href={`/runs/${r.id}`} className="font-medium text-fg hover:underline">{r.label}</Link>
                <div className="num text-[0.74rem] text-fg-dim">{r.id} · {fmtTime(r.created_at)}</div>
              </td>
              <td className="px-3 py-2 text-fg-muted">{workloadLabel[r.config.workload]}</td>
              <td className="num px-3 py-2 text-fg">{r.config.policy.replace("SCHED_", "")} @ {r.config.priority}{r.config.mlockall ? <span className="text-fg-dim"> · mlock</span> : null}</td>
              <td className="px-3 py-2">
                {r.gate_passed === null ? <span className="num text-[0.78rem] text-fg-dim">{r.status}</span> : (
                  <span className={cx("num inline-flex items-center gap-1.5 text-[0.78rem] font-semibold tracking-[0.06em]", r.gate_passed ? "text-pass" : "text-fail")}>
                    <span aria-hidden className={cx("h-2 w-2", r.gate_passed ? "bg-pass" : "bg-fail")} />
                    {r.gate_passed ? "PASS" : `FAIL · ${r.gate_failed_rules}`}
                  </span>
                )}
              </td>
              <td className="px-3 py-2 text-right font-medium text-fg"><Us value={r.headline.wake_p999_us} /></td>
              <td className="py-2 pl-3 text-right font-medium text-fg"><Us value={r.headline.rtt_p999_us} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
