"use client";
import { useEffect, useState } from "react";
import { getApi } from "@/lib/api";
import { ApiError } from "@/lib/api-types";
import { fmtRatio } from "@/lib/format";
import type { GateConfig, GateResult, GateRule, Run } from "@/lib/types";
import { Us } from "./Format";
import { cx, ErrorBox, Panel, Skeleton, Spinner } from "./ui";

export function GateBadge({ gate, size = "lg", testId = "gate-badge", pending }: { gate: GateResult | null; size?: "lg" | "md" | "sm"; testId?: string; pending?: "running" | "idle" | null }) {
  if (!gate) {
    if (!pending) return null;
    return (
      <div data-testid={`${testId}-pending`} className={cx("num inline-flex items-center gap-2.5 border border-dashed border-ink-500 font-medium tracking-[0.08em] text-fg-dim", size === "lg" ? "px-5 py-3 text-[1.2rem]" : "px-3 py-1.5 text-sm")}>
        {pending === "running" ? <Spinner className="h-2.5 w-2.5" /> : <span aria-hidden className="h-2 w-2 border border-fg-dim" />}
        GATE {pending === "running" ? "PENDING" : "—"}
      </div>
    );
  }
  const failed = gate.rules.filter((r) => !r.passed).length;
  return (
    <div
      data-testid={testId}
      data-passed={String(gate.passed)}
      title={gate.summary}
      className={cx(
        "num inline-flex animate-pop items-stretch border font-semibold tracking-[0.08em]",
        gate.passed ? "border-pass/70 text-pass" : "border-fail/70 text-fail",
        size === "lg" && "text-[1.45rem]",
        size === "md" && "text-[1.05rem]",
        size === "sm" && "text-[0.76rem]",
      )}
    >
      <span aria-hidden className={cx("self-stretch", gate.passed ? "bg-pass" : "bg-fail", size === "sm" ? "w-1" : "w-1.5")} />
      <span className={cx("flex items-center gap-3", size === "lg" ? "px-4 py-2.5" : size === "md" ? "px-3 py-1.5" : "px-1.5 py-0.5")}>
      <span>GATE {gate.passed ? "PASS" : "FAIL"}</span>
      {size !== "sm" && (
        <span className={cx("border-l pl-3 font-normal tracking-normal", gate.passed ? "border-pass/40" : "border-fail/40", size === "lg" ? "text-[0.8rem]" : "text-[0.72rem]", "text-fg-muted")}>
          {gate.passed ? `${gate.rules.length}/${gate.rules.length} rules` : `${failed} of ${gate.rules.length} failed`}
        </span>
      )}
      </span>
    </div>
  );
}

const ruleName = (r: GateRule) => {
  const [, kind] = r.id.split(".");
  return { miss_ratio: "miss ratio", p999: "p99.9", max: "worst case", baseline_p999: "vs baseline" }[kind] ?? kind;
};

function RuleValue({ v, unit }: { v: number; unit: GateRule["unit"] }) {
  return unit === "ratio" ? <span className="num">{fmtRatio(v)}</span> : <Us value={v} />;
}

