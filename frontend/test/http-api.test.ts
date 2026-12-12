import { describe, expect, it } from "vitest";
import { ApiError } from "../src/lib/api-types";
import { createHttpApi } from "../src/lib/http-api";
import { MOCK } from "./helpers";

function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === null ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

describe("http api client", () => {
  it("POSTs the contract request body to /api/runs", async () => {
    const { f, calls } = fakeFetch(202, MOCK.responses["POST /api/runs"]["202"]);
    const api = createHttpApi("http://localhost:4000/", f);
    const body = MOCK.responses["POST /api/runs"].request_example as object;
    const run = await api.startRun(body);
    expect(run.status).toBe("starting");
    expect(calls[0].url).toBe("http://localhost:4000/api/runs");
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual(body);
  });

  it("maps contract error bodies to ApiError", async () => {
    const { f } = fakeFetch(503, MOCK.responses["POST /api/runs"]["503"]);
    const e = await createHttpApi("http://x", f).startRun({}).catch((x) => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e.code).toBe("TARGET_UNREACHABLE");
    expect(e.status).toBe(503);
    expect(e.message).toMatch(/Cannot reach the QNX probe/);
  });

  it("builds query strings and handles 204", async () => {
    const { f, calls } = fakeFetch(200, MOCK.comparisons["run_a1f3c9d2|run_7be04d11"]);
    const api = createHttpApi("http://x", f);
    await api.compare("run_a1f3c9d2", "run_7be04d11");
    expect(calls[0].url).toBe("http://x/api/compare?a=run_a1f3c9d2&b=run_7be04d11");
    await api.listRuns({ limit: 10, status: "running" });
    expect(calls[1].url).toBe("http://x/api/runs?limit=10&status=running");
    await api.explain("run_a1f3c9d2");
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({ run_id: "run_a1f3c9d2" });
    const del = fakeFetch(204, null);
    await expect(createHttpApi("http://x", del.f).deleteRun("run_a1f3c9d2")).resolves.toBeUndefined();
    expect(del.calls[0].init?.method).toBe("DELETE");
  });

  it("reports network failures with a helpful message", async () => {
    const f = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    const e = await createHttpApi("http://localhost:4000", f).getOptions().catch((x) => x);
    expect(e.code).toBe("NETWORK");
    expect(e.message).toMatch(/localhost:4000/);
  });
});
