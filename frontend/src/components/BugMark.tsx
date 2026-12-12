"use client";
// Original Jitterbug bug mark, drawn as a technical line figure (no third-party artwork).
// Used in the header mascot and spike toasts. Colour comes from `currentColor`.
import { cx } from "./ui";

export type BugTone = "accent" | "fail" | "pass";
const TONE: Record<BugTone, string> = { accent: "", fail: "text-fail", pass: "text-pass" };

export function BugMark({ size = 32, tone = "accent", className, legsClass, bodyClass }: {
  size?: number; tone?: BugTone; className?: string; legsClass?: string; bodyClass?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className={cx(TONE[tone], className)} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
      <g className={legsClass}>
        <path d="M11.2 13.2 6.6 10.6 4.6 11.6" />
        <path d="M10.4 16.6H5.2L3.4 18.4" />
        <path d="M11.2 20.2 7 23.2 6.2 26" />
        <path d="M20.8 13.2 25.4 10.6 27.4 11.6" />
        <path d="M21.6 16.6h5.2l1.8 1.8" />
        <path d="M20.8 20.2 25 23.2 25.8 26" />
        <path d="M14.4 7.8C13.6 5.8 12.4 4.8 10.8 4.4" />
        <path d="M17.6 7.8c.8-2 2-3 3.6-3.4" />
      </g>
      <g className={bodyClass}>
        <path d="M12.6 9.4a3.4 3.4 0 0 1 6.8 0v1.2h-6.8z" />
        <path d="M10.6 13.2c0-1.6 2.2-2.6 5.4-2.6s5.4 1 5.4 2.6v7.2c0 4.4-2.2 7.4-5.4 7.4s-5.4-3-5.4-7.4z" />
        <path d="M16 10.6v17.2" />
        <path d="M11.4 14.2h9.2" />
        <circle cx="14.4" cy="8.8" r="0.55" fill="currentColor" stroke="none" />
        <circle cx="17.6" cy="8.8" r="0.55" fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}

/** Header mascot: reacts to the live run (see lib/mascot.ts). */
export function Mascot({ state, className }: { state: string; className?: string }) {
  return (
    <span className={cx("mascot relative inline-flex h-[34px] w-[34px] items-center justify-center", className)} data-testid="mascot" data-state={state} aria-hidden>
      <BugMark size={32} legsClass="bug-legs" bodyClass="bug-body" />
      {state === "caught" && (
        <svg className="mascot-ring pointer-events-none absolute inset-0 h-full w-full text-pass" viewBox="0 0 34 34">
          <circle cx="17" cy="17" r="15.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      )}
    </span>
  );
}
