# Jitterbug: API Contract (v1.0)

Source of truth for every schema and endpoint. `docs/SPEC.md` says what to build; this file says exactly what goes over the wire.
Matching example payloads for **every** response in this file are in `docs/MOCK_DATA.json` (see "Mock data map" at the end).
Any change to this file after Phase 1 must be logged in `docs/CHANGES.md` and flagged to the Boss (see SPEC section 12).

Conventions
- Base URL: `http://localhost:4000` (backend, env `PORT`). All REST paths start with `/api`. JSON in, JSON out, UTF-8, `Content-Type: application/json`.
- Timestamps: ISO 8601 UTC with `Z`, second precision (e.g. `2026-12-11T06:10:02Z`).
- Latencies in the REST/SSE API are **microseconds (`_us`)**, numbers with at most 1 decimal. On the target wire they are **integer nanoseconds (`_ns`)**.
- `t_ms` = milliseconds since the run's probe start (`t0`); sample `k` has nominal time `k * period_us / 1000` ms.
- IDs: runs are `run_` + 8 lowercase hex chars (e.g. `run_a1f3c9d2`).
- CORS: backend sends `Access-Control-Allow-Origin: $CORS_ORIGIN` (default `http://localhost:3000`) on every response, including SSE.
- Unknown JSON fields in requests are ignored; missing optional fields take the defaults from `GET /api/options` (`defaults.config`, `defaults.gate`).

## 1. Error format (all non-2xx JSON responses)

```json
{ "error": { "code": "VALIDATION_FAILED", "message": "human readable", "details": { "field": "config.priority", "value": 300 } } }
```

`details` may be `null`. Error codes used: `VALIDATION_FAILED` (422), `RUN_NOT_FOUND` (404), `BASELINE_NOT_FOUND` (404), `RUN_ALREADY_ACTIVE` (409), `RUN_ACTIVE` (409), `RUN_NOT_ACTIVE` (409), `RUN_NOT_FINISHED` (409), `TARGET_UNREACHABLE` (503), `INTERNAL` (500).

## 2. Shared types (TypeScript notation; `T | null` means the key is always present)

