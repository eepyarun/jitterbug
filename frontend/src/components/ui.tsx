"use client";
import type { ReactNode } from "react";

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

export function Panel({ title, right, children, className, testId, bodyClass }: {
  title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; testId?: string; bodyClass?: string;
}) {
  return (
    <section className={cx("panel flex flex-col", className)} data-testid={testId}>
      {(title || right) && (
        <header className="flex min-h-[2.75rem] items-baseline justify-between gap-3 pb-2.5 pt-3">
          <div className="panel-title flex items-center gap-2">{title}</div>
          {right && <div className="flex items-center gap-2">{right}</div>}
        </header>
      )}
      <div className={cx("flex-1 pb-2 pt-1", bodyClass)}>{children}</div>
    </section>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} aria-hidden />;
}

export function ErrorBox({ message, code, onRetry, testId, compact }: {
  message: string; code?: string; onRetry?: () => void; testId?: string; compact?: boolean;
}) {
  return (
    <div role="alert" data-testid={testId} className={cx("border-l-2 border-fail bg-fail-soft/40 text-fail", compact ? "px-3 py-2 text-sm" : "px-4 py-3")}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="num mt-0.5 text-[0.72rem] font-semibold uppercase tracking-wider">Error</span>
        <div className="min-w-0 flex-1">
          {code && <div className="num mb-0.5 text-[0.72rem] font-bold tracking-wider text-fail/80">{code}</div>}
          <div className="break-words text-[0.95rem] text-fg">{message}</div>
        </div>
        {onRetry && <button className="btn-secondary !px-3 !py-1.5 text-sm" onClick={onRetry}>Retry</button>}
      </div>
    </div>
  );
}

export function EmptyState({ title, hint, icon, testId, children }: { title: string; hint?: ReactNode; icon?: ReactNode; testId?: string; children?: ReactNode }) {
  return (
    <div data-testid={testId} className="flex flex-col items-center justify-center gap-2 border border-dashed border-ink-600 px-6 py-10 text-center">
      {icon && <div className="text-3xl text-fg-dim">{icon}</div>}
      <div className="text-[1.05rem] font-semibold text-fg">{title}</div>
      {hint && <div className="max-w-md text-fg-muted">{hint}</div>}
      {children}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, testId, size = "sm" }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; testId?: string; size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" data-testid={testId} className="inline-flex rounded-[3px] border border-ink-500 bg-ink-850 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          data-value={o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            "rounded-[2px] font-medium transition",
            size === "sm" ? "px-2.5 py-1 text-[0.75rem]" : "px-3.5 py-1.5 text-sm",
            value === o.value ? "bg-fg text-ink-950" : "text-fg-dim hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Busy indicator (a pulsing dot; replaces the old spinner). Static under prefers-reduced-motion. */
export function Spinner({ className }: { className?: string }) {
  return <span className={cx("busy-dot", className)} aria-hidden />;
}

export function SyntheticChip({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span className="chip border-warn/50 bg-warn-soft/50 text-warn !text-[0.65rem]" title="Synthetic numbers (mock data or simulated target), not measured on QNX">
      simulated
    </span>
  );
}
