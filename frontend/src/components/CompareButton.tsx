"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { getApi } from "@/lib/api";
import { useStore } from "@/lib/store";
import type { Run } from "@/lib/types";
import { ErrorBox, Spinner } from "./ui";

/** "Compare with previous run": the run it was suggested from, else the previous finished run with the same workload. */
export function CompareButton({ run, className }: { run: Run; className?: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });

  const resolvePrevious = async (): Promise<string | null> => {
    const { suggestedFrom, finished } = useStore.getState();
    if (suggestedFrom[run.id] && suggestedFrom[run.id] !== run.id) return suggestedFrom[run.id];
    const local = [...finished].reverse().find((f) => f.id !== run.id && f.workload === run.config.workload);
    if (local) return local.id;
    const list = await getApi().listRuns({ limit: 50, workload: run.config.workload });
    const done = list.items.filter((r) => r.id !== run.id && ["completed", "aborted"].includes(r.status));
    const older = done.find((r) => r.created_at <= run.created_at) ?? done[0];
    return older?.id ?? null;
  };

  const go = async () => {
    setState({ loading: true, error: null });
    try {
      const prev = await resolvePrevious();
      if (!prev) {
        setState({ loading: false, error: "No earlier finished run with the same workload. Pick two runs in History." });
        return;
      }
      router.push(`/compare?a=${encodeURIComponent(prev)}&b=${encodeURIComponent(run.id)}`);
    } catch (e) {
      setState({ loading: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className={className}>
      <button data-testid="compare-button" className="btn-secondary whitespace-nowrap" onClick={go} disabled={state.loading}>
        {state.loading ? <><Spinner /> Finding previous run…</> : <>Compare with previous run</>}
      </button>
      {state.error && <div className="mt-2 max-w-sm"><ErrorBox compact message={state.error} testId="compare-button-error" /></div>}
    </div>
  );
}
