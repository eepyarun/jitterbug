"use client";
import { useEffect, useRef, useState } from "react";
import { deriveMascotState, SPIKE_REACTION_MS } from "@/lib/mascot";
import { useStore } from "@/lib/store";
import { Mascot } from "./BugMark";

export function MascotLogo() {
  const run = useStore((s) => s.live?.run ?? null);
  const spikePulse = useStore((s) => s.spikePulse);
  const [spiking, setSpiking] = useState(false);
  const seen = useRef(spikePulse);

  useEffect(() => {
    if (spikePulse === seen.current) return;
    seen.current = spikePulse;
    setSpiking(true);
    const t = setTimeout(() => setSpiking(false), SPIKE_REACTION_MS);
    return () => clearTimeout(t);
  }, [spikePulse]);

  const state = deriveMascotState({ status: run?.status ?? null, gatePassed: run?.gate ? run.gate.passed : null, spiking });
  return <Mascot key={state === "spike" ? `spike-${spikePulse}` : state} state={state} />;
}
