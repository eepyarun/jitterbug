import { describe, expect, it } from "vitest";
import { applyPatch, deepMerge, matchPreset } from "../src/lib/config";
import type { Options } from "../src/lib/types";
import { MOCK } from "./helpers";

const options = MOCK.responses["GET /api/options"]["200"] as Options;
describe("config helpers", () => {
  it("merges defaults <- preset <- config", () => {
    const c = deepMerge(options.defaults.config, options.presets[1].config_patch, { duration_s: 30, stress: { priority: 5 } });
    expect(c).toMatchObject({ policy: "SCHED_FIFO", priority: 60, mlockall: true, duration_s: 30, stress: { threads: null, priority: 5, policy: "SCHED_RR" } });
    expect(options.defaults.config.duration_s).toBe(15); // not mutated
  });
  it("applies an AI config_patch and recognises the resulting preset", () => {
    const base = MOCK.runs.run_a1f3c9d2.config;
    const patched = applyPatch(base, MOCK.explanations.run_a1f3c9d2.suggestions[0].config_patch);
    expect(matchPreset(patched, options.presets)?.id).toBe("tuned-fifo60");
    expect(matchPreset(base, options.presets)?.id).toBe("default-rr10");
    expect(matchPreset({ ...patched, runmask: 1 }, options.presets)?.id).toBe("tuned-fifo60-pinned");
    expect(matchPreset({ ...base, priority: 33 }, options.presets)).toBeNull();
  });
});
