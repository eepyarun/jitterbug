"use client";
import { fmtTimes } from "@/lib/format";
import type { GateConfig, Spike } from "@/lib/types";
import { Us } from "./Format";
import { cx, Panel, Skeleton, SyntheticChip } from "./ui";

const metricName = { wake: "Wake-up latency", rtt: "MsgSend round trip" } as const;

export function WorstCaseCard({ spikes, gate, loading, synthetic, live }: { spikes: Spike[]; gate: GateConfig; loading?: boolean; synthetic?: boolean; live?: boolean }) {
  const top = spikes[0];
  const budgetOf = (s: Spike) => (s.metric === "wake" ? gate.wake_budget_us : gate.rtt_budget_us);
  const over = top ? top.latency_us > budgetOf(top) : false;
  const worst = top?.latency_us ?? 0;
  return (
    <Panel testId="worst-case-card" title={<>Worst case <SyntheticChip show={!!synthetic} /></>} className="h-full"
      right={live && top ? <span className="text-[0.76rem] text-fg-dim">updates live</span> : null}>
      {!top ? (
        loading ? (
          <div className="space-y-3 pt-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-14 w-48" /><Skeleton className="h-4 w-56" /><Skeleton className="h-24 w-full" /></div>
        ) : (
          <div className="flex h-full min-h-[12rem] flex-col items-center justify-center text-center text-[0.9rem] text-fg-dim" data-empty="true">
            <div>No samples yet. The biggest spike of the run shows up here.</div>
          </div>
        )
      ) : (
        <div data-metric={top.metric} data-latency-us={top.latency_us} className="pt-2">
          <div className="flex items-baseline justify-between gap-3">
            <div className="text-[0.82rem] font-medium text-fg-muted">{metricName[top.metric]}</div>
            <div className={cx("num text-[0.76rem] font-semibold tracking-[0.06em]", over ? "text-fail" : "text-pass")}>{over ? "OVER BUDGET" : "WITHIN BUDGET"}</div>
          </div>
          <div className={cx("num mt-1 text-[3rem] font-medium leading-none tracking-[-0.03em]", over ? "text-fail" : "text-fg")}>
            <Us value={top.latency_us} testId="worst-case-value" unitClass="!text-[0.4em]" />
          </div>
          <div className="num mt-2.5 text-[0.88rem] text-fg-muted">
            <span className={cx("font-medium", over ? "text-fail" : "text-fg")}>{fmtTimes(top.latency_us, budgetOf(top))}</span> the{" "}
            <Us value={budgetOf(top)} /> budget · at <span className="text-fg">t = {(top.t_ms / 1000).toFixed(2)} s</span>
            <span className="text-fg-dim"> (sample #{top.index.toLocaleString("en-US")})</span>
          </div>
          <div className="mt-5 flex items-baseline justify-between border-b border-ink-600 pb-1.5 text-[0.78rem] text-fg-muted">
            <span>Top spikes</span><span>latency</span>
          </div>
          <ol className="mt-1.5 space-y-1" data-testid="worst-case-top5">
            {spikes.slice(0, 5).map((s) => {
              const o = s.latency_us > budgetOf(s);
              const b = budgetOf(s);
              return (
                <li key={`${s.metric}-${s.index}`} className="grid grid-cols-[1.6rem_2.6rem_1fr_5.6rem] items-center gap-2 text-[0.84rem]">
                  <span className="num text-fg-dim">#{s.rank}</span>
                  <span className="num text-[0.78rem] text-fg-muted">{s.metric}</span>
                  <span className="relative h-[7px] bg-ink-800">
                    <span className={cx("block h-full transition-[width] duration-300", o ? "bg-fail/85" : "bg-data")} style={{ width: `${(s.latency_us / worst) * 100}%` }} />
                    {b < worst && <span aria-hidden className="absolute -top-[2px] h-[11px] w-px bg-fg-muted" style={{ left: `${(b / worst) * 100}%` }} title="budget" />}
                  </span>
                  <Us value={s.latency_us} className={cx("text-right", o ? "text-fg" : "text-fg-muted")} />
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </Panel>
  );
}
