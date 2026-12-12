import { describe, expect, it } from "vitest";
import { deriveMascotState, nextCelebration, prefersReducedMotion, verdictOf, type CelebrationMemory } from "../src/lib/mascot";
import { MOCK } from "./helpers";

describe("mascot state", () => {
  it("is idle before any run", () => {
    expect(deriveMascotState({ status: null, gatePassed: null, spiking: false })).toBe("idle");
  });
  it("jitters while a run is live and reacts to spikes", () => {
    for (const status of ["queued", "starting", "running", "stopping"] as const) {
      expect(deriveMascotState({ status, gatePassed: null, spiking: false })).toBe("live");
      expect(deriveMascotState({ status, gatePassed: null, spiking: true })).toBe("spike");
    }
  });
  it("is caught on GATE PASS and settled on FAIL, aborted or failed runs", () => {
    expect(deriveMascotState({ status: "completed", gatePassed: true, spiking: false })).toBe("caught");
    expect(deriveMascotState({ status: "completed", gatePassed: false, spiking: false })).toBe("settled");
    expect(deriveMascotState({ status: "aborted", gatePassed: true, spiking: true })).toBe("settled");
    expect(deriveMascotState({ status: "failed", gatePassed: null, spiking: false })).toBe("settled");
  });
  it("matches the mock runs used in the demo", () => {
    const a = MOCK.runs.run_a1f3c9d2, b = MOCK.runs.run_7be04d11;
    expect(deriveMascotState({ status: a.status, gatePassed: a.gate!.passed, spiking: false })).toBe("settled");
    expect(deriveMascotState({ status: b.status, gatePassed: b.gate!.passed, spiking: false })).toBe("caught");
    expect(verdictOf(a)).toBe("fail");
    expect(verdictOf(b)).toBe("pass");
    expect(verdictOf({ status: "running", gate: b.gate })).toBeNull();
  });
});

describe("FAIL -> PASS celebration", () => {
  const run = (mem: CelebrationMemory, ...verdicts: ("pass" | "fail" | null)[]) => {
    const fired: number[] = [];
    verdicts.forEach((v, i) => {
      const r = nextCelebration(mem, v);
      mem = r.mem;
      if (r.celebrate) fired.push(i);
    });
    return { mem, fired };
  };
  const fresh: CelebrationMemory = { previous: null, celebrated: false };

  it("fires once, on the first flip from FAIL to PASS", () => {
    expect(run(fresh, "fail", "pass").fired).toEqual([1]);
    expect(run(fresh, "fail", "pass", "fail", "pass").fired).toEqual([1]);
  });
  it("does not fire for a first PASS, repeated verdicts or PASS -> FAIL", () => {
    expect(run(fresh, "pass").fired).toEqual([]);
    expect(run(fresh, "pass", "pass", "fail", "fail").fired).toEqual([]);
  });
  it("ignores runs without a verdict", () => {
    expect(run(fresh, "fail", null, "pass").fired).toEqual([2]);
  });
});

describe("reduced motion", () => {
  it("reads the media query and defaults to motion allowed", () => {
    expect(prefersReducedMotion({ matches: true })).toBe(true);
    expect(prefersReducedMotion({ matches: false })).toBe(false);
    expect(prefersReducedMotion(null)).toBe(false);
  });
  it("the stylesheet disables mascot, toast and celebration motion under prefers-reduced-motion", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    const blocks = css.split("@media (prefers-reduced-motion: reduce)").slice(1).join("\n");
    expect(blocks).toMatch(/animation-duration:\s*0\.001ms\s*!important/);
    expect(blocks).toMatch(/\.mascot \.bug-body[^{]*\{[^}]*animation:\s*none\s*!important/);
    expect(blocks).toMatch(/\.celebration-bit[^{]*\{[^}]*display:\s*none\s*!important/);
  });
});
