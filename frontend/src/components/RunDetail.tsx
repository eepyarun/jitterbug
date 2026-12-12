"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { getApi } from "@/lib/api";
import { ApiError } from "@/lib/api-types";
import { describeConfig } from "@/lib/config";
import { fmtTime, workloadLabel } from "@/lib/format";
import { isActive, useStore } from "@/lib/store";
import type { Explanation, Run } from "@/lib/types";
import { AiPanel } from "./AiPanel";
import { CompareButton } from "./CompareButton";
import { GateBadge, GateReeval } from "./Gate";
import { RunResults, isSynthetic } from "./RunResults";
import { ErrorBox, Skeleton, SyntheticChip } from "./ui";

export function RunDetail({ id }: { id: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ status: "loading" | "ok" | "error"; run?: Run; error?: string; code?: string }>({ status: "loading" });
  const applySuggestion = useStore((s) => s.applySuggestion);
  const ready = useStore((s) => s.ready);
  const load = useCallback(async () => {
    setState({ status: "loading" });
    try {
      setState({ status: "ok", run: await getApi().getRun(id) });
    } catch (e) {
      setState({ status: "error", error: e instanceof Error ? e.message : String(e), code: e instanceof ApiError ? e.code : undefined });
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const onApply = (s: Explanation["suggestions"][number]) => {
    if (!state.run) return;
    void applySuggestion(state.run, s).then((r) => { if (r) router.push("/"); });
  };

  if (state.status === "loading") {
    return (
      <div className="space-y-5" data-testid="run-detail-loading">
        <Skeleton className="h-28 w-full rounded-2xl" />
        <div className="grid gap-5 xl:grid-cols-2"><Skeleton className="h-72 rounded-2xl" /><Skeleton className="h-72 rounded-2xl" /></div>
        <Skeleton className="h-72 w-full rounded-2xl" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <ErrorBox message={state.error!} code={state.code} onRetry={load} testId="run-detail-error" />
        <Link href="/runs" className="btn-secondary">← Back to history</Link>
      </div>
    );
  }
  const run = state.run!;
  return (
    <div className="space-y-5" data-testid="run-detail" data-run-id={run.id}>
      <div className="panel flex flex-wrap items-center gap-6 pb-5 pt-4">
        <div className="min-w-0 flex-1">
          <Link href="/runs" className="text-[0.85rem] text-fg-dim hover:text-fg">← Run history</Link>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="truncate text-[1.55rem] font-semibold tracking-[-0.015em] text-fg">{run.label}</h1>
            <span className="chip border-ink-500 text-fg-muted">{run.status}</span>
            <SyntheticChip show={isSynthetic(run)} />
          </div>
          <div className="num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[0.85rem] text-fg-muted">
            <span>{workloadLabel[run.config.workload]}</span>
            <span className="text-fg">{describeConfig(run.config)}</span>
            <span>period {run.config.period_us} µs · {run.config.duration_s} s</span>
            <span>{run.target.os} {run.target.os_release} · {run.target.hostname}</span>
            <span className="text-fg-dim">{run.id} · {fmtTime(run.created_at)}</span>
          </div>
          {run.error && <div className="mt-3"><ErrorBox compact message={run.error.message} code={run.error.code} /></div>}
        </div>
        <div className="flex flex-col items-center gap-3">
          <GateBadge gate={run.gate} pending={isActive(run) ? "running" : "idle"} />
          {!isActive(run) && <CompareButton run={run} />}
        </div>
      </div>
      <RunResults run={run} />
      {ready && <AiPanel run={run} onApply={onApply} />}
      {!isActive(run) && run.metrics && <GateReeval run={run} />}
    </div>
  );
}
