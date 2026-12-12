"use client";
import { useStore } from "@/lib/store";
import { BugMark } from "./BugMark";
import { cx } from "./ui";

// Placement: spike toasts must never cover chart data or the gate badge, at any width or scroll position.
// They render in normal document flow at the top of the dashboard's live-view column (Dashboard), above the run
// status and the gate badge: charts are always below that point, so the stack pushes content down instead of
// covering it, at any width or scroll position. Toasts are compact single-line rows to limit the shift.
export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  const dismiss = useStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none flex flex-col gap-1.5 empty:hidden" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          data-testid={t.tone === "fail" ? "spike-toast" : "toast"}
          className={cx(
            "pointer-events-auto border border-l-[3px] border-ink-600 bg-ink-850",
            t.tone === "fail" ? "toast-wobble" : "animate-toastIn", "px-3 py-1.5 shadow-pop",
            t.tone === "fail" && "border-l-fail",
            t.tone === "pass" && "border-l-pass",
            t.tone === "warn" && "border-l-warn",
            t.tone === "info" && "border-l-fg-muted",
          )}
          onClick={() => dismiss(t.id)}
          role="status"
        >
          <div className="flex items-center gap-3">
            {t.tone === "fail" ? (
              <span aria-hidden className="toast-bug shrink-0"><BugMark size={20} tone="fail" /></span>
            ) : (
              <span aria-hidden className={cx("h-2.5 w-2.5 shrink-0", t.tone === "warn" ? "bg-warn" : t.tone === "pass" ? "bg-pass" : "bg-fg-muted")} />
            )}
            <div className="min-w-0">
              <div className="num flex flex-wrap items-baseline gap-x-2.5 text-[0.88rem]"><span className="font-semibold text-fg">{t.title}</span>{t.body && <span className="text-[0.82rem] text-fg-muted">{t.body}</span>}</div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
