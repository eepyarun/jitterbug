# Jitterbug: Product & Engineering Spec (v1.0)

A real-time determinism profiler and CI gate for **QNX 8.0**. It measures how late a high-priority periodic task wakes up and how long a native `MsgSend`/`MsgReceive`/`MsgReply` round trip takes on a QNX target while the system is under load, shows the distribution and worst case, compares two scheduling configurations side by side, and **fails a build when a deadline slips**.

This file is the source of truth for features. `docs/API_CONTRACT.md` is the source of truth for schemas/APIs. `docs/MOCK_DATA.json` is the source of truth for example payloads. Workers start from a blank memory: everything you need is in these three files plus `docs/internal/AGENTS.md`.

Dates are Dubai time (UTC+4) unless stated. Hackathon deadline: **Tue 15 Dec 2026, 2:00 PM EST = 11:00 PM Dubai**. Spec written Thu 10 Dec ~11:40 PM Dubai → ~5 days.

---

## 1. Hackathon target and judging map

Event: QNX Global Hackathon, https://qnx.devpost.com/ (rules: /rules, resources: /resources). Category: **Developer Tooling & Host Tools** ("a host-based tool running on Windows, macOS, or Linux that builds, tests, analyzes, or otherwise supports software targeting QNX 8.0"; prize $4,000, runner-up $2,000). Also aiming at the **Best use of QNX-specific Technologies** bonus ($3,500: native message passing, resource managers, microkernel, real-time services) and the Grand Prize ($10,000).

Submission requirements (from the Devpost page): public repo on GitHub/GitLab/Bitbucket with an OSI licence detectable at the repo top; source + assets + build/run instructions; repo must *show that it genuinely builds for or runs on QNX 8.0, not merely names it in the README*; text description; demo video **under 3 minutes**, public on YouTube, showing the project on the device it was built for, no third-party trademarks or copyrighted music; build/run instructions stating **QNX version, target (hardware or QEMU) and toolchain**; one category chosen.

| Criterion (4 equal) | How Jitterbug answers it |
|---|---|
| **Technological Implementation** ("genuinely builds for or runs on QNX") | A C probe cross-compiled with `qcc` (SDP 8.0) and **running on QNX 8.0 in QEMU**: `clock_nanosleep` absolute-time periodic task, `pthread_setschedparam` SCHED_FIFO/RR, `ThreadCtl` runmask, `mlockall`, native `ChannelCreate`/`MsgSend`/`MsgReceive`/`MsgReply` between two processes, a stress-load process, and a `/dev/jitterbug` resource manager. Host side is a TypeScript collector with a typed wire protocol. Evidence files committed (SPEC section 13). |
| **Design** (complete, coherent product) | One flow end to end: pick workload + budget → live run → verdict → explain → fix → re-run → compare. Dashboard, CLI gate with CI-grade exit codes, GitHub Actions example, mock mode so anyone can try it without QNX. |
| **Potential Impact** (why a real-time foundation matters) | Real-time correctness is about the *tail*, not the average. The tool makes missed deadlines visible and enforceable in CI for anyone building on QNX (automotive, medical, robotics); the comparison shows a scheduling choice turning a failing system into a passing one by two orders of magnitude at the p99.9. |
| **Innovation & AI Creativity** | AI run explainer: an LLM (or deterministic rules offline) reads a run's statistics + configuration, explains why deadlines slipped, and proposes a concrete scheduling change that the user re-runs with one click (closing the loop). Optional and mockable. |

---

## 2. Scope: MVP vs stretch (ruthless cuts)

**MVP (must be demonstrable on real QNX 8.0 in QEMU by Mon 14 Dec 22:00 Dubai):**
1. `jitterbug-probe` on QNX: periodic wake-up latency + MsgSend round-trip latency, configurable policy/priority/period/duration, streamed to the host over TCP (wire protocol v1).
2. `jitterbug-echo` (message-passing server) and `jitterbug-stress` (CPU load; I/O load is "best effort": ship it only if it works in QEMU).
3. Host collector (Node/TypeScript) with REST API + SSE, JSON-file run store, percentile/histogram/window/spike computation, gate evaluation.
4. Simulated target (in-process fake probe speaking the same wire protocol) so everything runs with no QEMU and no licence.
5. Dashboard: run controls, live histograms + timeline, worst-case card, gate verdict, run history, run comparison.
6. CLI gate with exit codes (0/1/2/3/4/5).
7. AI explainer with `mock` provider (rule-based) and an `openai-compatible` provider behind env vars.
8. Frontend `USE_MOCK=true` offline mode from `docs/MOCK_DATA.json`.
9. Evidence + README + video.

**Should (do if MVP is green by Sun 13 Dec night):** `/dev/jitterbug` resource manager (bonus prize evidence; it is small), `tuned-fifo60-pinned` preset (runmask), `POST /api/runs/:id/gate` re-evaluation slider, GitHub Actions workflow example, I/O stress workload.

**Cut (do NOT build):** serial transport; aarch64/Raspberry Pi targets (leave a Makefile `ARCH` variable only); SQLite/Postgres; auth/users; docker-compose (the `npm run dev` path is the single boot command); multiple concurrent runs or multiple targets; WebSocket; tracing of kernel events (`tracelogger`/SAT); a custom QNX image build beyond QSTI; Windows-native QEMU; i18n; light theme; mobile layout; PDF reports.

---

## 3. Architecture