```ts
type Workload = "idle" | "cpu_stress" | "io_stress";
type Policy   = "SCHED_FIFO" | "SCHED_RR" | "SCHED_OTHER";
type Metric   = "wake" | "rtt";   // wake = periodic wake-up latency; rtt = MsgSend/MsgReceive/MsgReply round trip
type RunStatus = "queued" | "starting" | "running" | "stopping" | "completed" | "failed" | "aborted";
type TargetKind = "qnx-qemu" | "qnx-hw" | "simulated";

interface RunConfig {                 // the probe configuration (what the user tunes)
  workload: Workload;                 // default "cpu_stress"
  policy: Policy;                     // default "SCHED_RR"
  priority: number;                   // int 1..63, default 10
  runmask: number | null;             // CPU affinity bitmask (1 = CPU0), null = any CPU
  mlockall: boolean;                  // default false
  period_us: number;                  // sampling period, 100..100000, default 1000
  payload_bytes: number;              // message payload for rtt, 8..4096, default 64
  duration_s: number;                 // 5..120, default 15
  stress: { threads: number | null;   // null = one per CPU
            priority: number;         // 1..63, default 10
            policy: Policy };         // default "SCHED_RR"
  measure: Metric[];                  // default ["wake","rtt"]; non-empty
}

interface GateConfig {                // the "latency budget" + CI gate thresholds
  wake_budget_us: number;             // > 0, default 200
  rtt_budget_us: number;              // > 0, default 150
  max_miss_ratio: number;             // 0..1, default 0.001 (0.1 %)
  hard_limit_multiplier: number;      // >= 1, default 5 (max latency must be <= budget * this)
  baseline_run_id: string | null;     // optional regression check vs another completed run
  max_regression_pct: number;         // >= 0, default 20 (p99.9 may be at most this % worse than baseline)
}

interface Histogram { edges_us: number[]; counts: number[] }   // counts.length === edges_us.length
// bucket i covers [edges_us[i], edges_us[i+1]) ; the last bucket covers [edges_us[last], +inf).
// edges_us is always the fixed array in GET /api/options -> hist_edges_us:
// [0,5,10,15,20,30,40,50,75,100,150,200,300,500,750,1000,2000,5000,10000]

interface MetricStats {
  count: number;
  min_us: number; mean_us: number; stddev_us: number;       // stddev = population stddev
  p50_us: number; p90_us: number; p99_us: number; p999_us: number; max_us: number;
  jitter_p999_us: number;             // p999_us - p50_us  (our definition of "jitter")
  budget_us: number;                  // the budget used for misses
  misses: number;                     // samples with latency_us > budget_us (strictly greater)
  miss_ratio: number;                 // misses / count, 6 decimals
  longest_miss_streak: number;        // longest run of consecutive missed samples
  histogram: Histogram;
}
// Percentiles use the nearest-rank method on the sorted samples: p-th = sorted[ceil(p/100 * N) - 1].

interface TimelinePoint {             // one 250 ms window
  i: number; t_ms: number; samples: number;       // t_ms = window start; i = t_ms / 250
  wake_p50_us: number; wake_p99_us: number; wake_max_us: number; wake_misses: number;
  rtt_p50_us: number;  rtt_p99_us: number;  rtt_max_us: number;  rtt_misses: number;
}   // fields for an unmeasured metric are 0

interface Spike {                     // top 10 worst samples of the run, both metrics merged, rank 1 = worst case
  rank: number; metric: Metric; latency_us: number; t_ms: number; index: number; over_budget_us: number; // max(0, latency - budget)
}

interface GateRule {
  id: string;                         // "wake.miss_ratio" | "wake.p999" | "wake.max" | "wake.baseline_p999" and the same four for "rtt"
  metric: Metric; description: string;
  comparator: "<=";                   // always "<=" in v1 (actual must be <= limit)
  limit: number; actual: number; unit: "us" | "ratio"; passed: boolean;
}
interface GateResult {
  passed: boolean;                    // true iff every rule passed
  evaluated_at: string; config: GateConfig; rules: GateRule[];
  summary: string;                    // "PASS: all 8 rules satisfied" | "FAIL: 3 of 6 rules failed (id, id, id)"
}
// Rules per measured metric: miss_ratio (<= max_miss_ratio), p999 (<= budget), max (<= budget * hard_limit_multiplier),
// and baseline_p999 (<= baseline.p999 * (1 + max_regression_pct/100)) only when baseline_run_id is set.

interface TargetInfo {                // snapshot of the target a run used
  kind: TargetKind; host: string; port: number;
  os: string; os_release: string;     // "QNX Neutrino" / "8.0.0" from uname; simulated: "QNX Neutrino (simulated)" / "8.0.0-sim"
  arch: string; hostname: string; cpus: number;
  cycles_per_sec: number; clock_res_ns: number;   // from ClockCycles frequency (SYSPAGE qtime) and clock_getres(CLOCK_MONOTONIC)
  probe_version: string; proto: number;           // wire protocol version, 1
}

interface Run {
  id: string; label: string; preset: string | null;   // preset id from options.presets or null for custom
  status: RunStatus;
  created_at: string; started_at: string | null; finished_at: string | null;
  target: TargetInfo; config: RunConfig; gate_config: GateConfig;
  progress: { elapsed_s: number; duration_s: number; pct: number };
  samples: { wake: number; rtt: number; dropped: number };   // dropped = samples the target could not send (buffer overflow)
  metrics: { wake?: MetricStats; rtt?: MetricStats } | null; // null until the first window; partial (so far) while running. Keys only for measured metrics.
  timeline: TimelinePoint[];          // grows while running
  spikes: Spike[];                    // top 10 so far
  gate: GateResult | null;            // set when status is completed (and for aborted runs that have data)
  error: { code: string; message: string } | null;           // set when status === "failed"
}

interface RunSummary {                // used in lists and comparisons
  id: string; label: string; status: RunStatus; created_at: string; finished_at: string | null;
  source: TargetKind; config: RunConfig;
  gate_passed: boolean | null; gate_failed_rules: number | null;
  headline: { wake_p50_us: number; wake_p999_us: number; wake_max_us: number; wake_misses: number;
              rtt_p50_us: number;  rtt_p999_us: number;  rtt_max_us: number;  rtt_misses: number; samples: number };
}
```

## 3. Endpoints

### GET /api/health
Liveness and mode. Never fails if the process is up.

Response 200:
```json
{ "status": "ok", "version": "0.1.0", "mode": "simulated", "time": "2026-12-11T06:00:00Z", "uptime_s": 42,
  "target_connected": true, "ai_provider": "mock", "store": { "runs": 4 } }
```
`mode`: `"live"` (a real `TARGET_HOST` is configured) or `"simulated"` (in-process fake probe).

