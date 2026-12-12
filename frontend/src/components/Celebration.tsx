"use client";
import { useEffect, useState } from "react";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { useStore } from "@/lib/store";

const COLORS = ["#7cc79a", "#eceae3", "#7cc79a", "#b3b0a6"];
const N = 10;

/** One small burst, the first time in the session a run flips from GATE FAIL to GATE PASS. CSS only. */
export function Celebration() {
  const pulse = useStore((s) => s.celebrationPulse);
  const reduced = useReducedMotion();
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (!pulse) return;
    setActive(pulse);
    const t = setTimeout(() => setActive(0), 1800);
    return () => clearTimeout(t);
  }, [pulse]);

  if (!active || reduced) return null;
  return (
    <div key={active} className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center overflow-visible" data-testid="celebration" aria-hidden>
      <span className="celebration-ring absolute h-10 w-10 rounded-full border border-pass" />
      {Array.from({ length: N }, (_, i) => {
        const a = (i / N) * Math.PI * 2 + (i % 2 ? 0.12 : 0);
        const r = 78 + (i % 3) * 12;
        const style = {
          "--dx": `calc(${Math.cos(a) * r}px)`,
          "--dy": `${Math.sin(a) * r}px`,
          "--rot": `${(i * 47) % 360}deg`,
          background: COLORS[i % COLORS.length],
          animationDelay: `${(i % 3) * 25}ms`,
        } as React.CSSProperties;
        return <span key={i} className="celebration-bit absolute h-1.5 w-1.5 rounded-[1px]" style={style} />;
      })}
      <span className="celebration-label num absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap border border-pass/60 bg-ink-950 px-2 py-0.5 text-[0.7rem] font-semibold tracking-[0.1em] text-pass">
        FAIL → PASS
      </span>
    </div>
  );
}
