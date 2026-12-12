import { ApiError, type ApiClient, type SubscribeHandlers, type Subscription } from "./api-types";
import {
  STREAM_EVENT_NAMES, TERMINAL_EVENTS, type ApiErrorBody, type Comparison, type Explanation, type GateConfig,
  type GateResult, type Health, type ListRunsQuery, type Options, type Run, type RunList, type StartRunRequest,
  type StreamEvent, type Target,
} from "./types";

export function createHttpApi(baseUrl: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): ApiClient {
  const base = baseUrl.replace(/\/+$/, "");

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
    } catch (e) {
      throw new ApiError(0, "NETWORK", `Cannot reach the Jitterbug backend at ${base} (${(e as Error).message}). Start it with \`npm run dev\` or use \`npm run dev:mock\`.`);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON */
    }
    if (!res.ok) {
      const err = (json as ApiErrorBody | null)?.error;
      throw new ApiError(res.status, err?.code ?? "INTERNAL", err?.message ?? `HTTP ${res.status} ${res.statusText}`, err?.details ?? null);
    }
    return json as T;
  }

  const qs = (q: Record<string, unknown>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
    const s = p.toString();
    return s ? `?${s}` : "";
  };

  return {
    kind: "http",
    getHealth: () => request<Health>("GET", "/api/health"),
    getOptions: () => request<Options>("GET", "/api/options"),
    getTarget: () => request<Target>("GET", "/api/target"),
    listRuns: (q: ListRunsQuery = {}) => request<RunList>("GET", `/api/runs${qs({ ...q })}`),
    getRun: (id) => request<Run>("GET", `/api/runs/${encodeURIComponent(id)}`),
    startRun: (body: StartRunRequest) => request<Run>("POST", "/api/runs", body),
    stopRun: (id) => request<Run>("POST", `/api/runs/${encodeURIComponent(id)}/stop`),
    deleteRun: (id) => request<void>("DELETE", `/api/runs/${encodeURIComponent(id)}`),
    compare: (a, b) => request<Comparison>("GET", `/api/compare${qs({ a, b })}`),
    explain: (runId, compareTo) =>
      request<Explanation>("POST", "/api/explain", compareTo ? { run_id: runId, compare_to: compareTo } : { run_id: runId }),
    regate: (id, gate: Partial<GateConfig>) => request<GateResult>("POST", `/api/runs/${encodeURIComponent(id)}/gate`, gate),
    subscribe: (runId, handlers) => subscribeSse(`${base}/api/runs/${encodeURIComponent(runId)}/stream`, handlers),
  };
}

export function subscribeSse(url: string, handlers: SubscribeHandlers): Subscription {
  if (typeof EventSource === "undefined") {
    handlers.onConnectionError?.("EventSource is not available in this environment", true);
    return { close() {} };
  }
  const es = new EventSource(url);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    es.close();
  };
  const handle = (name: string) => (ev: MessageEvent) => {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(ev.data);
    } catch {
      return;
    }
    const type = (data.type as string) ?? name;
    handlers.onEvent({ ...data, type } as StreamEvent);
    if ((TERMINAL_EVENTS as readonly string[]).includes(type)) close();
  };
  for (const name of STREAM_EVENT_NAMES) es.addEventListener(name, handle(name) as EventListener);
  es.onmessage = handle("message"); // unnamed events: tolerated, routed by data.type
  es.onerror = () => {
    if (closed) return;
    const fatal = es.readyState === EventSource.CLOSED;
    handlers.onConnectionError?.(fatal ? "Live stream closed by the server" : "Live stream interrupted, reconnecting…", fatal);
  };
  return { close };
}
