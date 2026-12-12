"use client";
import { describeConfig } from "@/lib/config";
import { fmtInt, workloadLabel } from "@/lib/format";
import type { LiveState } from "@/lib/live";
import type { Metric, RunStatus } from "@/lib/types";
import { cx, Spinner } from "./ui";

const statusTone: Record<RunStatus, string> = {
  queued: "text-fg-muted",
  starting: "text-fg",
  running: "text-fg",
  stopping: "text-warn",
  completed: "text-fg-muted",
  aborted: "text-warn",
  failed: "text-fail",
};
const statusDot: Record<RunStatus, string> = {
  queued: "border border-fg-dim",
  starting: "bg-fg animate-pulseDot",
  running: "bg-fg animate-pulseDot",
  stopping: "bg-warn",
  completed: "bg-fg-dim",
  aborted: "bg-warn",
  failed: "bg-fail",
};

/** Run header styled as a record strip: identity and progress on the left, counters in ruled columns on the right. */
export function LiveStatus({ live, streamError, verdict }: { live: LiveState; streamError: string | null; verdict?: React.ReactNode }) {
  const { run, cumulative, statusMessage } = live;
  const pct = Math.max(0, Math.min(100, run.progress.pct));
  const active = ["queued", "starting", "running", "stopping"].includes(run.status);
  const counter = (m: Metric) => {
    const c = cumulative[m];
    const misses = c?.misses ?? 0;
    return (
      <div className="min-w-[8.5rem] border-l border-ink-700 px-5 py-3">
        <div className="text-[0.78rem] font-medium text-fg-muted">{m === "wake" ? "Wake misses" : "RTT misses"}</div>
        <div data-testid={`miss-counter-${m}`} data-value={misses} className={cx("num mt-0.5 text-[1.85rem] font-medium leading-none tracking-[-0.01em]", misses > 0 ? "text-fail" : "text-fg")}>
          {c ? fmtInt(misses) : "—"}
        </div>
        <div className="num mt-1 text-[0.74rem] text-fg-dim">over {m === "wake" ? run.gate_config.wake_budget_us : run.gate_config.rtt_budget_us} µs</div>
      </div>
    );
  };
  return (
    <div className="border-y border-ink-600" data-run-id={run.id}>
      <div className="flex flex-wrap items-stretch">
        <div className="flex min-w-[22rem] flex-1 flex-col justify-center py-3.5 pr-6">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span data-testid="live-status" data-status={run.status} className={cx("inline-flex items-center gap-2 text-[0.8rem] font-semibold uppercase tracking-[0.08em]", statusTone[run.status])}>
              {run.status === "stopping" ? <Spinner className="h-2.5 w-2.5" /> : <span className={cx("h-2 w-2", statusDot[run.status])} />}
              {run.status}
            </span>
            <span aria-hidden className="text-ink-500">/</span>
            <span className="num text-[0.8rem] text-fg-dim">{run.id}</span>
            {run.samples.dropped > 0 && (
              <span data-testid="dropped-badge" className="chip border-warn/60 text-warn" title="Samples the target could not send (ring buffer overflow)">
                {fmtInt(run.samples.dropped)} dropped
              </span>
            )}
          </div>
          <h2 className="mt-1 text-[1.55rem] font-semibold leading-tight tracking-[-0.015em] text-fg" data-testid="run-label" title={run.label}>{run.label}</h2>
          <div className="num mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8rem] text-fg-muted" data-testid="run-config">
            <span>{workloadLabel[run.config.workload]}</span>
            <span aria-hidden className="text-ink-500">·</span>
            <span className="text-fg" data-testid="run-config-sched">{run.config.policy} · prio {run.config.priority}</span>
            {describeConfig(run.config).split(" · ").slice(1).map((p) => <span key={p}><span aria-hidden className="mr-2 text-ink-500">·</span>{p}</span>)}
            <span aria-hidden className="text-ink-500">·</span>
            <span>period {run.config.period_us} µs</span>
          </div>
        </div>
        <div className="flex items-stretch">
          <div className="flex flex-col justify-center border-l border-ink-700 px-5 py-3">
            <div className="text-[0.78rem] font-medium text-fg-muted">Samples</div>
            <div data-testid="sample-counter" data-value={run.samples.wake + run.samples.rtt} className="num mt-0.5 text-[1.85rem] font-medium leading-none tracking-[-0.01em] text-fg">
              {fmtInt(run.samples.wake + run.samples.rtt)}
            </div>
            <div className="num mt-1 text-[0.74rem] text-fg-dim">{fmtInt(run.samples.wake)} wake · {fmtInt(run.samples.rtt)} rtt</div>
          </div>
          {run.config.measure.includes("wake") && counter("wake")}
          {run.config.measure.includes("rtt") && counter("rtt")}
          {verdict && <div className="flex items-center border-l border-ink-700 pl-5">{verdict}</div>}
        </div>
      </div>
      <div className="border-t border-ink-700 py-2.5">
        <div className="mb-1.5 flex justify-between gap-4 text-[0.8rem] text-fg-muted">
          <span className="truncate">{run.error?.message ?? statusMessage ?? (run.status === "completed" ? "Run complete" : "Waiting for probe…")}</span>
          <span className="num shrink-0 text-fg">{run.progress.elapsed_s.toFixed(1)} / {run.progress.duration_s} s <span className="ml-2 text-fg-muted">{pct.toFixed(0)}%</span></span>
        </div>
        <div className="relative h-[6px] bg-ink-800" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} data-testid="run-progress" data-value={pct}>
          <div
            className={cx("h-full transition-[width] duration-300 ease-linear", run.status === "completed" ? (run.gate?.passed === false ? "bg-fail" : "bg-pass") : run.status === "aborted" || run.status === "stopping" ? "bg-warn" : run.status === "failed" ? "bg-fail" : "bg-fg")}
            style={{ width: `${pct}%` }}
          />
          {[25, 50, 75].map((t) => <span key={t} aria-hidden className="absolute -top-[3px] h-[12px] w-px bg-ink-600" style={{ left: `${t}%` }} />)}
        </div>
        {streamError && active && <div className="mt-2 text-[0.8rem] text-warn" data-testid="stream-error">{streamError}</div>}
      </div>
    </div>
  );
}
