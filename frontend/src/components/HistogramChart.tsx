"use client";
import { useState } from "react";
import { bucketLabel, compactUs, fmtInt } from "@/lib/format";
import type { Histogram, Metric } from "@/lib/types";
import { Us } from "./Format";
import { cx, Segmented } from "./ui";

export type Scale = "log" | "linear";

const AXIS_LABELS = new Set([0, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]);
const DEFAULT_EDGES = [0, 5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 2000, 5000, 10000];

export function budgetPosition(edges: number[], budget: number): number {
  const n = edges.length;
  for (let j = 0; j < n; j++) {
    const lo = edges[j];
    const hi = j + 1 < n ? edges[j + 1] : lo * 2;
    if (budget < hi || j === n - 1) {
      const frac = Math.max(0, Math.min(1, (budget - lo) / (hi - lo)));
      return (j + frac) / n;
    }
  }
  return 1;
}

function heightOf(count: number, max: number, scale: Scale): number {
  if (count <= 0 || max <= 0) return 0;
  if (scale === "linear") return count / max;
  return Math.log10(count + 1) / Math.log10(max + 1);
}

function ticks(max: number, scale: Scale): { v: number; h: number }[] {
  if (max <= 0) return [];
  if (scale === "log") {
    const out: { v: number; h: number }[] = [];
    for (let v = 1; v <= max * 1.0001; v *= 10) out.push({ v, h: heightOf(v, max, scale) });
    return out;
  }
  const step = Math.pow(10, Math.floor(Math.log10(max)));
  const nice = max / step > 5 ? step * 2 : max / step > 2 ? step : step / 2;
  const out: { v: number; h: number }[] = [];
  for (let v = nice; v <= max; v += nice) out.push({ v, h: v / max });
  return out;
}

const shortNum = (v: number) => (v >= 1000 ? `${v / 1000}k` : String(v));

export interface Series {
  key: string;
  label: string;
  histogram: Histogram;
  color: "auto" | "a" | "b";
}

