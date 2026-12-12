"use client";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { isActive, useStore } from "@/lib/store";
import type { Explanation, Run } from "@/lib/types";
import { AiPanel } from "./AiPanel";
import { BugMark } from "./BugMark";
import { Celebration } from "./Celebration";
import { CompareButton } from "./CompareButton";
import { GateBadge, GateReeval } from "./Gate";
import { LiveStatus } from "./LiveStatus";
import { RunControls } from "./RunControls";
import { RunResults } from "./RunResults";
import { RecentRuns } from "./RecentRuns";
import { Toasts } from "./Toasts";
import { EmptyState } from "./ui";

export function Dashboard() {
  const live = useStore((s) => s.live);
  const streamError = useStore((s) => s.streamError);
  const applySuggestion = useStore((s) => s.applySuggestion);
  const router = useRouter();
  const run = live?.run ?? null;
  const active = isActive(run);
  const finished = !!run && !active;

  const onApply = useCallback(
    (s: Explanation["suggestions"][number]) => {
      if (!run) return;
      window.scrollTo({ top: 0, behavior: "smooth" });
      void applySuggestion(run, s);
    },
    [run, applySuggestion],
  );

  return (
    <div className="grid gap-7 lg:grid-cols-[20.5rem_minmax(0,1fr)] 2xl:grid-cols-[22.5rem_minmax(0,1fr)]">
      <aside className="lg:sticky lg:top-[6.9rem] lg:self-start lg:border-r lg:border-ink-700">
        <RunControls />
      </aside>
      <div className="min-w-0 space-y-6" data-testid="live-view">
        <Toasts />
        {!run ? (
          <IdleHero onHistory={() => router.push("/runs")} />
        ) : (
          <>
            <LiveStatus
              live={live!}
              streamError={streamError}
              verdict={
                <div className="flex items-center gap-3">
                  {finished && <CompareButton run={run} />}
                  <div className="relative">
                    <Celebration />
                    <GateBadge gate={run.gate} pending={active ? "running" : "idle"} />
                  </div>
                </div>
              }
            />
            <RunResults run={run} live />
            <AiPanel run={run} onApply={onApply} />
            {finished && run.metrics && <GateReeval run={run} />}
          </>
        )}
      </div>
    </div>
  );
}

function IdleHero({ onHistory }: { onHistory: () => void }) {
  return (
    <div className="space-y-7">
      <div className="grid gap-8 border-t border-ink-600 pt-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(18rem,1fr)]" data-testid="dashboard-empty">
        <div>
          <h1 className="max-w-2xl text-[2.1rem] font-semibold leading-[1.12] tracking-[-0.025em] text-fg">
            Measure the latency tail of a QNX task, then gate it in CI.
          </h1>
          <p className="mt-4 max-w-[40rem] text-[1rem] leading-relaxed text-fg-muted">
            A periodic SCHED task wakes with <span className="num text-fg">clock_nanosleep</span> and does a native
            <span className="num text-fg"> MsgSend → MsgReceive → MsgReply</span> round trip every period while the target is under load.
            Pick a workload and a latency budget in Run setup, then press <span className="font-semibold text-fg">Start run</span>.
          </p>
        </div>
        <dl className="border-t border-ink-700 text-[0.88rem] xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
          {[
            ["Run under load", "Idle, CPU stress or I/O stress on the target"],
            ["See the tail and verdict", "Histograms, timeline, worst-case spike, CI gate"],
            ["Explain with AI", "Findings and a suggested scheduling config"],
            ["Re-run and compare", "Before/after tail and gate, config diff"],
          ].map(([t, d]) => (
            <div key={t} className="grid grid-cols-[10.5rem_minmax(0,1fr)] gap-3 border-b border-ink-700 py-2.5">
              <dt className="font-medium text-fg">{t}</dt>
              <dd className="text-fg-muted">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
      <RecentRuns />
      <div className="flex items-center gap-4 border-t border-ink-700 pt-4 text-[0.9rem] text-fg-muted" data-testid="live-empty">
        <BugMark size={30} />
        <span><span className="font-medium text-fg">No bugs caught yet.</span> Start a run and the live histograms, timeline, worst-case spike and CI gate verdict fill in here.</span>
        <button className="btn-secondary ml-auto shrink-0" onClick={onHistory}>Browse run history</button>
      </div>
    </div>
  );
}

export type { Run };
