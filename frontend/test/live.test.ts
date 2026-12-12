import { describe, expect, it } from "vitest";
import { applyEvent, initLive, insertSpike } from "../src/lib/live";
import type { StreamEvent } from "../src/lib/types";
import { MOCK } from "./helpers";

describe("live reducer", () => {
  it("folds a recorded stream into the final stored run", () => {
    for (const [id, rep] of Object.entries(MOCK.stream_replays)) {
      const first = rep.events[0].data.run as never;
      let st = initLive(first);
      let sawSpike = false;
      for (const ev of rep.events) {
        st = applyEvent(st, { ...ev.data, type: ev.event } as StreamEvent);
        if (ev.event === "spike") sawSpike = true;
        if (ev.event === "histogram") expect(st.run.metrics).not.toBeNull();
      }
      expect(st.run).toEqual(MOCK.runs[id]);
      expect(st.cumulative.wake?.misses).toBe(MOCK.runs[id].metrics!.wake!.misses);
      expect(typeof sawSpike).toBe("boolean");
    }
  });
  it("tracks status, windows and cumulative counters while running", () => {
    const rep = MOCK.stream_replays.run_a1f3c9d2.events;
    let st = initLive(rep[0].data.run as never);
    for (const ev of rep.slice(0, 4)) st = applyEvent(st, { ...ev.data, type: ev.event } as StreamEvent);
    expect(st.run.status).toBe("running");
    expect(st.run.timeline).toHaveLength(1);
    expect(st.cumulative.wake).toEqual({ count: 1000, max_us: 4077.6, misses: 229 });
    expect(st.run.samples.wake).toBe(1000);
    expect(st.run.progress.pct).toBe(6.7);
  });
  it("ignores events for other runs and unknown event types", () => {
    const run = MOCK.runs.run_c5d20e87;
    const st = initLive(run);
    expect(applyEvent(st, { type: "status", run_id: "run_other", seq: 1, state: "failed", message: "x" })).toBe(st);
    const unknown = applyEvent(st, { type: "whatever", run_id: run.id, seq: 9 } as unknown as StreamEvent);
    expect(unknown.run).toBe(st.run);
  });
  it("keeps the top 10 spikes ranked", () => {
    let spikes = MOCK.runs.run_7be04d11.spikes;
    spikes = insertSpike(spikes, { metric: "rtt", latency_us: 500, t_ms: 1, index: 1, over_budget_us: 350 });
    expect(spikes).toHaveLength(10);
    expect(spikes[0]).toMatchObject({ rank: 1, latency_us: 500 });
    expect(spikes.map((s) => s.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});
