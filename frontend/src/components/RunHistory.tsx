"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { getApi } from "@/lib/api";
import { ApiError } from "@/lib/api-types";
import { fmtTime, workloadLabel } from "@/lib/format";
import type { RunList, RunSummary } from "@/lib/types";
import { ACTIVE_STATUSES } from "@/lib/types";
import { Us } from "./Format";
import { BugMark } from "./BugMark";
import { cx, EmptyState, ErrorBox, Panel, Skeleton, Spinner } from "./ui";

function SmallGate({ r }: { r: RunSummary }) {
  if (r.gate_passed === null) return <span className="num text-[0.78rem] text-fg-dim">{ACTIVE_STATUSES.includes(r.status) ? r.status : "no gate"}</span>;
  return (
    <span data-testid="history-gate" data-passed={String(r.gate_passed)} className={cx("num inline-flex items-center gap-1.5 text-[0.78rem] font-semibold tracking-[0.06em]", r.gate_passed ? "text-pass" : "text-fail")}>
      <span aria-hidden className={cx("h-2 w-2", r.gate_passed ? "bg-pass" : "bg-fail")} />
      {r.gate_passed ? "PASS" : `FAIL · ${r.gate_failed_rules}`}
    </span>
  );
}

export function RunHistory() {
  const router = useRouter();
  const [state, setState] = useState<{ status: "loading" | "ok" | "error"; data?: RunList; error?: string; code?: string }>({ status: "loading" });
  const [selected, setSelected] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState((s) => ({ ...s, status: "loading" }));
    try {
      const data = await getApi().listRuns({ limit: 100 });
      setState({ status: "ok", data });
    } catch (e) {
      setState({ status: "error", error: e instanceof Error ? e.message : String(e), code: e instanceof ApiError ? e.code : undefined });
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id].slice(-2)));

  const compare = () => {
    if (selected.length !== 2 || !state.data) return;
    const byId = new Map(state.data.items.map((r) => [r.id, r]));
    const [x, y] = selected.map((id) => byId.get(id)!);
    const [a, b] = x.created_at <= y.created_at ? [x, y] : [y, x]; // A = older, B = newer
    router.push(`/compare?a=${a.id}&b=${b.id}`);
  };

  const del = async (id: string) => {
    setDeleting(id);
    setRowError(null);
    try {
      await getApi().deleteRun(id);
      setSelected((s) => s.filter((x) => x !== id));
      await load();
    } catch (e) {
      setRowError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeleting(null);
    }
  };

  const items = state.data?.items ?? [];
  const canCompare = selected.length === 2;
  return (
    <Panel
      testId="history"
      title={<>Run history {state.data && <span className="num normal-case tracking-normal text-fg-dim">· {state.data.total} runs</span>}</>}
      right={
        <>
          <span className="text-[0.82rem] text-fg-dim">{selected.length}/2 selected</span>
          <button data-testid="history-compare-button" className={canCompare ? "btn-accent-outline" : "btn-secondary"} disabled={!canCompare} onClick={compare} title={canCompare ? undefined : "Select two runs to compare"}>
            Compare
          </button>
        </>
      }
      bodyClass="!pt-0"
    >
      {rowError && <div className="p-4"><ErrorBox compact message={rowError} testId="history-row-error" /></div>}
      {state.status === "error" && <div className="p-5"><ErrorBox message={state.error!} code={state.code} onRetry={load} testId="history-error" /></div>}
      {state.status === "loading" && !state.data && (
        <div className="space-y-3 p-5" data-testid="history-loading">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
      )}
      {state.status !== "error" && state.data && items.length === 0 && (
        <div className="p-6">
          <EmptyState testId="history-empty" title="No bugs caught yet. Start a run." icon={<BugMark size={40} />} hint={<>Start a run from the <Link className="text-fg underline" href="/">dashboard</Link>; every finished run lands here so you can compare two of them.</>} />
        </div>
      )}
      {items.length > 0 && (
        <table className="w-full text-[0.9rem]" data-testid="history-table">
          <thead>
            <tr className="border-b border-ink-600 text-left text-[0.78rem] text-fg-muted">
              <th className="w-10 py-2.5 pr-3" />
              <th className="px-3 py-2.5 font-medium">Run</th>
              <th className="px-3 py-2.5 font-medium">Workload</th>
              <th className="px-3 py-2.5 font-medium">Policy / prio</th>
              <th className="px-3 py-2.5 font-medium">Gate</th>
              <th className="px-3 py-2.5 text-right font-medium">Wake p99.9</th>
              <th className="px-3 py-2.5 text-right font-medium">RTT p99.9</th>
              <th className="px-3 py-2.5 font-medium">Time</th>
              <th className="w-12 py-2.5 pl-3" />
            </tr>
          </thead>
          <tbody>
            {items.map((r) => {
              const sel = selected.includes(r.id);
              const active = ACTIVE_STATUSES.includes(r.status);
              return (
                <tr key={r.id} data-testid="history-row" data-run-id={r.id} className={cx("border-b border-ink-700 transition", sel ? "bg-ink-800/70" : "hover:bg-ink-900")}>
                  <td className="py-2.5 pr-3">
                    <input type="checkbox" aria-label={`Select ${r.label}`} data-testid="history-select" data-run-id={r.id} className="h-4 w-4 accent-[#eceae3]" checked={sel} disabled={active} onChange={() => toggle(r.id)} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Link href={`/runs/${r.id}`} className="font-medium text-fg hover:underline" data-testid="history-link">{r.label}</Link>
                    <div className="num text-[0.75rem] text-fg-dim">{r.id} · {r.source}{r.status !== "completed" ? ` · ${r.status}` : ""}</div>
                  </td>
                  <td className="px-3 py-2.5 text-fg-muted">{workloadLabel[r.config.workload]}</td>
                  <td className="num px-3 py-2.5 text-fg">{r.config.policy.replace("SCHED_", "")} @ {r.config.priority}{r.config.mlockall ? <span className="text-fg-dim"> · mlock</span> : null}</td>
                  <td className="px-3 py-2.5"><SmallGate r={r} /></td>
                  <td className="px-3 py-2.5 text-right font-medium text-fg"><Us value={r.headline.wake_p999_us} /></td>
                  <td className="px-3 py-2.5 text-right font-medium text-fg"><Us value={r.headline.rtt_p999_us} /></td>
                  <td className="num px-3 py-3 text-[0.85rem] text-fg-muted">{fmtTime(r.created_at)}</td>
                  <td className="px-3 py-2.5 text-right">
                    <button data-testid="history-delete" title={active ? "Stop the run first" : "Delete run"} aria-label={`Delete ${r.label}`} className="px-2 py-1 text-[0.8rem] text-fg-dim hover:text-fail disabled:opacity-30" disabled={active || deleting === r.id} onClick={() => void del(r.id)}>
                      {deleting === r.id ? <Spinner /> : "Delete"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
