"use client";
import { USE_MOCK } from "@/lib/api";
import type { Metric, Run } from "@/lib/types";
import { Us } from "./Format";
import { GateRulesTable } from "./Gate";
import { HistogramChart } from "./HistogramChart";
import { StatsTable } from "./StatsTable";
import { TimelineChart } from "./TimelineChart";
import { WorstCaseCard } from "./WorstCaseCard";
import { SyntheticChip } from "./ui";

const EMPTY_HIST = (edges: number[]) => ({ edges_us: edges, counts: edges.map(() => 0) });
const EDGES = [0, 5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 2000, 5000, 10000];

export function isSynthetic(run: Run): boolean {
  return USE_MOCK || run.target.kind === "simulated";
}

/** The result panels for one run: histograms, timeline, worst case, stats, gate rules. Used live and read-only. */
export function RunResults({ run, live = false }: { run: Run; live?: boolean }) {
  const synthetic = isSynthetic(run);
  const budgets: Record<Metric, number> = { wake: run.gate_config.wake_budget_us, rtt: run.gate_config.rtt_budget_us };
  const measured = run.config.measure;
  const waiting = live && !run.metrics;
  return (
    <div className="space-y-5">
      <div className="grid gap-5 xl:grid-cols-2">
        {(["wake", "rtt"] as Metric[]).filter((m) => measured.includes(m)).map((m) => {
          const s = run.metrics?.[m];
          return (
            <HistogramChart
              key={m}
              metric={m}
              testId={`histogram-${m}`}
              title={<span className="flex items-center gap-2">{m === "wake" ? "Wake-up latency" : "MsgSend round trip"}<SyntheticChip show={synthetic} /></span>}
              subtitle={
                s ? (
                  <span className="num whitespace-nowrap text-[0.8rem]">
                    p50 <Us value={s.p50_us} className="text-fg" /> · p99.9 <Us value={s.p999_us} className={s.p999_us > s.budget_us ? "text-fail" : "text-pass"} /> · max <Us value={s.max_us} className={s.max_us > s.budget_us ? "text-fail" : "text-fg"} />
                  </span>
                ) : waiting ? "Waiting for the first 1 s of samples…" : "No data"
              }
              series={[{ key: m, label: m, histogram: s?.histogram ?? EMPTY_HIST(EDGES), color: "auto" }]}
              budget={budgets[m]}
            />
          );
        })}
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_25rem]">
        <TimelineChart timeline={run.timeline} durationS={run.progress.duration_s || run.config.duration_s} budgets={budgets} measured={measured} synthetic={synthetic} live={live && run.status === "running"} />
        <WorstCaseCard spikes={run.spikes} gate={run.gate_config} loading={waiting} synthetic={synthetic} live={live && run.status === "running"} />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <StatsTable metrics={run.metrics} measured={measured} synthetic={synthetic} live={live && run.status === "running"} />
        <GateRulesTable gate={run.gate} loading={live && run.status === "running"} />
      </div>
    </div>
  );
}