| Status | Meaning |
|---|---|
| 200 | OK |

### GET /api/target
Target status. The collector tries a probe handshake (`hello`) with a 2 s timeout and caches the result for 5 s. A down target is **not** an HTTP error.

Response 200 (`Target`): `TargetInfo` fields plus `connected: boolean`, `busy: boolean` (a run is active), `last_seen_at: string | null`, and optionally `note` / `error: {code,message}`. When `connected` is false, the `TargetInfo` fields other than `kind/host/port` are `null`.

| Status | Meaning |
|---|---|
| 200 | OK (connected or not) |

### GET /api/options
Everything the UI needs to render the run controls. Static for the process lifetime.

Response 200:
```ts
{ workloads: { id: Workload; label: string; description: string }[];
  policies: Policy[]; priority: { min: 1; max: 63; default: 10 };
  limits: { period_us: {min,max}; duration_s: {min,max}; payload_bytes: {min,max} };
  defaults: { config: RunConfig; gate: GateConfig };
  presets: { id: string; label: string; description: string; config_patch: Partial<RunConfig> }[];
  hist_edges_us: number[];
  scenarios: { match: { workload: Workload; policy?: Policy }; run_id: string }[] }  // used ONLY by frontend USE_MOCK mode; backend returns [] in live/simulated mode
```
Presets in v1: `default-rr10`, `tuned-fifo60`, `tuned-fifo60-pinned`.

| Status | Meaning |
|---|---|
| 200 | OK |

### GET /api/runs
List runs, newest first (`created_at` desc).

Query: `limit` (1..200, default 50), `offset` (>= 0, default 0), `status` (optional RunStatus), `workload` (optional Workload).

Response 200: `{ "items": RunSummary[], "total": number, "limit": number, "offset": number }`

| Status | Meaning |
|---|---|
| 200 | OK |
| 422 | Invalid query parameter (`VALIDATION_FAILED`) |

### POST /api/runs
Create and start a run. Only one run may be active at a time (single target).

Request body (`preset` and `config` are merged over `defaults.config` in this order: defaults, preset `config_patch`, `config`; same for `gate`):
```json
{ "label": "Default RR@10 · CPU stress", "preset": "default-rr10",
  "config": { "workload": "cpu_stress", "duration_s": 15 },
  "gate": { "wake_budget_us": 200, "rtt_budget_us": 150 } }
```
All four keys optional. `label` default: `"<preset label or 'Custom'> · <workload label>"`.

Response 202: a `Run` with `status: "starting"`, `metrics: null`, empty `timeline`/`spikes`, `gate: null`. The client then opens `GET /api/runs/:id/stream`.

| Status | Meaning |
|---|---|
| 202 | Accepted, run starting |
| 404 | `BASELINE_NOT_FOUND`: `gate.baseline_run_id` does not exist or is not completed |
| 409 | `RUN_ALREADY_ACTIVE`: `details.active_run_id` is the running run |
| 422 | `VALIDATION_FAILED` (out-of-range value, unknown enum, empty `measure`) |
| 503 | `TARGET_UNREACHABLE`: handshake with the probe failed |

### GET /api/runs/:id
Full run. While running, `metrics`/`timeline`/`spikes` hold the partial data so far.

Response 200: `Run`.

| Status | Meaning |
|---|---|
| 200 | OK |
| 404 | `RUN_NOT_FOUND` |

### DELETE /api/runs/:id
Delete a finished run and its stored JSON.

Response 204: empty body.

| Status | Meaning |
|---|---|
| 204 | Deleted |
| 404 | `RUN_NOT_FOUND` |
| 409 | `RUN_ACTIVE`: stop it first |

### POST /api/runs/:id/stop
Ask the target to stop early (`STOP` on the wire). The run ends as `aborted` with the data collected so far (gate is still evaluated on it).

Request body: none.

Response 202: `Run` with `status: "stopping"`.

| Status | Meaning |
|---|---|
| 202 | Stop requested |
| 404 | `RUN_NOT_FOUND` |
| 409 | `RUN_NOT_ACTIVE`: run already finished |

### GET /api/runs/:id/stream
Server-Sent Events (see section 4). Live for an active run; for a finished run it sends `snapshot` followed by `completed`/`failed`/`aborted` and closes. Supports `Last-Event-ID` for reconnects of an active run (events after that id are replayed from an in-memory buffer; if too old, a fresh `snapshot` is sent).

