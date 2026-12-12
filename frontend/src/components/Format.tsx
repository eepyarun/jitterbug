"use client";
import { useStore } from "@/lib/store";
import { splitUs } from "@/lib/format";
import { cx } from "./ui";

/** Latency with unit; respects the global µs/auto switch and exposes the exact µs value for QA. */
export function Us({ value, className, unitClass, testId, int }: { value: number | null | undefined; className?: string; unitClass?: string; testId?: string; int?: boolean }) {
  const units = useStore((s) => s.units);
  const sp = splitUs(value, units);
  const v = int ? sp.value.replace(/\.0+$/, "") : sp.value;
  const unit = sp.unit;
  return (
    <span className={cx("num whitespace-nowrap", className)} data-us={value ?? undefined} data-testid={testId} title={value != null && !Number.isNaN(value) ? `${value.toFixed(1)} µs` : undefined}>
      {v}
      {unit && <span className={cx("ml-1 text-[0.7em] font-medium text-fg-muted", unitClass)}>{unit}</span>}
    </span>
  );
}
