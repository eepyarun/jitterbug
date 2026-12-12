"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useState } from "react";
import { getApi } from "@/lib/api";
import { ApiError } from "@/lib/api-types";
import { describeConfig } from "@/lib/config";
import { fmtConfigValue, fmtPct, fmtRatio, workloadLabel } from "@/lib/format";
import type { Comparison, Metric, Run, RunSummary, StatKey } from "@/lib/types";
import { AiPanel } from "./AiPanel";
import { Us } from "./Format";
import { GateBadge } from "./Gate";
import { HistogramChart } from "./HistogramChart";
import { isSynthetic } from "./RunResults";
import { cx, EmptyState, ErrorBox, Panel, Skeleton, SyntheticChip } from "./ui";

type Loaded = { cmp: Comparison; a: Run; b: Run };

export function ComparePage({ a, b }: { a: string | null; b: string | null }) {
  if (!a || !b) return <ComparePicker initialA={a} initialB={b} />;
  return <CompareView a={a} b={b} />;
}

function CompareView({ a, b }: { a: string; b: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ status: "loading" | "ok" | "error"; data?: Loaded; error?: string; code?: string }>({ status: "loading" });
  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const api = getApi();
      const [cmp, ra, rb] = await Promise.all([api.compare(a, b), api.getRun(a), api.getRun(b)]);
      setState({ status: "ok", data: { cmp, a: ra, b: rb } });
    } catch (e) {
      setState({ status: "error", error: e instanceof Error ? e.message : String(e), code: e instanceof ApiError ? e.code : undefined });
    }
  }, [a, b]);
  useEffect(() => { void load(); }, [load]);

  if (state.status === "loading") {
    return (
      <div className="space-y-5" data-testid="compare-loading">
        <Skeleton className="h-40 w-full rounded-2xl" />
        <div className="grid gap-5 xl:grid-cols-2"><Skeleton className="h-36 rounded-2xl" /><Skeleton className="h-36 rounded-2xl" /></div>
        <div className="grid gap-5 xl:grid-cols-2"><Skeleton className="h-72 rounded-2xl" /><Skeleton className="h-72 rounded-2xl" /></div>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <ErrorBox message={state.error!} code={state.code} onRetry={load} testId="compare-error" />
        <Link className="btn-secondary" href="/compare">Pick other runs</Link>
      </div>
    );
  }
  const { cmp, a: ra, b: rb } = state.data!;
  const synthetic = isSynthetic(ra) || isSynthetic(rb);
  const w = cmp.metrics.wake.p999_us;
  const factor = w.b > 0 && w.a > 0 ? (w.a >= w.b ? w.a / w.b : w.b / w.a) : null;
  const better = w.b < w.a;

  return (
    <div className="space-y-5" data-testid="compare-view" data-a={a} data-b={b}>
      {/* hero */}
      <div className="border-y border-ink-600 py-5">
        <div className="flex flex-wrap items-center gap-x-10 gap-y-4">
          {factor !== null && (
            <div className="shrink-0 border-r border-ink-700 pr-10" data-testid="compare-factor">
              <div className={cx("num text-[2.6rem] font-medium leading-none tracking-[-0.03em]", better ? "text-fg" : "text-fail")}>
                {factor >= 10 ? factor.toFixed(0) : factor.toFixed(1)}×
              </div>
              <div className="mt-1.5 text-[0.8rem] text-fg-muted">{better ? "lower" : "higher"} wake p99.9</div>
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="panel-title">Verdict</span>
              <span className={cx("num text-[0.8rem]", cmp.verdict.winner === "b" ? "text-pass" : cmp.verdict.winner === "a" ? "text-fail" : "text-fg-muted")}>
                winner: {cmp.verdict.winner === "tie" ? "tie" : `run ${cmp.verdict.winner.toUpperCase()}`}
              </span>
              <SyntheticChip show={synthetic} />
            </div>
            <p data-testid="compare-headline" className="num mt-1.5 text-[1.3rem] font-medium leading-snug tracking-[-0.01em] text-fg">{cmp.verdict.headline}</p>
          </div>
          <div className="flex gap-2">
            <button className="btn-secondary" data-testid="compare-swap" onClick={() => router.push(`/compare?a=${b}&b=${a}`)}>Swap A/B</button>
          </div>
        </div>
      </div>

      {/* run cards */}
      <div className="grid gap-5 xl:grid-cols-2">
        <RunCard side="A" s={cmp.a} run={ra} gateTestId="gate-badge-a" />
        <RunCard side="B" s={cmp.b} run={rb} gateTestId="gate-badge-b" />
      </div>

      {/* overlaid histograms */}
      <div className="grid gap-5 xl:grid-cols-2">
        {(["wake", "rtt"] as Metric[]).filter((m) => ra.metrics?.[m] && rb.metrics?.[m]).map((m) => (
          <HistogramChart
            key={m}
            metric={m}
            testId={`compare-histogram-${m}`}
            title={m === "wake" ? "Wake-up latency · A vs B" : "MsgSend round trip · A vs B"}
            subtitle={
              <span className="flex items-center gap-3">
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 border-[1.5px] border-series-a bg-series-a/10" />A {ra.config.policy.replace("SCHED_", "")}@{ra.config.priority}</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 bg-series-b" />B {rb.config.policy.replace("SCHED_", "")}@{rb.config.priority}</span>
              </span>
            }
            series={[
              { key: "a", label: "A", histogram: ra.metrics![m]!.histogram, color: "a" },
              { key: "b", label: "B", histogram: rb.metrics![m]!.histogram, color: "b" },
            ]}
            budget={m === "wake" ? rb.gate_config.wake_budget_us : rb.gate_config.rtt_budget_us}
            height={250}
          />
        ))}
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <CompareTable cmp={cmp} />
        <Panel testId="config-diff" title="Config diff (A → B)">
          {cmp.config_diff.length === 0 ? (
            <div className="text-fg-dim">Same configuration; any difference is run-to-run noise.</div>
          ) : (
            <ul className="border-t border-ink-700">
              {cmp.config_diff.map((d) => (
                <li key={d.field} data-field={d.field} className="num flex items-center justify-between gap-3 border-b border-ink-700 py-2.5 text-[0.92rem]">
                  <span className="text-fg-muted">{d.field}</span>
                  <span className="flex items-center gap-2.5">
                    <span className="text-fg-muted line-through decoration-fg-dim/60">{fmtConfigValue(d.a)}</span>
                    <span className="text-fg-dim">→</span>
                    <span className="font-medium text-fg">{fmtConfigValue(d.b)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <AiPanel run={ra} compareTo={rb.id} title="AI: explain the difference" />
    </div>
  );
}

function RunCard({ side, s, run, gateTestId }: { side: "A" | "B"; s: RunSummary; run: Run; gateTestId: string }) {
  return (
    <div className="panel flex items-center gap-5 pb-4 pt-4" data-testid={`compare-run-${side.toLowerCase()}`}>
      <div className="num flex h-11 w-11 shrink-0 items-center justify-center border border-ink-500 text-[1.3rem] font-medium text-fg">{side}</div>
      <div className="min-w-0 flex-1">
        <Link href={`/runs/${s.id}`} className="line-clamp-2 block text-[1.1rem] font-semibold leading-snug text-fg hover:underline">{s.label}</Link>
        <div className="num mt-1 flex flex-wrap gap-x-2 text-[0.8rem] text-fg-muted">
          <span>{workloadLabel[s.config.workload]}</span>
          <span aria-hidden className="text-ink-500">·</span>
          <span className="text-fg">{describeConfig(s.config)}</span>
          <span aria-hidden className="text-ink-500">·</span>
          <span className="text-fg-dim">{s.id}</span>
        </div>
        <div className="num mt-2 text-[0.9rem] text-fg-muted">
          wake p99.9 <Us value={s.headline.wake_p999_us} className="font-medium text-fg" /> · rtt p99.9 <Us value={s.headline.rtt_p999_us} className="font-medium text-fg" />
        </div>
      </div>
      <GateBadge gate={run.gate} size="md" testId={gateTestId} pending="idle" />
    </div>
  );
}

const STAT_ROWS: { key: StatKey; label: string }[] = [
  { key: "p50_us", label: "p50" }, { key: "p99_us", label: "p99" }, { key: "p999_us", label: "p99.9" },
  { key: "max_us", label: "max" }, { key: "mean_us", label: "mean" }, { key: "miss_ratio", label: "miss ratio" },
];

function CompareTable({ cmp }: { cmp: Comparison }) {
  return (
    <Panel testId="compare-table" title="Side by side" bodyClass="!pt-0">
      <table className="w-full text-[0.9rem]">
        <thead>
          <tr className="border-b border-ink-600 text-left text-[0.78rem] text-fg-muted">
            <th className="py-2 pr-3 font-medium">Metric</th>
            <th className="px-3 py-2 text-right font-medium text-fg">A</th>
            <th className="px-3 py-2 text-right font-medium text-fg">B</th>
            <th className="px-3 py-2 text-right font-medium">Δ (B − A)</th>
            <th className="py-2 pl-3 text-right font-medium">Δ %</th>
          </tr>
        </thead>
        <tbody className="num">
          {(["wake", "rtt"] as Metric[]).map((m) => (
            <Fragment key={m}>
              <tr className="border-b border-ink-700"><td colSpan={5} className="pb-1.5 pt-4 text-[0.84rem] font-semibold text-fg">{m === "wake" ? "Wake-up latency" : "MsgSend round trip"}</td></tr>
              {STAT_ROWS.map((r) => {
                const d = cmp.metrics[m][r.key];
                const improved = d.delta < 0;
                const ratio = r.key === "miss_ratio";
                return (
                  <tr key={`${m}-${r.key}`} data-row={`${m}.${r.key}`} className={cx("border-b border-ink-700", r.key === "p999_us" && "bg-ink-900 font-semibold")}>
                    <td className="py-1.5 pr-3 text-fg-muted">{r.label}</td>
                    <td className="px-3 py-1.5 text-right text-fg">{ratio ? fmtRatio(d.a) : <Us value={d.a} />}</td>
                    <td className="px-3 py-1.5 text-right text-fg">{ratio ? fmtRatio(d.b) : <Us value={d.b} />}</td>
                    <td className={cx("px-3 py-1.5 text-right", d.delta === 0 ? "text-fg-dim" : improved ? "text-pass" : "text-fail")}>
                      {ratio ? `${d.delta > 0 ? "+" : ""}${fmtRatio(d.delta)}` : <>{d.delta > 0 ? "+" : ""}<Us value={d.delta} /></>}
                    </td>
                    <td className={cx("py-1.5 pl-3 text-right font-medium", d.delta_pct === null || d.delta_pct === 0 ? "text-fg-dim" : improved ? "text-pass" : "text-fail")}>{fmtPct(d.delta_pct)}</td>
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function ComparePicker({ initialA, initialB }: { initialA: string | null; initialB: string | null }) {
  const router = useRouter();
  const [state, setState] = useState<{ status: "loading" | "ok" | "error"; items?: RunSummary[]; error?: string; code?: string }>({ status: "loading" });
  const [a, setA] = useState(initialA ?? "");
  const [b, setB] = useState(initialB ?? "");
  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const list = await getApi().listRuns({ limit: 100 });
      const items = list.items.filter((r) => r.status === "completed" || r.status === "aborted");
      setState({ status: "ok", items });
      if (!initialA && !initialB && items.length >= 2) {
        setA(items[1].id);
        setB(items[0].id);
      }
    } catch (e) {
      setState({ status: "error", error: e instanceof Error ? e.message : String(e), code: e instanceof ApiError ? e.code : undefined });
    }
  }, [initialA, initialB]);
  useEffect(() => { void load(); }, [load]);

  return (
    <Panel testId="compare-picker" title="Compare two runs" className="mx-auto max-w-3xl">
      {state.status === "loading" && <div className="space-y-3"><Skeleton className="h-11 w-full" /><Skeleton className="h-11 w-full" /></div>}
      {state.status === "error" && <ErrorBox message={state.error!} code={state.code} onRetry={load} />}
      {state.status === "ok" && (state.items!.length < 2 ? (
        <EmptyState testId="compare-empty" title="Nothing to compare yet: two finished runs needed" hint={<>Run at least two configurations from the <Link className="text-fg underline" href="/">dashboard</Link>, then compare them here.</>} />
      ) : (
        <div className="space-y-4">
          {[{ label: "Run A (before)", v: a, set: setA, id: "compare-pick-a" }, { label: "Run B (after)", v: b, set: setB, id: "compare-pick-b" }].map((f) => (
            <div key={f.id}>
              <label className="field-label">{f.label}</label>
              <select className="input" data-testid={f.id} value={f.v} onChange={(e) => f.set(e.target.value)}>
                <option value="">Select a run…</option>
                {state.items!.map((r) => (
                  <option key={r.id} value={r.id}>{r.label} · {r.config.policy}@{r.config.priority} · {r.gate_passed ? "PASS" : "FAIL"} · {r.id}</option>
                ))}
              </select>
            </div>
          ))}
          <button className="btn-accent-outline" data-testid="compare-pick-submit" disabled={!a || !b || a === b} onClick={() => router.push(`/compare?a=${a}&b=${b}`)}>
            Compare
          </button>
          {a && a === b && <div className="text-[0.85rem] text-warn">Pick two different runs.</div>}
        </div>
      ))}
    </Panel>
  );
}

