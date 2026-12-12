import { beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api-types";
import { createMockApi } from "../src/lib/mock-api";
import type { Run, StreamEvent } from "../src/lib/types";
import { MOCK, clone } from "./helpers";

const make = () => createMockApi({ load: async () => clone(MOCK), latencyMs: 0, explainDelayMs: 0, speed: 200 });

function collect(api: ReturnType<typeof make>, id: string, until: (e: StreamEvent) => boolean = (e) => ["completed", "aborted", "failed"].includes(e.type)) {
  return new Promise<StreamEvent[]>((resolve, reject) => {
    const events: StreamEvent[] = [];
    const sub = api.subscribe(id, {
      onEvent: (e) => {
        events.push(e);
        if (until(e)) { sub.close(); resolve(events); }
      },
      onConnectionError: (m, fatal) => fatal && reject(new Error(m)),
    });
  });
}

async function expectApiError(p: Promise<unknown>, status: number, code: string) {
  const e = await p.then(() => null, (x) => x);
  expect(e).toBeInstanceOf(ApiError);
  expect((e as ApiError).status).toBe(status);
  expect((e as ApiError).code).toBe(code);
  return e as ApiError;
}

describe("mock api (USE_MOCK)", () => {
  let api: ReturnType<typeof make>;
  beforeEach(() => { api = make(); });

  it("serves options, target, health and the run list from MOCK_DATA", async () => {
    const o = await api.getOptions();
    expect(o.workloads).toHaveLength(3);
    expect(o.presets.map((p) => p.id)).toEqual(["default-rr10", "tuned-fifo60", "tuned-fifo60-pinned"]);
    expect((await api.getTarget()).kind).toBe("simulated");
    expect((await api.getHealth()).status).toBe("ok");
    const list = await api.listRuns();
    expect(list.items.map((r) => r.id)).toEqual(["run_e93b6a50", "run_7be04d11", "run_a1f3c9d2", "run_c5d20e87"]);
    expect((await api.listRuns({ workload: "idle" })).items).toHaveLength(1);
    await expectApiError(api.listRuns({ limit: 0 }), 422, "VALIDATION_FAILED");
  });

  it("starts the matching scenario and replays its stream to the stored final run", async () => {
    const run = await api.startRun({ preset: "default-rr10", config: { workload: "cpu_stress" }, gate: { wake_budget_us: 200, rtt_budget_us: 150 } });
    expect(run).toMatchObject({ id: "run_a1f3c9d2", status: "starting", metrics: null, gate: null, timeline: [], spikes: [] });
    expect(run.label).toBe("Default (SCHED_RR, prio 10) · CPU stress");
    const err = await expectApiError(api.startRun({}), 409, "RUN_ALREADY_ACTIVE");
    expect(err.details).toEqual({ active_run_id: "run_a1f3c9d2" });

    const events = await collect(api, run.id);
    expect(events[0].type).toBe("snapshot");
    expect(events.at(-2)!.type).toBe("gate");
    expect(events.at(-1)!.type).toBe("completed");
    const seqs = events.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(events.filter((e) => e.type === "window")).toHaveLength(60); // densified from the 5 recorded windows
    expect(events.some((e) => e.type === "spike")).toBe(true);
    const final = (events.at(-1) as { run: Run }).run;
    const stored = MOCK.runs.run_a1f3c9d2;
    expect({ ...final, label: stored.label, created_at: stored.created_at }).toEqual(stored);
    expect(final.gate!.summary).toMatch(/^FAIL: 6 of 6/);

    // history keeps a single entry for the replayed scenario, newest first
    const list = await api.listRuns();
    expect(list.total).toBe(4);
    expect(list.items[0].id).toBe("run_a1f3c9d2");
  });

  it("maps workload/policy to scenarios, with the idle run as fallback", async () => {
    const cases: [object, string][] = [
      [{ preset: "tuned-fifo60" }, "run_7be04d11"],
      [{ config: { workload: "idle" } }, "run_c5d20e87"],
      [{ config: { workload: "io_stress" } }, "run_e93b6a50"],
      [{ config: { workload: "cpu_stress", policy: "SCHED_OTHER" } }, "run_c5d20e87"],
    ];
    for (const [body, id] of cases) {
      api._reset();
      expect((await api.startRun(body)).id).toBe(id);
    }
  });

  it("returns contract errors for invalid input", async () => {
    const e = await expectApiError(api.startRun({ config: { priority: 300 } }), 422, "VALIDATION_FAILED");
    expect(e.message).toBe("config.priority must be an integer between 1 and 63");
    expect(e.details).toEqual({ field: "config.priority", value: 300 });
    await expectApiError(api.startRun({ gate: { baseline_run_id: "run_00000000" } }), 404, "BASELINE_NOT_FOUND");
    await expectApiError(api.startRun({ preset: "nope" }), 422, "VALIDATION_FAILED");
    await expectApiError(api.getRun("run_deadbeef"), 404, "RUN_NOT_FOUND");
    await expectApiError(api.stopRun("run_a1f3c9d2"), 409, "RUN_NOT_ACTIVE");
  });

  it("compares via the $lookup and validates ids", async () => {
    const c = await api.compare("run_a1f3c9d2", "run_7be04d11");
    expect(c.verdict.headline).toBe(MOCK.comparisons["run_a1f3c9d2|run_7be04d11"].verdict.headline);
    expect(c.config_diff.map((d) => d.field)).toEqual(["policy", "priority", "mlockall"]);
    await expectApiError(api.compare("run_a1f3c9d2", "run_a1f3c9d2"), 422, "VALIDATION_FAILED");
    await expectApiError(api.compare("run_a1f3c9d2", "run_deadbeef"), 404, "RUN_NOT_FOUND");
  });

  it("explains a run or a pair, falling back to the single-run explanation", async () => {
    const e = await api.explain("run_a1f3c9d2");
    expect(e.findings.some((f) => f.severity === "critical")).toBe(true);
    expect(e.suggestions[0].config_patch).toMatchObject({ policy: "SCHED_FIFO", priority: 60 });
    expect(e.provider).toBe("mock");
    expect((await api.explain("run_a1f3c9d2", "run_7be04d11")).id).toBe("exp_a1f3c9d2_vs_7be04d11");
    expect((await api.explain("run_7be04d11", "run_c5d20e87")).id).toBe(MOCK.explanations.run_7be04d11.id);
    await expectApiError(api.explain("run_deadbeef"), 404, "RUN_NOT_FOUND");
  });

  it("re-evaluates the gate at other budgets", async () => {
    const same = await api.regate("run_a1f3c9d2", {});
    expect(same.summary).toBe(MOCK.runs.run_a1f3c9d2.gate!.summary);
    const loose = await api.regate("run_a1f3c9d2", { wake_budget_us: 5000, rtt_budget_us: 5000 });
    expect(loose.rules.find((r) => r.id === "wake.p999")!.passed).toBe(true);
    expect(loose.rules.find((r) => r.id === "wake.miss_ratio")!.actual).toBe(0);
    await expectApiError(api.regate("run_a1f3c9d2", { wake_budget_us: -1 }), 422, "VALIDATION_FAILED");
  });

  it("stops a run: stopping then aborted with partial data and a gate", async () => {
    const run = await api.startRun({ preset: "default-rr10" });
    const events = await new Promise<StreamEvent[]>((resolve) => {
      const evs: StreamEvent[] = [];
      let stopped = false;
      api.subscribe(run.id, {
        onEvent: (e) => {
          evs.push(e);
          if (!stopped && e.type === "histogram") {
            stopped = true;
            void api.stopRun(run.id).then((r) => expect(r.status).not.toBe("completed"));
          }
          if (e.type === "aborted") resolve(evs);
        },
      });
    });
    const states = events.filter((e) => e.type === "status").map((e) => (e as { state: string }).state);
    expect(states).toContain("stopping");
    const final = (events.at(-1) as { run: Run }).run;
    expect(final.status).toBe("aborted");
    expect(final.progress.pct).toBeLessThan(100);
    expect(final.gate).not.toBeNull();
    expect((await api.getRun(run.id)).status).toBe("aborted");
    const c = await api.compare("run_7be04d11", run.id); // computed, not the stored full-run comparison
    expect(c.b.status).toBe("aborted");
  });

  it("deletes finished runs only for this session", async () => {
    await api.deleteRun("run_c5d20e87");
    expect((await api.listRuns()).total).toBe(3);
    await expectApiError(api.getRun("run_c5d20e87"), 404, "RUN_NOT_FOUND");
  });

  it("streams a finished run as snapshot + completed", async () => {
    const events = await collect(api, "run_7be04d11");
    expect(events.map((e) => e.type)).toEqual(["snapshot", "completed"]);
  });
});