Response 200: `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`. A comment line `: ping` is sent every 15 s.

| Status | Meaning |
|---|---|
| 200 | Event stream |
| 404 | `RUN_NOT_FOUND` (JSON error, before the stream starts) |

### POST /api/runs/:id/gate
Re-evaluate the gate of a **finished** run with different thresholds (e.g. a tighter budget). Not persisted; the run's stored `gate` is unchanged. `baseline_run_id` may be supplied.

Request body: partial `GateConfig` (missing keys use the run's `gate_config`; `baseline_run_id` may be supplied). Misses for the new budgets are recomputed from the run's stored raw samples (`DATA_DIR/runs/<id>.samples.json`, see SPEC sections 5.4 and 7); for seeded demo runs that have no samples file, the backend falls back to histogram-bucket resolution (misses counted from whole buckets at or above the budget) and returns the same shape.

Response 200: `GateResult`.

| Status | Meaning |
|---|---|
| 200 | OK |
| 404 | `RUN_NOT_FOUND` |
| 409 | `RUN_NOT_FINISHED` |
| 422 | `VALIDATION_FAILED` |

### GET /api/compare
Side-by-side comparison of two finished runs.

Query: `a`, `b` (run ids, required, different).

Response 200:
```ts
{ a: RunSummary; b: RunSummary;
  config_diff: { field: string; a: unknown; b: unknown }[];        // only differing RunConfig fields
  metrics: { wake: Record<StatKey, Delta>; rtt: Record<StatKey, Delta> };
  verdict: { winner: "a" | "b" | "tie"; gate_a_passed: boolean; gate_b_passed: boolean; headline: string } }
// StatKey = "p50_us" | "p99_us" | "p999_us" | "max_us" | "mean_us" | "miss_ratio"
// Delta   = { a: number; b: number; delta: number /* b - a */; delta_pct: number | null /* (b-a)/a*100, 1 decimal; null if a == 0 */ }
// winner = the run with the lower wake p99.9; "tie" if both wake and rtt p99.9 differ by less than 5 %.
```
The UI draws overlaid histograms by fetching both full runs with `GET /api/runs/:id` (the comparison payload deliberately has no histograms).

| Status | Meaning |
|---|---|
| 200 | OK |
| 404 | `RUN_NOT_FOUND` (either id) |
| 422 | `VALIDATION_FAILED` (missing or equal ids) |

### POST /api/explain
AI explanation and tuning suggestions for one finished run, or a comparison of two. Provider is chosen by env `AI_PROVIDER` (`mock` default = deterministic rule-based text, no network; `openai-compatible` calls `AI_BASE_URL` with `AI_API_KEY`/`AI_MODEL`). If the real provider fails or times out (10 s), the backend returns the rule-based result with `provider: "fallback-rules"` and still answers 200.

Request body: `{ "run_id": "run_a1f3c9d2", "compare_to": "run_7be04d11" }` (`compare_to` optional).

Response 200:
```ts
{ id: string; run_id: string; compare_to_run_id: string | null;
  provider: "mock" | "openai-compatible" | "fallback-rules"; model: string | null; generated_at: string;
  summary: string;
  findings: { severity: "critical" | "warning" | "info"; title: string; detail: string; evidence: Record<string, unknown> }[];
  suggestions: { title: string; rationale: string; config_patch: Partial<RunConfig>; expected_effect: string }[];
  caveats: string[] }
```
`config_patch` can be passed straight into `POST /api/runs` as `config` ("Run suggested config" button; an empty patch means "no config change", the UI hides the button).

| Status | Meaning |
|---|---|
| 200 | OK |
| 404 | `RUN_NOT_FOUND` |
| 409 | `RUN_NOT_FINISHED` |
| 422 | `VALIDATION_FAILED` |

## 4. Streaming event format (SSE)

Transport: SSE chosen over WebSocket (one-way server push, native `EventSource`, auto-reconnect, trivial to proxy, works through Next.js). Wire format per event:

```
id: 7
event: window
data: {"type":"window","run_id":"run_a1f3c9d2","seq":7, ...payload}

```
Every `data` JSON has `type` (equal to the SSE `event` name), `run_id` and a per-run increasing `seq` (equal to `id`). Payloads:

| event | When | Payload fields (besides type/run_id/seq) |
|---|---|---|
| `snapshot` | first event on every connection | `run: Run` (current state) |
| `status` | state transitions and notable log lines | `state: RunStatus`, `message: string` |
| `window` | every 250 ms of run time | `window: TimelinePoint`, `cumulative: { wake?: {count,max_us,misses}, rtt?: {count,max_us,misses} }`, `progress: {elapsed_s,duration_s,pct}` |
| `histogram` | every 1 s of run time | `t_ms`, `wake?`/`rtt?`: `{count,p50_us,p99_us,p999_us,max_us,misses,histogram}` (cumulative since start) |
| `spike` | a sample sets a new run-worst for its metric AND exceeds its budget (max 1 per metric per 250 ms) | `metric`, `latency_us`, `t_ms`, `index`, `over_budget_us` |
| `gate` | once, right before the terminal event | `gate: GateResult` |
| `completed` | run finished normally | `run: Run` (final) |
| `aborted` | stopped by the user | `run: Run` (partial, status `aborted`) |
| `failed` | probe error / connection lost | `run: Run` (status `failed`, `error` set) |

After a terminal event (`completed`, `aborted`, `failed`) the server closes the stream. The client should then `GET /api/runs/:id` once if it needs the stored form. The frontend must tolerate unknown event names and extra fields.

Mock replay format (frontend `USE_MOCK=true`): `stream_replays[run_id].events[]` = `{ delay_ms, event, id, data }`, emitted in order after waiting `delay_ms`; `data` is exactly the JSON above.

## 5. CLI gate

Command (root): `npm run gate -- [flags]` → runs `backend/src/cli/gate.ts` (built bin name `jitterbug-gate`). By default it runs the collector **in process** (no server needed); with `--server URL` it drives a running backend via `POST /api/runs` + SSE instead.

| Flag | Meaning | Default |
|---|---|---|
| `--preset <id>` | one of the preset ids | none |
| `--workload idle\|cpu_stress\|io_stress` `--policy <P>` `--priority <1-63>` `--runmask <int>` `--mlockall` `--period-us <n>` `--payload-bytes <n>` `--duration-s <n>` | RunConfig fields | options defaults |
| `--wake-budget-us <n>` `--rtt-budget-us <n>` `--max-miss-ratio <x>` `--hard-limit-multiplier <x>` | GateConfig | options defaults |
| `--baseline <run_id or path-to-report.json>` `--max-regression-pct <n>` | regression check | off |
| `--target <host:port>` | probe address | env `TARGET_HOST`/`TARGET_PORT`; if none, simulated target |
| `--simulate` | force the simulated target | off |
| `--server <url>` | use a running backend | off |
| `--out <file>` | write the final `Run` JSON | `./jitterbug-report.json` |
| `--json` | print the final `Run` JSON to stdout instead of the table | off |
| `--timeout-s <n>` | max wall time incl. connect | `duration_s + 30` |

Exit codes (CI relies on these; infra problems must never look like a timing verdict):

| Code | Meaning |
|---|---|
| 0 | Gate **PASS**: all rules satisfied |
| 1 | Gate **FAIL**: at least one rule failed (a deadline slipped) |
| 2 | Usage / validation error (bad flag, out-of-range value, unknown baseline) |
| 3 | Target unreachable / handshake failed (`TARGET_UNREACHABLE`) |
| 4 | Run did not complete: probe error mid-run, connection lost, timeout, or user abort (`failed`/`aborted`) |
| 5 | Internal error |

Stdout table format (human mode) is shown in `MOCK_DATA.json` → `cli_examples`; the last line before `report:` always starts with `GATE: PASS` or `GATE: FAIL`.

## 6. Target ↔ host wire protocol (v1)

- Transport: one TCP connection, host → target `TARGET_HOST:TARGET_PORT` (default port **7700**). The probe (`jitterbug-probe`) listens, accepts **one** client at a time (a second connection receives `{"type":"error","code":"E_BUSY",...}` and is closed).
- Framing: lines terminated by `\n` (UTF-8).
  - **target → host: NDJSON** (one JSON object per line, no embedded newlines; objects are always flat except the arrays/objects shown).
  - **host → target: plain-text commands**, `VERB key=value key=value ...` (no spaces inside values). This keeps the C parser trivial (`sscanf`/`strtok`).
- Time: all target timestamps are `clock_gettime(CLOCK_MONOTONIC)` nanoseconds (`*_ns`, int64, fits a JS number below 2^53 only for ~104 days of uptime: the collector must parse them with the normal JSON parser and treat them as numbers; run-relative values are always small).
- Latency definitions measured on the target:
  - **wake** sample k: `actual_wake_ns - deadline_ns` where `deadline_ns = t0 + (k+1) * period_ns` and the task sleeps with `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, ...)`; if the task is late by more than one period the following deadlines are already in the past and are recorded with their (large) latency, never skipped.
  - **rtt** sample k: `t_after_MsgSend - t_before_MsgSend` in ns, for a `MsgSend()` of `payload_bytes` to the `jitterbug-echo` process (it replies with `MsgReply`), issued at each deadline of the same periodic loop.

Host → target commands

| Command | Arguments | Effect |
|---|---|---|
| `START` | `run=<id> workload=<idle\|cpu_stress\|io_stress> policy=<SCHED_FIFO\|SCHED_RR\|SCHED_OTHER> priority=<1-63> runmask=<int\|none> mlockall=<0\|1> period_us=<n> payload_bytes=<n> duration_s=<n> stress_threads=<n; 0 = one per CPU> stress_priority=<1-63> stress_policy=<P> measure=<wake,rtt>` | Spawns echo + stress processes, applies scheduling, runs for `duration_s`. Replies `started` or `error`. |
| `STOP` | `run=<id>` | Ends the run early; target sends `done` with `reason=stopped`. |
| `PING` | none | Target replies `pong`. |
| `QUIT` | none | Target closes the connection (and stops any run). |

Target → host messages (all have `"type"`)

| type | Fields | Notes |
|---|---|---|
| `hello` | `proto` (1), `probe_version`, `os`, `os_release`, `arch`, `hostname`, `cpus`, `cycles_per_sec`, `clock_res_ns`, `prio_min`, `prio_max` | Sent immediately after accept. `os`/`os_release`/`arch` come from `uname()`. |
| `started` | `run`, `t0_ns`, `stress_pids[]`, `echo_pid` | Run clock starts at `t0_ns`. |
| `batch` | `run`, `metric` (`wake`\|`rtt`), `seq`, `first_index`, `period_ns`, `lat_ns[]` | Sent by a low-priority reporter thread about every 250 ms per metric (≈250 samples at 1 kHz). `first_index` = index of `lat_ns[0]`; indices are contiguous per metric. Sample `k` nominal time = `t0_ns + k*period_ns`. |
| `heartbeat` | `run`, `t_ns`, `emitted:{wake,rtt}`, `dropped` | Every 1 s. `dropped` = samples overwritten in the target ring buffer before they could be sent (the hot path never blocks on the network). |
| `done` | `run`, `reason` (`completed`\|`stopped`), `emitted:{wake,rtt}`, `dropped`, `duration_ns` | Last message of a run; the stress and echo processes have been killed. |
| `error` | `run` (may be null), `code`, `message` | Codes: `E_BUSY`, `E_BAD_CMD`, `E_SCHED` (priority/policy not permitted), `E_SPAWN`, `E_INTERNAL`. After a run-level error no `done` follows. |
| `pong` | `t_ns` | Reply to `PING`. |

Host rules: a missing `hello` within 2 s, or no `heartbeat`/`batch` for 5 s during a run, = connection failure → run `failed` with `error.code = "TARGET_LOST"`. The collector computes histograms, percentiles, windows and spikes from the `lat_ns` arrays; the target never computes statistics for the API. A `dropped > 0` total is shown in `Run.samples.dropped` and the UI shows a warning badge.

Optional (SPEC bonus, not part of the REST contract): the probe also exposes live counters through the resource manager `/dev/jitterbug` (`cat /dev/jitterbug` prints one JSON line: `{"running":true,"run":"...","samples":{"wake":n,"rtt":n},"last_us":{"wake":x,"rtt":y},"max_us":{"wake":x,"rtt":y},"dropped":n}`).

## 7. Mock data map

`docs/MOCK_DATA.json` top level: `_meta`, `responses`, `runs`, `comparisons`, `explanations`, `stream_replays`, `wire_protocol_examples`, `cli_examples`.
`responses["<METHOD> <path>"]["<status>"]` is the exact body for each endpoint/status above (paths use `:id`; extra examples have keys such as `200_running`, `200_simulated`, `200_unreachable`). `{"$lookup": "<top-level key>"}` means "look it up there" (rules in `_meta.usage`). Every endpoint heading and every status row in section 3 has a matching entry; the architect's validation script checked this (see SPEC section 14).