```mermaid
flowchart LR
  subgraph Host["Host (Windows 11 / WSL2 Ubuntu 22.04 / Linux)"]
    UI["Next.js + Tailwind dashboard :3000"]
    API["Collector service (Node/TS, Fastify) :4000\nREST + SSE, run store, stats, gate, AI"]
    CLI["jitterbug-gate CLI\n(in-process collector)"]
    FS[("DATA_DIR/runs/*.json")]
    SIM["Simulated probe\n(in-process, same wire protocol)"]
    AI["AI provider\nmock | openai-compatible"]
  end
  subgraph QNX["QNX 8.0 target (QSTI in QEMU, x86_64)"]
    PROBE["jitterbug-probe\nwake task + MsgSend client\nreporter thread, TCP :7700\n/dev/jitterbug resmgr"]
    ECHO["jitterbug-echo\nname_attach + MsgReceive/MsgReply"]
    STRESS["jitterbug-stress\nCPU / I/O load threads"]
  end
  UI -- "REST + SSE" --> API
  CLI --> API
  API -- "NDJSON over TCP (host connects)" --> PROBE
  API -. "when TARGET_HOST unset" .-> SIM
  PROBE -- "MsgSend / MsgReply" --> ECHO
  PROBE -- "spawn / kill" --> STRESS
  API --- FS
  API --> AI
```

Data flow of a run: UI `POST /api/runs` → collector validates, connects to the probe, sends `START` → probe spawns echo + stress, sets its own scheduling, measures; a reporter thread streams `batch` lines (≈250 ms per metric) → collector builds histograms/percentiles/windows/spikes, pushes SSE events, writes the run JSON → on `done` evaluates the gate and emits `gate` + `completed`.

### Design decisions (with reasons)
- **Backend language: Node.js 20 + TypeScript (Fastify).** One language across backend and Next.js; `npm run dev` boots everything with one command via `concurrently`; works natively on Windows (no Python venv); `net` module makes the TCP client and the simulated probe trivial; no native modules (that is why the store is JSON files, not `better-sqlite3`). FastAPI was rejected only for the extra runtime/venv on Windows.
- **Streaming: SSE** (not WebSocket): strictly server→client, native `EventSource` with auto-reconnect and `Last-Event-ID`, no extra dependency, easy to mock by replaying events.
- **Store: JSON files** `DATA_DIR/runs/<id>.json` (+ raw samples file) written atomically (write temp, rename). No DB.
- **Target link: TCP, host connects to the probe** (probe listens on 7700). Serial is cut.
- **On-target C code lives in `/backend/target/**`** so the backend engineer owns it (one owner for the whole "measurement" side). The UI designer never touches C.
- **Windows reality:** QNX's `mkqnximage` only runs QEMU targets on **Ubuntu hosts** (Windows hosts support VMware/VirtualBox images only) per https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/m/mkqnximage.html. The developer PC is Windows 11, so the QNX/QEMU path is **isolated in WSL2 Ubuntu 22.04**: all `target:*` scripts run there (wrapper `backend/scripts/wsl-run.mjs`). Mock and simulated modes run natively on Windows with just Node 20.
- Two kinds of "mock", do not confuse them: **frontend `USE_MOCK=true`** (browser reads `docs/MOCK_DATA.json`, no backend at all) and **backend simulated target** (real backend + real wire protocol + fake probe; chosen automatically when `TARGET_HOST` is unset).

---

## 4. Repository layout and ownership (folder locks)

Repo root = the git repo. Each agent works in its own git worktree/branch and may only write inside its folders. Reading anything is allowed.

```
/                               OWNER: Boss (integration)
├─ README.md                    Boss (final), draws from backend/target/BUILD_QNX.md
├─ LICENSE                      Boss (Apache-2.0)
├─ package.json                 Boss (exact content in Appendix A; created BEFORE workers start)
├─ .env.example                 Boss (Appendix B)
├─ .gitignore, .editorconfig    Boss
├─ docs/internal/AGENTS.md, .cursor/**        Boss (existing)
├─ .github/workflows/ci.yml     Boss (calls npm scripts; example gate job)
├─ docs/
│  ├─ SPEC.md, API_CONTRACT.md, MOCK_DATA.json   Architect (read-only for everyone after Phase 1)
│  └─ CHANGES.md                Append-only log; anyone proposes a change, Boss approves (section 12)
├─ backend/                     OWNER: @backend-eng. ONLY /backend/**
│  ├─ package.json, tsconfig.json, vitest.config.ts
│  ├─ src/
│  │  ├─ server.ts              Fastify bootstrap, CORS, routes, config from env
│  │  ├─ config.ts              env parsing (section 9)
│  │  ├─ routes/                health.ts target.ts options.ts runs.ts stream.ts compare.ts explain.ts
│  │  ├─ schemas.ts             zod schemas for every contract type (used in tests against docs/MOCK_DATA.json)
│  │  ├─ collector/             link.ts (TCP+NDJSON client), run-manager.ts (state machine, single active run), stats.ts (percentiles/histogram/windows/spikes), gate.ts, compare.ts
│  │  ├─ store/                 run-store.ts (JSON files, atomic write, seed)
│  │  ├─ sim/                   fake-probe.ts (wire-protocol server), model.ts (latency model), fake-probe-main.ts
│  │  ├─ ai/                    explain.ts, providers/{mock,openai-compatible}.ts, rules.ts
│  │  └─ cli/gate.ts            CLI entry (section 8)
│  ├─ test/                     vitest: stats, gate, wire parser, contract tests vs docs/MOCK_DATA.json, sim end-to-end
│  ├─ scripts/wsl-run.mjs       runs a bash script in WSL2 on Windows, directly on Linux/macOS
│  ├─ data/                     runtime (gitignored)
│  └─ target/                   ON-TARGET C CODE (QNX 8.0), owned by backend
│     ├─ Makefile               qcc cross-build, ARCH=x86_64 (default) | aarch64le (untested)
│     ├─ BUILD_QNX.md           exact QNX version/target/toolchain instructions (copied into README by Boss)
│     ├─ src/                   probe.c (main, TCP, commands), measure.c (wake + rtt loop), echo.c, stress.c, resmgr.c, wire.c/.h, ring.h, common.h
│     ├─ scripts/               setup_wsl.sh, build.sh, qemu_up.sh, deploy.sh, start_probe.sh, status.sh, qemu_down.sh, capture_evidence.sh
│     ├─ evidence/              committed outputs captured on real QNX (uname, pidin, probe log, /dev/jitterbug, sample run JSON)
│     └─ build/                 gitignored binaries (build/x86_64/jitterbug-probe, -echo, -stress)
├─ frontend/                    OWNER: @ui-designer. ONLY /frontend/**
│  ├─ package.json, next.config.js, tailwind.config.ts, postcss.config.js, tsconfig.json
│  ├─ scripts/sync-mock.mjs     copies ../docs/MOCK_DATA.json -> public/mock/mock-data.json (runs as predev/prebuild)
│  ├─ public/mock/              generated, gitignored
│  └─ src/
│     ├─ app/                   layout.tsx, page.tsx (Dashboard), runs/page.tsx, runs/[id]/page.tsx, compare/page.tsx
│     ├─ components/            see section 10
│     └─ lib/                   types.ts (hand-copied from API_CONTRACT.md, no cross-folder imports), api.ts (live client), mock-api.ts (USE_MOCK client + replay), sse.ts, format.ts, store.ts
└─ qa/                          OWNER: @qa-polisher (Phase 3). e2e/acceptance tests (Playwright) + QA_REPORT.md. May only report defects, never edit /backend or /frontend.
```

