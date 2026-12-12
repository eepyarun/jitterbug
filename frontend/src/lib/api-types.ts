import type {
  Comparison, Explanation, GateConfig, GateResult, Health, ListRunsQuery, Options, Run, RunList,
  StartRunRequest, StreamEvent, Target,
} from "./types";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details: Record<string, unknown> | null;
  constructor(status: number, code: string, message: string, details: Record<string, unknown> | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface Subscription {
  close(): void;
}

export interface SubscribeHandlers {
  onEvent(e: StreamEvent): void;
  /** connection-level problem (EventSource error); the client may keep retrying */
  onConnectionError?(message: string, fatal: boolean): void;
}

/** One facade, two implementations (live http + USE_MOCK). Shapes match docs/API_CONTRACT.md exactly. */
export interface ApiClient {
  readonly kind: "http" | "mock";
  getHealth(): Promise<Health>;
  getOptions(): Promise<Options>;
  getTarget(): Promise<Target>;
  listRuns(q?: ListRunsQuery): Promise<RunList>;
  getRun(id: string): Promise<Run>;
  startRun(body: StartRunRequest): Promise<Run>;
  stopRun(id: string): Promise<Run>;
  deleteRun(id: string): Promise<void>;
  compare(a: string, b: string): Promise<Comparison>;
  explain(runId: string, compareTo?: string | null): Promise<Explanation>;
  regate(id: string, gate: Partial<GateConfig>): Promise<GateResult>;
  subscribe(runId: string, handlers: SubscribeHandlers): Subscription;
}
