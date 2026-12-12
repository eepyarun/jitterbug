// Pure state logic for the header bug mascot and the FAIL -> PASS celebration.
// Kept free of React so it can be unit-tested (test/mascot.test.ts).
import type { Run } from "./types";
import { ACTIVE_STATUSES } from "./types";

export type MascotState =
  | "idle" // no run yet: still
  | "live" // run active: subtle jitter
  | "spike" // spike event just landed: brief stronger jitter
  | "settled" // run ended without a PASS (FAIL, aborted, failed)
  | "caught"; // run ended with GATE PASS: quick "caught" squash

export interface MascotInput {
  status: Run["status"] | null;
  gatePassed: boolean | null;
  /** spike reaction window is open */
  spiking: boolean;
}

export const SPIKE_REACTION_MS = 650;

export function deriveMascotState({ status, gatePassed, spiking }: MascotInput): MascotState {
  if (status === null) return "idle";
  if (ACTIVE_STATUSES.includes(status)) return spiking ? "spike" : "live";
  if (status === "completed" && gatePassed === true) return "caught";
  return "settled";
}

export type Verdict = "pass" | "fail" | null;

export function verdictOf(run: Pick<Run, "status" | "gate"> | null | undefined): Verdict {
  if (!run || ACTIVE_STATUSES.includes(run.status) || !run.gate) return null;
  return run.gate.passed ? "pass" : "fail";
}

export interface CelebrationMemory {
  /** verdict of the last finished run seen */
  previous: Verdict;
  /** the FAIL -> PASS celebration already played in this session */
  celebrated: boolean;
}

/**
 * Celebrate only the first time, in this session, a finished run's verdict goes FAIL -> PASS.
 * `previous` is updated even after the celebration was used, so a later PASS without a FAIL in
 * between never triggers it.
 */
export function nextCelebration(mem: CelebrationMemory, verdict: Verdict): { mem: CelebrationMemory; celebrate: boolean } {
  if (verdict === null) return { mem, celebrate: false };
  const flip = mem.previous === "fail" && verdict === "pass";
  const celebrate = flip && !mem.celebrated;
  return { mem: { previous: verdict, celebrated: mem.celebrated || celebrate }, celebrate };
}

/** True when the user asked the OS for reduced motion (false on the server). */
export function prefersReducedMotion(mq: { matches: boolean } | null | undefined = typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null): boolean {
  return !!mq?.matches;
}