Rules: no agent imports code from another agent's folder at build time (the frontend copies types and reads the mock JSON via the sync script; the backend reads `docs/MOCK_DATA.json` read-only for seeding and tests). Cross-boundary needs go through `docs/CHANGES.md`.

---

## 5. Component responsibilities

### 5.1 `jitterbug-probe` (on target, C, `backend/target/src`)
- Listens on TCP `0.0.0.0:7700` (`--port`), serves one client, speaks wire protocol v1 (API_CONTRACT section 6). Sends `hello` on connect (`uname()`, `SYSPAGE_ENTRY(qtime)->cycles_per_sec`, `sysconf(_SC_NPROCESSORS_ONLN)`, `clock_getres(CLOCK_MONOTONIC)`).
- On `START`: spawn `jitterbug-echo` and (if workload ≠ idle) `jitterbug-stress`; create the **measurement thread**; apply `pthread_setschedparam` (policy, priority), optional `ThreadCtl(_NTO_TCTL_RUNMASK, mask)`, optional `mlockall(MCL_CURRENT|MCL_FUTURE)`; pre-fault buffers before `t0`.
- **Measurement loop (single thread, no I/O, no malloc, no printf):** `deadline = t0 + period`; loop: `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, deadline)`; `now = clock_gettime ns`; `wake_lat = now - deadline`; then `t1 = now_ns(); MsgSend(coid, tx, payload, rx, payload); t2 = now_ns(); rtt = t2 - t1`; store both in preallocated lock-free single-producer ring buffers (`uint32_t` ns, saturating); `deadline += period`. Stops at `duration_s` or `STOP`.
- **Reporter thread** (fixed `SCHED_FIFO` priority 11, above the default load priority 10 so live streaming survives the stress, but far below a tuned probe) drains rings every 250 ms into `batch` lines, sends `heartbeat` each second, then `done`. If a ring overflows (capacity 2^21 entries = whole longest run at 100 µs period) it counts `dropped`; the hot path never blocks on the network.
- Resource manager (Should): thread attaching `/dev/jitterbug` with `resmgr_attach`/`iofunc`; `read()` returns a one-line JSON snapshot of live counters (API_CONTRACT end of section 6). `devctl` not needed.
- Must run as root: setting `SCHED_FIFO`/high priorities and spawning the stress threads at a chosen priority needs it (unprivileged QNX processes are limited to priority 63 and some policies; verify). The QSTI image logs in as root over ssh.

### 5.2 `jitterbug-echo` (C)
`name_attach(NULL, "jitterbug_echo", 0)`; loop `MsgReceive` → `MsgReply` (echo payload). Runs as its own process so the round trip is a genuine cross-process native message pass. Note the QNX priority inheritance: the server thread inherits the sender's priority while servicing the message (default for channels without `_NTO_CHF_FIXED_PRIORITY`): mention it in the README as a QNX feature this tool exposes.

### 5.3 `jitterbug-stress` (C)
Args: `--workload cpu|io --threads N (0=all CPUs) --priority P --policy RR|FIFO|OTHER`. CPU: busy loops with a little integer/float math. I/O: loop of 64 KB write + `fsync` + read on a file under `/tmp` (or `/data` if `/tmp` is not writable; UNKNOWN which is writable on QSTI). Killed by the probe on `done`/`STOP`/disconnect (probe also `kill`s it if the TCP connection drops).

### 5.4 Host collector (`backend/src`)
- Config from env (section 9). Mode `simulated` if `TARGET_HOST` unset or `MOCK_TARGET=true`: starts the fake probe in-process on `127.0.0.1:7700` (port from `TARGET_PORT`), so the collector code path is identical.
- `link.ts`: TCP client, line-splitter, `hello` timeout 2 s, liveness timeout 5 s, typed message parser.
- `run-manager.ts`: state machine `starting → running → (stopping →) completed|aborted|failed`; **one active run**; fan-out of events to SSE subscribers with a 500-event ring buffer for `Last-Event-ID`.
- `stats.ts`: nearest-rank percentiles, the fixed 19-bucket histogram, population stddev, miss counting, longest miss streak, 250 ms windows, top-10 spikes (heap). Live percentiles exact up to 200k samples, then from the histogram; **final stats are always exact** from the stored samples.
- `store/run-store.ts`: `DATA_DIR/runs/<id>.json` (Run) and `<id>.samples.json` (`{"period_ns":n,"wake":[ns...],"rtt":[ns...]}`; used for `POST /api/runs/:id/gate` re-evaluation at any budget). On boot, scan the directory. If the store is empty and mode is `simulated` and `SEED_DEMO_RUNS` ≠ false, import `runs` from `docs/MOCK_DATA.json` (no samples file → `POST .../gate` on seeded runs falls back to histogram-bucket resolution and the response carries the same shape).
- `ai/`: `rules.ts` produces findings/suggestions from stats + config (the logic that generated the examples in MOCK_DATA); provider `mock` returns that output; `openai-compatible` sends the run JSON (without timeline) as context to `AI_BASE_URL` `/chat/completions`, asks for the `Explanation` JSON, validates with zod, and falls back to rules on any failure (`provider: "fallback-rules"`).
- `sim/model.ts`: latency model for the fake probe (informative; Appendix C), so simulated runs differ meaningfully by policy/priority/workload: default RR@10 under CPU stress is bad, FIFO@60 is good.