/** Single histogram (budget-coloured) or an overlay of two (A warm outline, B solid paper) on the same 19 fixed buckets. */
export function HistogramChart({ metric, series, budget, testId, title, subtitle, loading, height = 230, defaultScale = "log", right }: {
  metric: Metric;
  series: Series[];
  budget: number | null;
  testId: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  loading?: boolean;
  height?: number;
  defaultScale?: Scale;
  right?: React.ReactNode;
}) {
  const [scale, setScale] = useState<Scale>(defaultScale);
  const [hover, setHover] = useState<number | null>(null);
  const edges = series[0]?.histogram.edges_us ?? DEFAULT_EDGES;
  const n = edges.length;
  const max = Math.max(0, ...series.flatMap((s) => s.histogram.counts));
  const totals = series.map((s) => s.histogram.counts.reduce((a, b) => a + b, 0));
  const budgetX = budget ? budgetPosition(edges, budget) : null;
  const overlay = series.length > 1;

  return (
    <div className="panel flex flex-col" data-testid={testId} data-metric={metric} data-scale={scale} data-total={totals[0] ?? 0}>
      <header className="flex min-h-[2.75rem] items-start justify-between gap-3 pb-2 pt-3">
        <div className="min-w-0">
          <div className="panel-title">{title}</div>
          {subtitle && <div className="mt-0.5 text-[0.82rem] text-fg-dim">{subtitle}</div>}
        </div>
        <div className="flex items-center gap-2">
          {right}
          <Segmented testId={`${testId}-scale`} value={scale} onChange={setScale} options={[{ value: "log", label: "Log" }, { value: "linear", label: "Linear" }]} />
        </div>
      </header>
      <div className="pb-3 pt-6">
        <div className="flex gap-2">
          {/* y axis */}
          <div className="relative w-9 shrink-0" style={{ height }}>
            {ticks(max, scale).map((t) => (
              <div key={t.v} className="num absolute right-1.5 text-[0.72rem] text-fg-dim" style={{ bottom: `${t.h * 100}%`, transform: "translateY(50%)" }}>
                {shortNum(t.v)}
              </div>
            ))}
          </div>
          <div className="relative flex-1">
            <div className="relative border-b border-l border-ink-500" style={{ height }}>
              {/* grid */}
              {ticks(max, scale).map((t) => (
                <div key={t.v} className="absolute inset-x-0 border-t border-dashed border-ink-700" style={{ bottom: `${t.h * 100}%` }} />
              ))}
              {/* bars */}
              <div className="absolute inset-0 flex items-end">
                {edges.map((lo, i) => {
                  const hi = i + 1 < n ? edges[i + 1] : Infinity;
                  return (
                    <div
                      key={i}
                      className="relative flex h-full flex-1 items-end justify-center gap-[2px] px-[2px]"
                      onMouseEnter={() => setHover(i)}
                      onMouseLeave={() => setHover(null)}
                    >
                      {series.map((s, si) => {
                        const c = s.histogram.counts[i] ?? 0;
                        const h = heightOf(c, max, scale);
                        let tone: string;
                        if (s.color === "a") tone = "border-[1.5px] border-b-0 border-series-a bg-series-a/10";
                        else if (s.color === "b") tone = "bg-series-b";
                        else if (budget !== null && lo >= budget) tone = "bg-fail";
                        else if (budget !== null && hi > budget) tone = "bg-warn";
                        else tone = "bg-data";
                        return (
                          <div
                            key={s.key}
                            data-bucket={i}
                            data-count={c}
                            data-series={s.key}
                            className={cx("w-full transition-[height,filter] duration-300 ease-out", tone, hover === i && "brightness-125")}
                            style={{ height: `${h * 100}%`, minHeight: c > 0 ? 2 : 0, maxWidth: overlay ? "50%" : undefined }}
                          />
                        );
                      })}
                      {hover === i && (
                        <div className="num pointer-events-none absolute bottom-full z-10 mb-2 whitespace-nowrap border border-ink-600 bg-ink-850 px-3 py-2 text-[0.8rem] shadow-pop">
                          <div className="font-semibold text-fg">{bucketLabel(edges, i, false)} µs</div>
                          {series.map((s, si) => (
                            <div key={s.key} className="text-fg-muted">
                              {overlay && <span className={s.color === "a" ? "text-series-a" : "text-series-b"}>{s.label}: </span>}
                              {fmtInt(s.histogram.counts[i])} samples
                              {totals[si] ? ` (${(((s.histogram.counts[i] ?? 0) / totals[si]) * 100).toFixed(2)}%)` : ""}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {/* budget marker */}
              {budgetX !== null && (
                <div className="pointer-events-none absolute inset-y-0 z-[5]" style={{ left: `${budgetX * 100}%` }} data-testid={`${testId}-budget`}>
                  <div className="absolute inset-y-0 -ml-px border-l border-dashed border-fail/90" />
                  <div className="num absolute -top-[1.15rem] left-1.5 whitespace-nowrap text-[0.72rem] font-medium text-fail">
                    budget <Us value={budget!} int unitClass="!text-inherit" />
                  </div>
                </div>
              )}
              {max === 0 && !loading && (
                <div className="absolute inset-0 flex items-center justify-center text-fg-dim">Waiting for samples…</div>
              )}
            </div>
            {/* x axis: edge labels */}
            <div className="relative h-7">
              {edges.map((e, i) => (
                <div key={`t${i}`} className={cx("absolute top-0 border-l", AXIS_LABELS.has(e) ? "h-1.5 border-ink-500" : "h-1 border-ink-600")} style={{ left: `${(i / n) * 100}%` }} />
              ))}
              {edges.map((e, i) => (AXIS_LABELS.has(e) || e === budget) ? (
                <div key={i} className={cx("num absolute top-2 -translate-x-1/2 text-[0.74rem]", e === budget && !overlay ? "font-medium text-fail" : "text-fg-muted")} style={{ left: `${(i / n) * 100}%` }}>
                  {i === 0 ? "0" : compactUs(e)}
                </div>
              ) : (
                <div key={i} className="absolute top-0 h-1 border-l border-ink-600" style={{ left: `${(i / n) * 100}%` }} />
              ))}
              <div className="num absolute right-0 top-1 text-[0.7rem] text-fg-dim">∞</div>
            </div>
            <div className="mt-0.5 flex justify-between text-[0.74rem] text-fg-dim"><span>Count axis: samples, {scale} scale{overlay ? " · A outlined, B filled" : budget !== null ? " · bars at or past the budget are red" : ""}</span><span>Latency, µs · fixed buckets</span></div>
          </div>
        </div>
      </div>
    </div>
  );
}