export function GateRulesTable({ gate, testId = "gate-rules-table", title = "CI gate rules", loading }: { gate: GateResult | null; testId?: string; title?: string; loading?: boolean }) {
  return (
    <Panel testId={gate ? testId : `${testId}-pending`} title={title} bodyClass="!pt-0"
      right={gate ? <span className={cx("num text-[0.8rem] font-semibold", gate.passed ? "text-pass" : "text-fail")}>{gate.summary.split(" (")[0]}</span> : null}>
      {!gate ? (
        loading ? (
          <div className="space-y-3 py-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-6 w-full" />)}</div>
        ) : (
          <div className="max-w-2xl py-5 text-[0.9rem] text-fg-dim">The gate is evaluated when the run finishes: per metric, miss ratio ≤ limit, p99.9 ≤ budget and worst case ≤ budget × hard-limit multiplier.</div>
        )
      ) : (
        <table className="w-full text-[0.9rem]">
          <thead>
            <tr className="border-b border-ink-600 text-left text-[0.78rem] text-fg-muted">
              <th className="py-2 pr-3 font-medium">Rule</th>
              <th className="px-3 py-2 text-right font-medium">Limit</th>
              <th className="px-3 py-2 text-right font-medium">Actual</th>
              <th className="py-2 pl-3 text-right font-medium">Result</th>
            </tr>
          </thead>
          <tbody>
            {gate.rules.map((r) => (
              <tr key={r.id} data-rule={r.id} data-passed={String(r.passed)} className={cx("border-b border-ink-700", !r.passed && "bg-fail-soft/30")}>
                <td className={cx("py-2 pr-3", !r.passed && "border-l-2 border-fail pl-2.5")}>
                  <div className="flex items-center gap-2">
                    <span className="num w-10 shrink-0 text-[0.78rem] text-fg-muted">{r.metric}</span>
                    <span className="font-medium text-fg">{ruleName(r)}</span>
                  </div>
                  <div className="ml-12 mt-0.5 text-[0.76rem] text-fg-dim">{r.description}</div>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-fg-muted">≤ <RuleValue v={r.limit} unit={r.unit} /></td>
                <td className={cx("num whitespace-nowrap px-3 py-2 text-right font-medium", r.passed ? "text-fg" : "text-fail")}><RuleValue v={r.actual} unit={r.unit} /></td>
                <td className="py-2 pl-3 text-right">
                  <span className={cx("num inline-flex items-center gap-1.5 text-[0.78rem] font-semibold tracking-[0.06em]", r.passed ? "text-pass" : "text-fail")} aria-label={r.passed ? "passed" : "failed"}>
                    <span aria-hidden className={cx("h-2 w-2", r.passed ? "bg-pass" : "bg-fail")} />
                    {r.passed ? "PASS" : "FAIL"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

/** "What if" gate re-evaluation at other budgets: POST /api/runs/:id/gate (not persisted). */
export function GateReeval({ run }: { run: Run }) {
  const [wake, setWake] = useState(run.gate_config.wake_budget_us);
  const [rtt, setRtt] = useState(run.gate_config.rtt_budget_us);
  const [state, setState] = useState<{ status: "idle" | "loading" | "ok" | "error"; data?: GateResult; error?: string; code?: string }>({ status: "idle" });
  useEffect(() => {
    setWake(run.gate_config.wake_budget_us);
    setRtt(run.gate_config.rtt_budget_us);
    setState({ status: "idle" });
  }, [run.id, run.gate_config.wake_budget_us, run.gate_config.rtt_budget_us]);
  const go = async () => {
    setState({ status: "loading" });
    try {
      const g = await getApi().regate(run.id, { wake_budget_us: wake, rtt_budget_us: rtt } as Partial<GateConfig>);
      setState({ status: "ok", data: g });
    } catch (e) {
      setState({ status: "error", error: e instanceof Error ? e.message : String(e), code: e instanceof ApiError ? e.code : undefined });
    }
  };
  const slider = (label: string, v: number, set: (n: number) => void, testId: string) => (
    <label className="block">
      <div className="mb-1 flex items-baseline justify-between"><span className="field-label !mb-0">{label}</span><Us value={v} className="text-fg" /></div>
      <input type="range" min={10} max={5000} step={10} value={v} onChange={(e) => set(Number(e.target.value))} className="w-full" data-testid={testId} />
    </label>
  );
  return (
    <Panel testId="gate-reeval" title="What-if: re-evaluate the gate" right={<span className="text-[0.75rem] text-fg-dim">not saved</span>}>
      <div className="grid grid-cols-2 gap-5">
        {slider("Wake budget", wake, setWake, "regate-wake-input")}
        {slider("RTT budget", rtt, setRtt, "regate-rtt-input")}
      </div>
      <div className="mt-4 flex items-center gap-4">
        <button className="btn-secondary" onClick={go} disabled={state.status === "loading"} data-testid="regate-button">
          {state.status === "loading" ? <><Spinner /> Evaluating…</> : "Re-evaluate gate"}
        </button>
        {state.status === "ok" && state.data && (
          <div data-testid="regate-result" className="flex items-center gap-3">
            <GateBadge gate={state.data} size="md" testId="regate-badge" />
            <span className="num text-[0.82rem] text-fg-muted">{state.data.summary}</span>
          </div>
        )}
      </div>
      {state.status === "error" && <div className="mt-3"><ErrorBox compact message={state.error!} code={state.code} testId="regate-error" /></div>}
      {state.status === "ok" && run.target.kind === "simulated" && (
        <div className="mt-2 text-[0.75rem] text-fg-dim">Seeded/mock runs have no raw samples: misses at new budgets are counted from whole histogram buckets.</div>
      )}
    </Panel>
  );
}