### 5.5 CLI gate (`backend/src/cli/gate.ts`, section 8 and API_CONTRACT section 5)
`npm run gate -- --preset tuned-fifo60 --workload cpu_stress` starts a run (in-process collector, simulated or real target), prints a table, writes `jitterbug-report.json`, exits 0/1/2/3/4/5.

### 5.6 Frontend (`frontend/src`, section 9)
Next.js 14 (App Router) + Tailwind + Recharts. Talks only to the REST/SSE API, or to the mock JSON when `USE_MOCK=true`.

---

## 6. Live-streaming approach (decision: SSE)
Details in API_CONTRACT section 4. Frontend uses `EventSource(`${API}/api/runs/${id}/stream`)`, handles `snapshot` first, then `window` (4 Hz), `histogram` (1 Hz), `spike`, `status`, `gate`, terminal events; on `error` it reconnects (EventSource default) and re-reads `snapshot`. Backend never batches more than 250 ms.

## 7. Data model (authoritative types in API_CONTRACT section 2)
- **Run** = identity + `config` (RunConfig) + `gate_config` (GateConfig) + `target` snapshot + results: `metrics{wake,rtt}` (MetricStats with histogram), `timeline[]` (250 ms windows), `spikes[]` (top 10), `gate` (GateResult), `samples` counters, status/progress, `error`.
- **Sample** (not exposed over REST): `uint32` nanoseconds per metric per period index `k`; nominal time `k*period`. Stored in `<id>.samples.json` and in memory during the run.
- **Stats rules:** latency `x_us = x_ns/1000`, rounded to 0.1 µs *after* computing percentiles on the integer ns. Miss = `latency_us > budget_us`. `jitter_p999_us = p99.9 − p50`. Histogram edges fixed (shared by all runs so they overlay). Window = 250 ms of nominal time = `250000/period_us` samples.
- **Gate rules:** per measured metric: `miss_ratio ≤ max_miss_ratio`, `p999 ≤ budget`, `max ≤ budget × hard_limit_multiplier`, plus `baseline_p999` if a baseline is given. Gate passes iff all rules pass. Aborted runs are evaluated on partial data but the CLI exits 4 for them.

## 8. Boot commands and environment

**Single boot command (repo root): `npm run dev`.** It starts, via `concurrently`:
1. backend on `http://localhost:4000` (`npm run dev -w backend` = `tsx watch src/server.ts`); with `TARGET_HOST` unset it also starts the simulated target. No QEMU, no QNX licence needed.
2. frontend on `http://localhost:3000` (`npm run dev -w frontend` = `next dev -p 3000`) talking to the backend.

Other commands (all from the repo root):

| Command | Does |
|---|---|
| `npm install` | installs both workspaces |
| `npm run dev` | backend + frontend (simulated target unless `TARGET_HOST` is set) |
| `npm run dev:mock` | **frontend only** with `USE_MOCK=true` (reads `docs/MOCK_DATA.json`; works offline, no backend) |
| `npm run build` / `npm test` | build / test both workspaces |
| `npm run gate -- <flags>` | CLI gate (API_CONTRACT section 5) |
| `npm run target:build` | in WSL2/Linux with the QNX SDP sourced: `qcc` build of the three binaries into `backend/target/build/x86_64/` |
| `npm run target:up` | boot the QEMU QSTI (`mkqnximage`), wait for ssh, deploy binaries, start the probe on :7700 |
| `npm run target:status` / `target:down` | show target state / stop QEMU |
| `npm run target:evidence` | run `capture_evidence.sh` (writes `backend/target/evidence/*`) |

**Live (real QNX) run:** inside WSL2 Ubuntu: `npm run target:build && npm run target:up`, then `TARGET_HOST=172.31.1.11 npm run dev`; open `http://localhost:3000` from Windows (WSL2 forwards localhost; UNKNOWN, verify; otherwise use the WSL IP). Reason to run the collector in WSL too: the QEMU bridge network (`br0`, 172.31.1.0/24) is only reachable from inside WSL.

Environment variables (root `.env`, loaded by both workspaces; defaults in `.env.example`):

