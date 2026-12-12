import { describe, expect, it } from "vitest";
import { evaluateGate, missesFromHistogram } from "../src/lib/gate";
import { MOCK } from "./helpers";

describe("client gate evaluation (mock mode)", () => {
  for (const [id, run] of Object.entries(MOCK.runs)) {
    it(`reproduces the stored gate of ${id}`, () => {
      const baseline = run.gate_config.baseline_run_id ? MOCK.runs[run.gate_config.baseline_run_id].metrics : undefined;
      const g = evaluateGate(run.metrics, run.gate_config, { baseline, evaluatedAt: run.gate!.evaluated_at });
      expect(g.passed).toBe(run.gate!.passed);
      expect(g.summary).toBe(run.gate!.summary);
      expect(g.rules.map((r) => [r.id, r.limit, r.actual, r.passed])).toEqual(run.gate!.rules.map((r) => [r.id, r.limit, r.actual, r.passed]));
      expect(g.rules.map((r) => r.description)).toEqual(run.gate!.rules.map((r) => r.description));
    });
  }
  it("counts misses from whole buckets at or above the budget", () => {
    const h = MOCK.runs.run_a1f3c9d2.metrics!.wake!.histogram;
    expect(missesFromHistogram(h, 200)).toBe(2954);
    expect(missesFromHistogram(h, 10000)).toBe(0);
  });
});
