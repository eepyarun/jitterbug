"use client";
import { isPatchEmpty } from "@/lib/config";
import { fmtConfigValue } from "@/lib/format";
import { explainKey, isActive, useStore } from "@/lib/store";
import type { Explanation, Run, RunConfigPatch, Severity } from "@/lib/types";
import { cx, ErrorBox, Panel, Skeleton, Spinner } from "./ui";

const sevStyle: Record<Severity, string> = {
  critical: "text-fail",
  warning: "text-warn",
  info: "text-fg-muted",
};

function flattenPatch(p: RunConfigPatch): { k: string; v: unknown }[] {
  const out: { k: string; v: unknown }[] = [];
  for (const [k, v] of Object.entries(p)) {
    if (v && typeof v === "object" && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) out.push({ k: `${k}.${k2}`, v: v2 });
    else out.push({ k, v });
  }
  return out;
}

export function AiPanel({ run, compareTo = null, onApply, title = "AI run explainer" }: {
  run: Run;
  compareTo?: string | null;
  onApply?: (s: Explanation["suggestions"][number]) => void;
  title?: string;
}) {
  const key = explainKey(run.id, compareTo);
  const state = useStore((s) => s.explanations[key]);
  const explain = useStore((s) => s.explain);
  const live = useStore((s) => s.live);
  const busy = isActive(live?.run);
  const finished = !isActive(run);
  const status = state?.status ?? "idle";
  const e = state?.data;

  return (
    <Panel
      testId="ai-panel"
      title={title}
      right={
        <>
          {e && (
            <span data-testid="ai-provider-chip" className="num text-[0.76rem] text-fg-dim">
              provider: {e.provider}{e.model ? ` · ${e.model}` : ""}
            </span>
          )}
          <button
            data-testid="explain-button"
            className="btn-accent-outline !py-2"
            disabled={!finished || status === "loading"}
            title={!finished ? "Available when the run has finished" : undefined}
            onClick={() => void explain(run.id, compareTo)}
          >
            {status === "loading" ? <><Spinner /> Thinking…</> : status === "ok" ? "Explain again" : "Explain with AI"}
          </button>
        </>
      }
    >
      {status === "idle" && (
        <div className="flex items-center gap-4 text-fg-muted" data-testid="ai-empty">
          <div className="max-w-3xl py-2">
            {finished
              ? <>Curious why deadlines slipped? The explainer reads this run&apos;s statistics and scheduling config and proposes a concrete change you can re-run in one click.</>
              : <>The explainer is available once the run finishes.</>}
          </div>
        </div>
      )}
      {status === "loading" && (
        <div className="space-y-3" data-testid="ai-loading">
          <div className="text-[0.9rem] text-fg">Thinking it through<span className="thinking-dots" aria-hidden>…</span></div>
          <div className="num text-[0.85rem] text-fg-muted">Reading {(run.samples.wake + run.samples.rtt).toLocaleString("en-US")} samples, the latency tail and the {run.config.policy} prio {run.config.priority} config.</div>
          <Skeleton className="h-5 w-11/12" /><Skeleton className="h-5 w-9/12" />
          <div className="grid grid-cols-2 gap-3 pt-2"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
        </div>
      )}
      {status === "error" && (
        <ErrorBox testId="ai-error" message={state!.error ?? "Explain failed"} code={state!.code} onRetry={() => void explain(run.id, compareTo)} />
      )}
      {status === "ok" && e && (
        <div className="animate-pop space-y-5">
          <p data-testid="ai-summary" className="max-w-[72rem] border-l-2 border-fg-muted pl-4 text-[1.08rem] leading-relaxed text-fg">{e.summary}</p>
          <div className="grid gap-5 xl:grid-cols-[1.1fr_1fr]">
            <div>
              <div className="field-label">Findings</div>
              <ul className="border-t border-ink-700 pt-3" data-testid="ai-findings">
                {e.findings.map((f, i) => (
                  <li key={i} data-testid="ai-finding" data-severity={f.severity} className="border-b border-ink-700 py-3 first:pt-0">
                    <div className="grid grid-cols-[4.6rem_minmax(0,1fr)] items-baseline gap-3">
                      <span data-testid="severity-chip" className={cx("num text-[0.72rem] font-semibold uppercase tracking-[0.06em]", sevStyle[f.severity])}>{f.severity}</span>
                      <span className="font-semibold text-fg">{f.title}</span>
                    </div>
                    <div className="ml-[5.35rem] mt-1 text-[0.9rem] leading-relaxed text-fg-muted">{f.detail}</div>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <div className="field-label">Suggestions</div>
              <ul className="border-t border-ink-700" data-testid="ai-suggestions">
                {e.suggestions.map((s, i) => (
                  <li key={i} data-testid="ai-suggestion" className="border-b border-ink-700 py-3.5">
                    <div className="font-semibold text-fg">{s.title}</div>
                    <div className="mt-1 text-[0.9rem] leading-relaxed text-fg-muted">{s.rationale}</div>
                    {!isPatchEmpty(s.config_patch) && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5" data-testid="suggestion-patch">
                        {flattenPatch(s.config_patch).map(({ k, v }) => (
                          <span key={k} className="num border border-ink-600 px-2 py-0.5 text-[0.8rem] text-fg-muted">
                            {k} → <span className="font-medium text-fg">{fmtConfigValue(v)}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-2 text-[0.85rem] text-fg-muted"><span className="text-fg-dim">Expected </span>{s.expected_effect}</div>
                    {onApply && !isPatchEmpty(s.config_patch) && (
                      <button
                        data-testid="apply-suggestion-button"
                        className={cx("mt-3", i === 0 ? "btn-primary" : "btn-secondary")}
                        disabled={busy}
                        title={busy ? "Wait for the current run to finish" : undefined}
                        onClick={() => onApply(s)}
                      >
                        Run suggested config
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {e.caveats.length > 0 && (
            <details className="border-t border-ink-700 pt-2 text-[0.85rem] text-fg-muted" data-testid="ai-caveats">
              <summary className="cursor-pointer font-semibold text-fg-dim">Caveats ({e.caveats.length})</summary>
              <ul className="mt-2 list-disc space-y-1 pl-5">{e.caveats.map((c, i) => <li key={i}>{c}</li>)}</ul>
            </details>
          )}
        </div>
      )}
    </Panel>
  );
}
