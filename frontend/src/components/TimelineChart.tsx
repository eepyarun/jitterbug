"use client";
import { useMemo, useState } from "react";
import { useSize } from "@/hooks/useSize";
import { fmtInt, fmtUs } from "@/lib/format";
import { useStore } from "@/lib/store";
import type { Metric, TimelinePoint } from "@/lib/types";
import { Segmented, SyntheticChip } from "./ui";

const H = 270;
const barPad = (plotW: number, durationS: number) => (plotW / (durationS * 4)) * 0.5 + 1;
const M = { l: 58, r: 18, t: 16, b: 66 };
const MISS_H = 22;

export function TimelineChart({ timeline, durationS, budgets, measured, synthetic, live }: {
  timeline: TimelinePoint[];
  durationS: number;
  budgets: Record<Metric, number>;
  measured: Metric[];
  synthetic?: boolean;
  live?: boolean;
}) {
  const [metric, setMetric] = useState<Metric>(measured[0] ?? "wake");
  const [hover, setHover] = useState<number | null>(null);
  const [ref, { width }] = useSize<HTMLDivElement>();
  const units = useStore((s) => s.units);
  const budget = budgets[metric];
  const k = (p: TimelinePoint, f: "p50" | "p99" | "max") => p[`${metric}_${f}_us` as keyof TimelinePoint] as number;
  const missesOf = (p: TimelinePoint) => p[`${metric}_misses` as keyof TimelinePoint] as number;

  const W = Math.max(width - 16, 320);
  const plotW = W - M.l - M.r;
  const plotH = H - M.t - M.b;

  const { lo, hi } = useMemo(() => {
    const vals = timeline.flatMap((p) => [k(p, "p50"), k(p, "max")]).filter((v) => v > 0);
    const minV = Math.min(budget, ...vals);
    const maxV = Math.max(budget * 1.5, ...vals);
    return { lo: Math.pow(10, Math.floor(Math.log10(Math.max(1, minV * 0.8)))), hi: Math.pow(10, Math.ceil(Math.log10(maxV * 1.1))) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeline, metric, budget]);

  const x = (tMs: number) => M.l + (Math.min(tMs, durationS * 1000) / (durationS * 1000)) * plotW;
  const y = (v: number) => {
    const c = Math.max(lo, Math.min(hi, v || lo));
    return M.t + plotH - ((Math.log10(c) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo))) * plotH;
  };
  const mid = (p: TimelinePoint) => p.t_ms + 125;
  const path = (f: "p50" | "p99" | "max") => timeline.map((p, i) => `${i ? "L" : "M"}${x(mid(p)).toFixed(1)},${y(k(p, f)).toFixed(1)}`).join(" ");
  const area = timeline.length
    ? `${path("max")} L${x(mid(timeline[timeline.length - 1])).toFixed(1)},${y(lo)} L${x(mid(timeline[0])).toFixed(1)},${y(lo)} Z`
    : "";
  const decades: number[] = [];
  for (let v = lo; v <= hi * 1.0001; v *= 10) decades.push(v);
  const xTicks: number[] = [];
  const step = durationS > 60 ? 10 : durationS > 20 ? 5 : durationS > 8 ? 2 : 1;
  for (let s = 0; s <= durationS; s += step) xTicks.push(s);
  const maxMissFrac = Math.max(0.0001, ...timeline.map((p) => (p.samples ? missesOf(p) / p.samples : 0)));
  const revealW = timeline.length ? Math.max(0, x(mid(timeline[timeline.length - 1])) - M.l + barPad(plotW, durationS)) : 0;
  const barW = Math.max(1.5, (plotW / (durationS * 4)) * 0.8);
  const hp = hover !== null ? timeline.find((p) => p.i === hover) : null;
  const totalMisses = timeline.reduce((n, p) => n + missesOf(p), 0);

  return (
    <div className="panel flex flex-col" data-testid="timeline-chart" data-metric={metric} data-points={timeline.length}>
      <header className="flex min-h-[2.75rem] items-center justify-between gap-3 pb-2 pt-3">
        <div className="flex items-center gap-2">
          <span className="panel-title">Timeline · 250 ms windows</span>
          <SyntheticChip show={!!synthetic} />
          {live && <span className="inline-flex items-center gap-1.5 text-[0.76rem] font-medium text-fg-muted"><span className="h-1.5 w-1.5 animate-pulseDot bg-fg" />live</span>}
        </div>
        <div className="flex items-center gap-4">
          <Segmented testId="timeline-metric" value={metric} onChange={setMetric} options={measured.map((m) => ({ value: m, label: m === "wake" ? "Wake-up" : "MsgSend RTT" }))} />
        </div>
      </header>
      <div ref={ref} className="relative pt-1" onMouseLeave={() => setHover(null)}>
        <svg width={W} height={H} className="block" role="img" aria-label={`${metric} latency timeline`}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const t = ((e.clientX - r.left - M.l) / plotW) * durationS * 1000;
            const i = Math.floor(t / 250);
            setHover(timeline.some((p) => p.i === i) ? i : null);
          }}>
          <defs>
            <clipPath id="tl-clip"><rect x={M.l} y={M.t - 4} width={plotW} height={plotH + 8} /></clipPath>
            <clipPath id="tl-reveal"><rect className="tl-reveal" x={M.l} y={M.t - 6} height={plotH + 12} width={revealW} /></clipPath>
          </defs>
          {/* over-budget zone */}
          <rect x={M.l} y={M.t} width={plotW} height={Math.max(0, y(budget) - M.t)} fill="#ee6a62" opacity={0.045} />
          <line x1={M.l} x2={M.l} y1={M.t} y2={M.t + plotH} stroke="#52534c" />
          <line x1={M.l} x2={M.l + plotW} y1={M.t + plotH} y2={M.t + plotH} stroke="#52534c" />
          {decades.map((v) => (
            <g key={v}>
              <line x1={M.l} x2={M.l + plotW} y1={y(v)} y2={y(v)} stroke="#2a2b27" />
              <line x1={M.l - 4} x2={M.l} y1={y(v)} y2={y(v)} stroke="#52534c" />
              <text x={M.l - 8} y={y(v) + 4} textAnchor="end" className="num" fontSize="11" fill="#8a877e">{fmtUs(v, units).replace(/\.0(?=\s)/, "").replace(".00", "")}</text>
            </g>
          ))}
          {xTicks.map((s) => (
            <g key={s}>
              <line x1={x(s * 1000)} x2={x(s * 1000)} y1={M.t + plotH} y2={M.t + plotH + 4} stroke="#52534c" />
              <text x={x(s * 1000)} y={H - M.b + MISS_H + 18} textAnchor="middle" className="num" fontSize="11" fill="#b3b0a6">{s}s</text>
            </g>
          ))}
          <g clipPath="url(#tl-clip)"><g clipPath="url(#tl-reveal)" className="tl-series">
            {area && <path d={area} fill="#a9b4bd" opacity={0.07} />}
            <path d={path("p50")} fill="none" stroke="#74766f" strokeWidth={1.25} />
            <path d={path("max")} fill="none" stroke="#a9b4bd" strokeWidth={1.1} strokeOpacity={0.95} />
            <path d={path("p99")} fill="none" stroke="#dfe3e6" strokeWidth={1.9} strokeLinejoin="round" />
            {timeline.filter((p) => k(p, "max") > budget).map((p) => (
              <circle key={p.i} cx={x(mid(p))} cy={y(k(p, "max"))} r={2.4} fill="#ee6a62" />
            ))}
          </g></g>
          {/* budget line */}
          <line x1={M.l} x2={M.l + plotW} y1={y(budget)} y2={y(budget)} stroke="#ee6a62" strokeWidth={1.25} strokeDasharray="6 4" />
          <rect x={M.l + plotW - 126} y={y(budget) - 19} width={122} height={15} fill="#101110" />
          <text x={M.l + plotW - 4} y={y(budget) - 7} textAnchor="end" className="num" fontSize="11" fontWeight="500" fill="#ee6a62">budget {fmtUs(budget, units).replace(/\.0(?=\s)/, "")}</text>
          {/* miss strip */}
          <text x={M.l - 8} y={M.t + plotH + 16} textAnchor="end" fontSize="10" fill="#8a877e" letterSpacing="0.6">MISSES</text>
          <rect x={M.l} y={M.t + plotH + 4} width={plotW} height={MISS_H - 4} fill="#141513" />
          {timeline.map((p) => {
            const m = missesOf(p);
            if (!m) return null;
            const h = Math.max(2, ((m / p.samples) / maxMissFrac) * (MISS_H - 4));
            return <rect key={p.i} data-miss={m} x={x(p.t_ms) + 0.5} y={M.t + plotH + MISS_H - h} width={barW} height={h} fill="#ee6a62" />;
          })}
          {/* hover */}
          {hp && <line x1={x(mid(hp))} x2={x(mid(hp))} y1={M.t} y2={M.t + plotH + MISS_H} stroke="#eceae3" strokeOpacity={0.35} />}
        </svg>
        {hp && (
          <div className="num pointer-events-none absolute top-3 z-10 border border-ink-600 bg-ink-850/95 px-3 py-2 text-[0.8rem] shadow-pop"
            style={{ left: Math.min(W - 200, Math.max(60, x(mid(hp)) + 14)) }}>
            <div className="font-semibold text-fg">t = {(hp.t_ms / 1000).toFixed(2)}–{((hp.t_ms + 250) / 1000).toFixed(2)} s</div>
            <div className="text-fg-muted">p50 <span className="text-fg">{fmtUs(k(hp, "p50"), units)}</span></div>
            <div className="text-trace">p99 <span className="text-fg">{fmtUs(k(hp, "p99"), units)}</span></div>
            <div className="text-data">max <span className="text-fg">{fmtUs(k(hp, "max"), units)}</span></div>
            <div className={missesOf(hp) ? "text-fail" : "text-fg-muted"}>misses {fmtInt(missesOf(hp))} / {fmtInt(hp.samples)}</div>
          </div>
        )}
        {timeline.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-fg-dim">Timeline fills in as 250 ms windows arrive…</div>
        )}
        <div className="absolute bottom-1 left-[4.2rem]"><Legend /></div>
        <div className="num absolute bottom-1 right-5 text-[0.75rem] text-fg-dim">
          {timeline.length} / {durationS * 4} windows · {fmtInt(totalMisses)} {metric} misses
        </div>
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="flex items-center gap-4 text-[0.76rem] text-fg-muted">
      <span className="flex items-center gap-1.5"><span className="h-[2px] w-4 bg-trace" />p99</span>
      <span className="flex items-center gap-1.5"><span className="h-px w-4 bg-data" />max</span>
      <span className="flex items-center gap-1.5"><span className="h-px w-4 bg-[#74766f]" />p50</span>
      <span className="flex items-center gap-1.5"><span className="h-2 w-2 bg-fail" />max over budget</span>
      <span className="flex items-center gap-1.5"><span className="h-0 w-4 border-t border-dashed border-fail" />budget</span>
    </div>
  );
}