| Var | Used by | Default | Meaning |
|---|---|---|---|
| `USE_MOCK` | frontend | `false` | `true` = browser reads `docs/MOCK_DATA.json`, never calls the API |
| `NEXT_PUBLIC_API_BASE_URL` | frontend | `http://localhost:4000` | backend base URL (alias `API_BASE_URL` accepted by `next.config.js`) |
| `PORT` | backend | `4000` | HTTP port |
| `CORS_ORIGIN` | backend | `http://localhost:3000` | allowed origin |
| `TARGET_HOST` | backend/CLI | unset | QNX target IP; unset ⇒ simulated target |
| `TARGET_PORT` | backend/CLI | `7700` | probe TCP port (also the simulated probe's port) |
| `MOCK_TARGET` | backend | `false` | `true` forces the simulated target even if `TARGET_HOST` is set |
| `DATA_DIR` | backend | `./backend/data` | run store |
| `SEED_DEMO_RUNS` | backend | `true` | seed the store from MOCK_DATA when empty and simulated |
| `AI_PROVIDER` | backend | `mock` | `mock` \| `openai-compatible` |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL` | backend | unset | for `openai-compatible` |
| `TARGET_SSH_USER`, `QNX_TARGET_IP`, `QNX_SDP_DIR`, `WSL_DISTRO` | target scripts | `root`, `172.31.1.11`, `~/qnx800`, `Ubuntu-22.04` | target tooling |
| `LOG_LEVEL` | backend | `info` | pino level |

The UI must show a persistent **mode banner**: `MOCK DATA` (USE_MOCK), `SIMULATED TARGET` (`target.kind === "simulated"`), or the QNX badge for a real target. Simulated/mock numbers must never be presented as measured on QNX.

## 9. Frontend spec

Stack: Next.js 14 App Router, TypeScript, Tailwind (dark theme only), Recharts, native `EventSource`. State: React state + a small zustand store (`lib/store.ts`). A single API facade `lib/api.ts` exports the same functions in live and mock mode (`getOptions, getTarget, listRuns, getRun, startRun, stopRun, deleteRun, compare, explain, regate, subscribe(runId, onEvent)`); `USE_MOCK` swaps the implementation (`mock-api.ts`).

Mock behaviour (`mock-api.ts`): loads `/mock/mock-data.json` (created by `scripts/sync-mock.mjs`). `startRun` picks the run via `options.scenarios` (first match on workload and policy, else `run_c5d20e87`), returns that run with status `starting`, and `subscribe` replays `stream_replays[run_id].events` honouring `delay_ms` (≈5 s total); the final `completed` carries the full run. `compare` and `explain` use the `$lookup` rules in `_meta.usage`. `listRuns` returns `responses["GET /api/runs"]["200"]` plus any runs "started" in this session. Starting the same scenario twice re-plays it and keeps a single history entry.

Routes and layout:
- `/` Dashboard: header (title, mode banner, target badge `data-testid="target-badge"`), left column **Run controls**, main column **Live view**, bottom **Result** panels.
- `/runs` history table (label, workload, policy/prio, gate badge, wake p99.9, rtt p99.9, time); checkbox select two → "Compare" button.
- `/runs/[id]` the same Result panels for a stored run (read-only).
- `/compare?a=<id>&b=<id>` comparison view.

Components and required `data-testid`s (QA depends on them):
- **RunControls**: `workload-select` (idle/CPU stress/I/O stress), `preset-select` (options.presets, plus "Custom"), when Custom: `policy-select`, `priority-input`, `period-input`, `duration-input`, `runmask-input`, `mlockall-toggle`; `budget-wake-input` (µs), `budget-rtt-input` (µs); `start-run-button` ("Start run"), `stop-run-button` (enabled only while running). Disabled with a tooltip while a run is active or the target is down.
- **TargetBadge** `target-badge`: `QNX 8.0.0 · x86_64 · 4 CPUs · QEMU ● connected` or `SIMULATED` / `MOCK DATA` / `● unreachable`. **ModeBanner** `mode-banner`.
- **LiveStatus** `live-status` (status text), progress bar `run-progress`, counters `miss-counter-wake`, `miss-counter-rtt`, `sample-counter`.
- **HistogramChart** `histogram-wake`, `histogram-rtt`: bar chart over the 19 fixed buckets (labels `<5`, `5–10`, … `≥10000` µs), y = count with a Linear/Log toggle (default log), a vertical marker at the budget, bars at or above the budget coloured red. Updates ≥1 Hz while live.
- **TimelineChart** `timeline-chart`: x = time (s), lines for wake p99 and wake max (and rtt as a second chart or toggle), log y axis, horizontal budget line, misses highlighted.
- **WorstCaseCard** `worst-case-card`: biggest spike (metric, latency in µs, when in the run, how many × the budget), plus top-5 spikes list.
- **StatsTable** `stats-table`: p50/p90/p99/p99.9/max/mean/stddev/misses for wake and rtt.
- **GateBadge** `gate-badge` (big green `GATE PASS` / red `GATE FAIL`) and **GateRulesTable** `gate-rules-table` (rule, limit, actual, ✓/✗). Appears on `gate`/`completed`. **GateReeval** (Should): sliders for budgets calling `POST /api/runs/:id/gate`.
- **AiPanel** `ai-panel` with `explain-button` ("Explain with AI"), summary, findings list with severity chips, suggestions list each with `apply-suggestion-button` ("Run suggested config": starts a new run with the current config merged with `config_patch`, same gate config, label `Suggested · <title>`), provider/model chip, caveats collapsed.
- **ComparePicker**: `compare-button` ("Compare with previous run": appears on a finished run, defaults to the previous finished run with the same workload, or the run it was suggested from); **CompareView** `compare-view`: overlaid histograms (A muted warm outline, B solid paper; red/green are reserved for fail/pass) for wake and rtt, `compare-table` (delta and %), `compare-headline` (the `verdict.headline`, big), two gate badges, `config-diff` list.
- Toasts for `spike` events; an inline warning badge when `samples.dropped > 0`.

Behaviour rules: all numbers formatted with a µs/ms switch (≥1000 µs shown as ms); skeletons for loading; error states show the contract error `message`; the start button is the only primary action; empty history shows a hint to start a run. The look: dark, monospace numerals, pass = green, fail = red, one accent colour; designed to be readable in a 1080p screen recording at 125 % zoom.

## 10. Demo script (2 minutes) = QA acceptance test

Run it twice: (a) `npm run dev:mock` (USE_MOCK, offline), (b) `npm run dev` (simulated target), and (c) on the real QEMU target before recording. Pre-state: no run active.

| # | Time | Action (button / input) | Expected result (assert) |
|---|---|---|---|
| 0 | 0:00 | Open `http://localhost:3000`. | `target-badge` visible; `mode-banner` shows MOCK DATA / SIMULATED / QNX. Options loaded (workload select has 3 entries, presets has ≥3). |
| 1 | 0:00–0:15 | Choose `workload-select` = CPU stress; `preset-select` = "Default (SCHED_RR, prio 10)"; set `budget-wake-input` = 200 and `budget-rtt-input` = 150; click `start-run-button`. | `live-status` goes starting → running; `start-run-button` disabled; `stop-run-button` enabled. |
| 2 | 0:15–0:45 | Watch the run (live 15 s; mock replay ≈5 s). | `run-progress` rises to 100 %; `histogram-wake` and `histogram-rtt` bars appear and grow; `timeline-chart` extends; `miss-counter-wake` becomes > 0 and red; at least one spike toast; `worst-case-card` updates. Mock: final worst case 4127.4 µs wake. |
| 3 | 0:45–1:00 | Run finishes. | `gate-badge` = **GATE FAIL**; `gate-rules-table` shows the failing rules (mock: 6 of 6 failed); `stats-table` filled (mock wake p99.9 4028.6 µs, rtt p99.9 3183.0 µs); `start-run-button` enabled again. |
| 4 | 1:00–1:20 | Click `explain-button`. | `ai-panel` shows a summary, ≥2 findings (one `critical`), ≥1 suggestion whose patch is `SCHED_FIFO` / 60; provider chip (`mock`). |
| 5 | 1:20–1:50 | Click `apply-suggestion-button` on the FIFO suggestion. | A new run starts with policy SCHED_FIFO, priority 60 (visible in the controls/label), live view resets, completes; `gate-badge` = **GATE PASS** (mock: 8 of 8 rules, wake p99.9 55.9 µs, max 166.6 µs). Real/simulated target: wake p99.9 at least 5× lower than run A. |
| 6 | 1:50–2:00 | Click `compare-button` (compares with the previous run). | `compare-view` opens: overlaid histograms; `compare-headline` states the improvement (mock: `B vs A: wake p99.9 -98.6% (4028.6 us → 55.9 us) ... gate FAIL → PASS`); two gate badges (red, green); `config-diff` lists policy and priority (and mlockall). |

Extra acceptance checks (not in the 2-min video):
- E1 History: `/runs` lists ≥ 4 runs; selecting two and clicking Compare opens the same view.
- E2 Stop: start a run, click `stop-run-button` after ≥2 s → status `stopping` then `aborted`, partial data kept.
- E3 Target down (live mode only): with `TARGET_HOST` pointing nowhere, Start shows the `TARGET_UNREACHABLE` message and no run is created.
- E4 CLI: `npm run gate -- --preset default-rr10 --workload cpu_stress` exits **1** and prints `GATE: FAIL`; `npm run gate -- --preset tuned-fifo60 --workload cpu_stress` exits **0**; `--priority 300` exits **2**; unreachable `--target` exits **3**.
- E5 Offline: with the network disabled and `npm run dev:mock`, steps 0–6 work.
- E6 Reload resilience: reload the page mid-run in live/simulated mode → `snapshot` restores the live view.

The **video** (≤ 3 min, YouTube public) follows steps 0–6 on the real QEMU target, plus (≈30 s) an on-screen WSL terminal showing: `uname -a` on the QNX target (proves QNX 8.0), `pidin` listing `jitterbug-probe`/`-echo`/`-stress`, and `cat /dev/jitterbug` (if built), and the CLI gate exit codes 1 then 0. No third-party logos or music; narrate it.

## 11. Schedule (Dubai time) and work split

| When | Milestone |
|---|---|
| Thu 10 Dec night | Phase 1 docs (this). Boss creates root files (Appendix A/B), copies docs, creates worktrees. **User starts QNX prerequisites now (critical path, they have waiting time):** request QNX Everywhere licence (can take up to an hour), install WSL2 Ubuntu 22.04, QNX Software Center, SDP 8.0, QSTI package. |
| Fri 11 Dec | Backend: collector + simulated probe + REST/SSE + CLI + gate + tests (`npm run dev` works on sim). Frontend: dashboard + live view against mock JSON, then against the simulated backend. Target C probe skeleton compiles with `qcc` (needs SDP). |
| Sat 12 Dec | Probe wake loop on QEMU streaming to the real collector (first real data); frontend polish; history + compare. |
| Sun 13 Dec | msg-rtt + echo + stress on QEMU; I/O stress, resmgr (Should); AI panel; run the full demo on real target. |
| Mon 14 Dec | Integration, QA (Phase 3), evidence capture, README. **Feature freeze 22:00.** |
| Tue 15 Dec | Record video by 12:00, final README check, **submit by 18:00 Dubai** (5 h buffer before 23:00). |

Phase 2 parallel work (isolated worktrees `feat/backend`, `feat/frontend`, locked to their folders):
- **Backend Definition of Done:** `npm run dev -w backend` serves every endpoint in API_CONTRACT; zod contract tests parse every `responses` entry of MOCK_DATA with the matching schema; gate/stat unit tests reproduce `runs[*].gate` from `runs[*].metrics`; simulated end-to-end test (start run via REST, read SSE, assert terminal event and stored run); CLI exit codes 0/1/2/3 verified; `backend/target` compiles with `qcc` on a machine with the SDP (or, until then, is syntax-checked and reviewed); `BUILD_QNX.md` written.
- **Frontend Definition of Done:** `USE_MOCK=true npm run dev -w frontend` walks demo steps 0–6 using only MOCK_DATA; live mode works against the backend simulated target; all `data-testid`s present; no console errors; type file matches the contract.
- Because the target link and SDP may not be available on day 1, the backend engineer builds in this order: (1) collector + sim + API, (2) CLI, (3) C probe wake loop, (4) rtt/echo/stress, (5) resmgr.

## 12. Change protocol
After Phase 1, `SPEC.md`, `API_CONTRACT.md`, `MOCK_DATA.json` are frozen. A needed change is appended to `docs/CHANGES.md` as `## <date time> <agent> <short title>` + what changes + which files/endpoints + migration notes, and flagged to the Boss in the status report. The Boss applies approved changes (re-running the generator is not available to workers; edit the JSON by hand and keep it valid) and notifies the other agent. Additive, backward-compatible fields are the preferred kind of change.

## 13. Submission checklist (owner: Boss, executed Mon–Tue)
- [ ] Public repo with `LICENSE` (Apache-2.0, OSI-approved) visible in the repo About box. Repo created during the Submission Period (the rules require this for the Ports category; the QNX project here is new anyway: verify in /rules).
- [ ] README top section "Built for QNX 8.0": **QNX SDP 8.0.x, target = Quick Start Target Image x86_64 under QEMU (version recorded), toolchain = `qcc -Vgcc_ntox86_64` from SDP 8.0, host = Windows 11 + WSL2 Ubuntu 22.04**; exact reproduction commands; table of QNX-specific files and APIs (`backend/target/src/*.c`: `clock_nanosleep`, `pthread_setschedparam`, `ThreadCtl`, `ChannelCreate`/`name_attach`/`MsgSend`/`MsgReceive`/`MsgReply`, `resmgr_attach`, `mlockall`, `ClockCycles`).
- [ ] `backend/target/evidence/` committed: `uname-a.txt`, `pidin.txt`, `probe-log.txt`, `jitterbug-dev.txt` (cat /dev/jitterbug), `qemu-run-default.json`, `qemu-run-tuned.json` (real `Run` JSON from QEMU), `qsti-version.txt`, screenshots.
- [ ] README states what is mock/simulated and what is real.
- [ ] Demo video < 3:00 on YouTube (public), shows QEMU target; no third-party trademarks/music.
- [ ] Devpost: description text (features, how QNX is used, file pointers), category = Developer Tooling & Host Tools, repo URL, video URL, build/run instructions (QNX version, target, toolchain), tick the "Best use of QNX-specific technologies" entry if the form offers it (UNKNOWN: check the form).
- [ ] Check /rules for AI-assistance disclosure requirements (UNKNOWN: not read in detail).

## 14. Research notes (APIs and environment) and UNKNOWNS

Sources read (fetched 10 Dec 2026):
- Hackathon page: https://qnx.devpost.com/ (categories, prizes, criteria, submission rules quoted above). Rules: https://qnx.devpost.com/rules. Resources: https://qnx.devpost.com/resources.
- QSTI for QEMU: https://www.qnx.com/developers/docs/qnxeverywhere/com.qnx.doc.target_images/topic/qsti_qemu/about.html (free licence → QNX Software Center → SDP 8.0; QSTI QEMU runs on Ubuntu 22.04/24.04) and https://www.qnx.com/developers/docs/qnxeverywhere/com.qnx.doc.target_images/topic/qsti_qemu/getting_started.html (package `com.qnx.qnx800.quickstart.qemu`, `unpack_qemu_image.sh`, `source qnxsdp-env.sh`, `mkqnximage --run`, `mkqnximage --getip`; recommends QEMU 10).
- `mkqnximage`: https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/m/mkqnximage.html (QEMU supported only on Ubuntu hosts; Windows hosts: VMware, VirtualBox; Windows needs `qnxsdp-env.bat`).
- Third-party WSL2 recipe with fixes we should copy: https://github.com/thegoodengineers/qnx-porter/blob/main/SETUP.md (WSL2 Ubuntu works; needs `br0` bridge via QNX's `qemu/net.sh` as root, `dnsmasq-base`, `kvm` group, add `sshd-auth` to the image snippet or sshd will not start in SDP 8.0, use `setsid nohup` on WSL; `mkqnximage --noprompt --type=qemu --arch=x86_64 --ip=172.31.1.11 --hostname=... --ssh-ident=...pub --ram=2G --cpu=4`). **Third-party, unverified by us.**
- QNX C library reference (8.0), all pages confirmed to exist: `ClockCycles` https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/clockcycles.html (RDTSC on x86; **on x86_64 the frequency is determined at boot, is not exact and can vary between boots**; so we use `CLOCK_MONOTONIC` ns for measurements and report `cycles_per_sec` only as metadata); `ClockPeriod` https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/clockperiod.html (in 8.0 the `new` argument is **not used**, so we cannot change the tick; we record `clock_getres` instead); `clock_nanosleep` .../c/clock_nanosleep.html; `clock_gettime` .../c/clock_gettime.html (the index also lists `clock_gettime_mon_ns()`, a nanosecond variant); `timer_create` .../t/timer_create.html; `MsgSend` .../m/msgsend.html; `MsgReceive` .../m/msgreceive.html; `pthread_setschedparam` .../p/pthread_setschedparam.html; `ThreadCtl` .../t/threadctl.html (`_NTO_TCTL_RUNMASK`); `sched_setscheduler` .../s/sched_setscheduler.html; `resmgr_attach` .../r/resmgr_attach.html; `iofunc_attr_t` .../i/iofunc_attr_t.html. (Base: `https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/`.)

UNKNOWNS (verify early on the real target; each has a fallback):
1. **Timer granularity / `clock_getres` on QSTI QEMU.** If wake latencies are quantised to ~1 ms the 200 µs budget is meaningless. Fallback: raise default budgets (e.g. wake 2000 µs) and period to match; report `clock_res_ns` in the UI. Decide on Sat 12 Dec from the first real data.
2. **QEMU noise floor.** TCG (no KVM) or a busy host can add ms-level jitter on its own. Mitigations: KVM in WSL2 (UNKNOWN if available on this PC; nested virtualization may be required), `-smp 4`, pin QEMU; tell the user results are relative.
3. **Is `br0` networking (172.31.1.0/24) reachable from the Windows side?** Assumed not; the collector runs in WSL2. Alternative: QEMU user-mode networking with host-forwarded ports (`hostfwd=tcp::7700-:7700`) if `mkqnximage` options allow it.
4. **Priority of the QNX network stack (io-sock) vs stress threads.** If stress at 10 starves TCP sends, live streaming stalls (data is not lost: rings hold the whole run). Mitigation: reporter priority 11 (already in the design), or stress priority 5.
5. **Default scheduling policy/priority and RR timeslice** of a process started from the QSTI shell: believed SCHED_RR priority 10 and a ~4 ms timeslice (4 × clock period) but not verified; the "default" preset sets them explicitly so the result does not depend on this.
6. `name_attach()` availability for local names on QSTI (needs the name service in procnto; should be built in): fallback `ChannelCreate` + a file with the channel id / `/dev/name` path.
7. **Writable directory for I/O stress** on QSTI (`/tmp` vs `/data`), and whether `ssh`/`scp` to the QSTI works with `--ssh-ident` (the qnx-porter recipe suggests yes).
8. Whether the free licence works for QSC on **WSL2** headless (GUI installer via WSLg; qnx-porter documents it, we have not tried).
9. Rules details not yet read in full: AI-assistance disclosure, "new repository created during the Submission Period" scope, what else the form asks.
10. LLM provider/API key for the video (the `mock` provider is the default and always works).

## Appendix A: root `package.json` (Boss creates before workers branch)

```json
{
  "name": "jitterbug",
  "private": true,
  "version": "0.1.0",
  "license": "Apache-2.0",
  "engines": { "node": ">=20" },
  "workspaces": ["backend", "frontend"],
  "scripts": {
    "dev": "concurrently -k -n api,ui -c cyan,magenta \"npm run dev -w backend\" \"npm run dev -w frontend\"",
    "dev:mock": "cross-env USE_MOCK=true npm run dev -w frontend",
    "build": "npm run build -w backend && npm run build -w frontend",
    "test": "npm run test -w backend && npm run test -w frontend",
    "gate": "npm run gate -w backend --",
    "target:build": "npm run target:build -w backend",
    "target:up": "npm run target:up -w backend",
    "target:status": "npm run target:status -w backend",
    "target:down": "npm run target:down -w backend",
    "target:evidence": "npm run target:evidence -w backend"
  },
  "devDependencies": { "concurrently": "^9.0.0", "cross-env": "^7.0.3" }
}
```
Workspace scripts the workers must provide: backend `dev`, `build`, `start`, `test`, `gate`, `sim:probe`, `target:build|up|status|down|evidence` (each `node scripts/wsl-run.mjs target/scripts/<name>.sh`); frontend `predev`/`prebuild` (`node scripts/sync-mock.mjs`), `dev`, `build`, `start`, `test`.

## Appendix B: `.env.example`
```
USE_MOCK=false
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000
PORT=4000
CORS_ORIGIN=http://localhost:3000
# TARGET_HOST=172.31.1.11   # unset = simulated target
TARGET_PORT=7700
MOCK_TARGET=false
DATA_DIR=./backend/data
SEED_DEMO_RUNS=true
AI_PROVIDER=mock
# AI_BASE_URL=https://api.example.com/v1
# AI_API_KEY=
# AI_MODEL=
QNX_SDP_DIR=~/qnx800
QNX_TARGET_IP=172.31.1.11
TARGET_SSH_USER=root
WSL_DISTRO=Ubuntu-22.04
LOG_LEVEL=info
```

## Appendix C: simulator latency model (informative; matches the generator behind MOCK_DATA)
Latency in µs per sample, base `lognormal(median, sigma)` plus contention. Run A (RR@10, CPU stress): wake base median 62 σ 0.55, rtt median 34 σ 0.5; contention bursts every ~120 ms lasting 8–70 ms during which 75 % of wake samples (60 % of rtt) gain `4000·u^1.6` µs (rtt `3200·u^1.8`, u uniform 0..1). Run B (FIFO@60, CPU stress): wake median 18 σ 0.33, rtt median 12 σ 0.38, 0.4 % of samples gain an exponential tail (mean 22 µs / 15 µs). Idle (RR@10): wake median 24 σ 0.42, rtt median 15 σ 0.4, 0.3 % exponential tail (mean 45 / 25 µs). I/O stress (RR@10): median 40 / 22, bursts every ~300 ms lasting 3–25 ms adding up to 900 / 600 µs. For other priority/policy combinations the engineer should interpolate: a probe with policy FIFO or priority above the stress priority behaves like B; RR/OTHER at or below the stress priority behaves like A (scaled by workload); idle always like Idle. Seeded RNG (seed = hash of run id) for reproducibility. These numbers are **synthetic, not QNX measurements** and must be labelled simulated.

## 15. Validation performed by the architect (Phase 1)
Script `validate_docs.py` (architect scratch dir, not shipped) checked: `MOCK_DATA.json` parses; every one of the 12 endpoint sections in API_CONTRACT has a `responses` entry and every documented status row (31) has a body; each run's histogram sums to its count, percentiles are ordered, miss ratios and budgets match, timeline miss sums match, the worst spike equals the max, every gate rule's `passed` equals `actual <= limit`; list headlines match full runs; each stream replay starts with `snapshot`, ends with a terminal event with consistent envelopes and a final `run` equal to the stored run; all `$lookup`s resolve; all 12 ordered run pairs have a comparison; explanations exist for all runs and the A→B pair. MOCK_DATA numbers are **synthetic** (seeded model, Appendix C), generated by `gen_mock.py` + `probe_model.py` in the same scratch dir (`/workspace/qnx-rtjitter/tools/`).
