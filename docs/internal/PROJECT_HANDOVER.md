# PROJECT_HANDOVER: Jitterbug

Handover for an AI coding agent with no earlier context. Last updated Dec 13, 2026 (Dubai time).
Repository: https://github.com/eepyarun/jitterbug (public, Apache-2.0). Hackathon: QNX Global Hackathon, deadline Tue Dec 15, 2026, 11 PM Dubai.

**Freeze:** after the Dec 13 docs push, the repo is frozen for video recording. Only docs and evidence changes were made in that push; no application logic changed.

## 1. Project overview and positioning

- **Tagline:** "Real-time deadline budgets, enforced in CI, on the actual QNX 8.0 target".
- **Category:** Developer Tooling & Host Tools; targeting the **Best use of QNX-specific Technologies** bonus.
- **Audience:** engineers shipping on QNX (automotive ADAS and digital cockpit, robotics, medical devices, industrial control), plus release and safety leads who need evidence that timing requirements held for a build.
- **Problem:** worst-case (tail) latency misses that ordinary tests and averages don't show.
- **Change:** a timing budget becomes a CI gate on the real QNX target, with a JSON report artefact, deterministic exit codes, and an A/B compare view that proves whether a scheduling fix worked.
- **QNX differentiators:** the measurement runs on QNX, uses native `MsgSend`/`MsgReceive`/`MsgReply` round trips between processes, QNX scheduling (`SCHED_FIFO`/`SCHED_RR`, priorities, runmasks), and a `/dev/jitterbug` resource manager.
- Formerly called *RT-Jitter Lab*.

## 2. Tech stack and repo map

Stack: C (QNX SDP 8.0, `qcc`), Node.js ≥ 20, TypeScript, Fastify 5 (REST + SSE), Zod, Next.js 14, React, Tailwind CSS, Vitest, QEMU, WSL2 Ubuntu 22.04.

```
AGENTS.md                  working rules (SPEC.md and API_CONTRACT.md are the source of truth)
README.md                  overview, quick start, QNX build/run, CLI gate, CI example
PROJECT_HANDOVER.md        this file
package.json               npm workspaces (backend, frontend); npm run dev / dev:mock / build / test / gate
backend/                   host collector
  src/server.ts, app.ts    Fastify server and app wiring
  src/routes/              health, target, options, runs, stream (SSE), compare, explain
  src/collector/           run-manager (run lifecycle), link (TCP to probe), wire, stats, gate, summary, options, validate
  src/cli/gate.ts          jitterbug-gate CLI
  src/sim/                 in-process simulated probe (fake-probe)
  src/ai/                  explainer: explain.ts, rules.ts, providers/mock.ts, providers/openai-compatible.ts
  src/store/run-store.ts   JSON-file run store (DATA_DIR, default backend/data/runs)
  target/                  on-target QNX C code: src/{probe,measure,echo,stress,resmgr,wire}.c, Makefile, shim/, scripts/
  test/                    vitest suites
  smoke_test.mjs           end-to-end smoke test
frontend/                  Next.js 14 dashboard (src/app pages, src/components, src/lib store/api)
scripts/qnx/               build.sh, deploy.sh, run.sh, evidence.sh, vm.sh (one-script VM control)
target/Makefile            wrapper: make -C target
tools/qnx-syntax-check/    host-gcc syntax check of the QNX code paths with stub headers (not a QNX build)
docs/                      SPEC.md, API_CONTRACT.md, CHANGES.md, MOCK_DATA.json, SUBMISSION.md, DEVPOST_SUBMISSION.md,
                           DEMO_SCRIPT.md, VIDEO_SCRIPT.md, KNOWN_LIMITATIONS.md, evidence/, examples/, images/
```

## 3. System architecture

```mermaid
flowchart LR
  subgraph Host["Host (Windows 11 + WSL2 Ubuntu 22.04)"]
    UI["Next.js 14 dashboard :3000"]
    API["Fastify collector :4000<br/>REST + SSE, stats, gate, run store"]
    CLI["jitterbug-gate CLI<br/>exit 0..5"]
    SIM["Simulated probe<br/>(TARGET_HOST unset)"]
    STORE[("DATA_DIR/runs/*.json")]
  end
  subgraph QNX["QNX 8.0 target (x86_64 QEMU quickstart image)"]
    PROBE["jitterbug-probe<br/>wake task + MsgSend client<br/>TCP :7700"]
    ECHO["jitterbug-echo<br/>name_attach jitterbug_echo"]
    STRESS["jitterbug-stress<br/>CPU / I/O load"]
    RESMGR["/dev/jitterbug resmgr<br/>JSON live counters"]
  end
  UI -- "REST + SSE" --> API
  CLI --> PROBE
  CLI -. "--server" .-> API
  API -- "NDJSON over TCP 7700 (host connects)" --> PROBE
  API -. "simulated mode" .-> SIM
  PROBE -- "MsgSend / MsgReply" --> ECHO
  PROBE -- "spawn / stop" --> STRESS
  PROBE --- RESMGR
  API --- STORE
```

A run: the dashboard or CLI starts a run; the collector connects to the probe on TCP 7700 and sends `START`; the probe applies the scheduling, starts echo and stress, and streams sample batches as NDJSON; the collector computes statistics, streams live updates over SSE, evaluates the gate and stores the run. The probe serves one client at a time; a second connection gets `E_BUSY`.

## 4. QNX 8.0 implementation details (checked against source)

| Item | Source | Notes |
|---|---|---|
| Build | `backend/target/Makefile` | `qcc -Vgcc_ntox86_64 -std=gnu11 -Wall -Wextra -O2 -D_QNX_SOURCE`; `ARCH=aarch64le` exists, untested |
| Clock | `common.h` `rtj_now_ns` | `clock_gettime(CLOCK_MONOTONIC)` converted to `uint64_t` ns |
| Periodic loop | `measure.c` | `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &deadline)`, retries on EINTR; `wake = now - deadline` (0 if early); deadline advances by the period, so late wake-ups are recorded, not skipped |
| Round trip | `measure.c` | `name_open("jitterbug_echo")` (retries up to ~2 s), then `t1 = now; MsgSend(...); t2 = now`; a failed MsgSend ends the run with `E_INTERNAL` |
| Echo server | `echo.c` | `name_attach`, `MsgReceive`, `MsgReply` |
| Scheduling | `measure.c` | `pthread_setschedparam(pthread_self(), policy, &sp)`; failure returns `E_SCHED` (the Linux shim can continue only with `RTJ_SHIM_ALLOW_NONRT`) |
| Priority bounds | `probe.c` `handle_start` | checked against `sched_get_priority_min/max`; the API limits priority to 1..63 |
| Runmask | `measure.c` | `ThreadCtl(_NTO_TCTL_RUNMASK, ...)`; failure returns `E_SCHED` |
| Memory lock | `measure.c` | `mlockall(MCL_CURRENT \| MCL_FUTURE)`; failure returns `E_SCHED`; `munlockall()` at the end |
| Reporter thread | `probe.c` | separate thread at FIFO priority 11, drains rings every 250 ms, sends batches, heartbeats, `done` |
| Rings | `ring.h` | lock-free SPSC ring of `uint32_t` ns samples, **saturating** at `UINT32_MAX` |
| Resource manager | `resmgr.c` | `dispatch_create`, `resmgr_attach("/dev/jitterbug")`, `iofunc_*`; read returns JSON counters |
| Children | `probe.c` | `posix_spawn` of echo and stress; `kill_child` sends SIGTERM, then SIGKILL, and reaps |
| Signals | `probe.c` | only `SIGPIPE` is ignored; no SIGINT/SIGTERM handler (see audit) |

## 5. Measurement engine and CI gate contract

- **Units:** samples travel as integer **nanoseconds** (wire batches); API, reports and UI use **microseconds**, rounded to 0.1 µs after computing on ns (`stats.ts`).
- **Percentiles:** nearest rank on ascending-sorted samples, `sorted[ceil(p/100·N) − 1]`, with p in tenths to avoid floating-point error (`nearestRank`). Live stats above 200k samples use histogram interpolation.
- **Misses:** a sample strictly greater than the budget. `miss_ratio = misses / count`.
- **Gate rules** (`gate.ts` `evaluateGate`), per measured metric:
  - `miss_ratio ≤ max_miss_ratio` (default 0.001)
  - `p99.9 ≤ budget`
  - `max ≤ hard_limit_multiplier × budget` (default multiplier 5)
  - optional `baseline_p999`: p99.9 ≤ baseline p99.9 × (1 + max_regression_pct/100), default 20%
  - PASS only if every rule passes.
- **Defaults in code:** wake 200 µs, RTT 150 µs (hardware budgets). Dashboard default run duration 15 s. **QEMU demo budgets:** wake 15000 µs, RTT 1500 µs, passed per run (earlier recorded runs used 10000 µs).
- **Re-gate** (`POST /api/runs/:id/gate`): recomputes misses from raw samples; without raw samples it counts whole histogram buckets.
- **CLI exit codes:** 0 PASS, 1 gate FAIL, 2 usage/validation, 3 target unreachable, 4 run did not complete (aborted, failed, timeout, lost), 5 internal.
- **CLI flags** (from `gate.ts`): `--preset`, `--workload`, `--policy`, `--priority`, `--runmask`, `--mlockall`, `--period-us`, `--payload-bytes`, `--duration-s`, `--wake-budget-us`, `--rtt-budget-us`, `--max-miss-ratio`, `--hard-limit-multiplier`, `--baseline`, `--max-regression-pct`, `--target`, `--simulate`, `--server`, `--out` (default `./jitterbug-report.json`), `--json`, `--timeout-s`, `--help`.
- Schemas: `docs/API_CONTRACT.md` and `backend/src/schemas.ts`.

## 6. AI explainer and frontend

- **Explainer** (`backend/src/ai/`): default provider `mock` is a rule-based explainer (`rules.ts`) that reads the run's metrics, gate and config (policy, priority vs stress priority, mlockall, runmask) and, for comparisons, the config diff. With `AI_PROVIDER=openai-compatible` it calls `{AI_BASE_URL}/chat/completions` (`AI_MODEL`, optional `AI_API_KEY`), sends the run JSON plus the rule-based draft, validates the reply with Zod, and **falls back to the rules** (`provider: "fallback-rules"`) on any error or missing settings. The system prompt says never to invent numbers and to flag simulated data. The LLM output is schema-checked but its numbers are not cross-checked against the input.
- **Frontend pages:** `/` Dashboard (Run setup, live status, histograms, timeline, worst case, stats, gate rules, explainer, what-if re-gate), `/runs` History (select two, Compare, Delete), `/runs/[id]` run detail, `/compare` picker or compare view (`?a=&b=`).
- **State:** Zustand-style store in `frontend/src/lib/store.ts`; live updates over SSE (`lib/live.ts`); target status polled every 10 s. `USE_MOCK=true` switches to `mock-api.ts` backed by `docs/MOCK_DATA.json`.
- **Mode banner** (`ModeBanner.tsx`): "MOCK DATA", "SIMULATED TARGET", "QNX 8.0.0 LIVE TARGET", "QNX TARGET UNREACHABLE", "BACKEND UNREACHABLE", "CONNECTING". Synthetic runs get a "simulated" chip.
- Look: "bench record" style, IBM Plex Sans/Mono, warm graphite background; compare A is a warm outline, B solid paper.

## 7. Verified commands and QNX QEMU results

Inside WSL as root, repo `/root/jitterbug-live`:

```bash
npm install
npm run dev                 # simulated target unless TARGET_HOST is set
npm run dev:mock            # dashboard only, offline mock
npm run build && npm test
node backend/smoke_test.mjs
bash tools/qnx-syntax-check/check.sh

bash scripts/qnx/vm.sh up        # boot QEMU guest, build with qcc, deploy as qnxuser + sudo, start probe
bash scripts/qnx/vm.sh host      # backend + dashboard against the guest (background)
bash scripts/qnx/vm.sh status
bash scripts/qnx/vm.sh host-stop
bash scripts/qnx/vm.sh down

# CLI gate on the real guest, QEMU budgets 15000/1500
npm run gate -- --target 192.168.122.146:7700 --preset default-rr10 --workload cpu_stress --duration-s 20 --timeout-s 150 --wake-budget-us 15000 --rtt-budget-us 1500   # expect FAIL, exit 1
npm run gate -- --target 192.168.122.146:7700 --preset tuned-fifo60  --workload cpu_stress --duration-s 20 --timeout-s 150 --wake-budget-us 15000 --rtt-budget-us 1500   # usually PASS, exit 0
```

Recorded before/after on QNX 8.0 QEMU (CPU stress, 1 ms period, 20 s; `docs/evidence/`):

| | A: default SCHED_RR prio 10 | B: SCHED_FIFO prio 60 + mlockall |
|---|---|---|
| Wake p50 / p99 / p99.9 / max | ≥ 4294967.3 µs (saturated) | 493.9 / 675.8 / 2336.5 / 5331.6 µs |
| MsgSend RTT p50 / p99.9 | 911.7 / 3007.0 µs | 15.5 / 119.3 µs (about 25× lower p99.9) |
| Gate, default budgets 200/150 | FAIL | FAIL |
| Gate, QEMU budgets when recorded (wake 10000, RTT 1500) | FAIL, exit 1 | PASS, exit 0 |

Verification at the current QEMU budgets (wake **15000**, RTT 1500), Dec 13, `docs/evidence/gate-15ms/`:

| Run | Wake p50 / p99 / p99.9 / max (µs) | RTT p50 / p99.9 / max (µs) | Gate |
|---|---|---|---|
| CLI A `run_dedb2eec` | 4294967.3 saturated | 973.7 / 8933.8 / 19260.3 | FAIL, exit 1 |
| CLI B run 1 `run_83088c42` | 138.9 / 1772.8 / 7447.4 / 12400.2 | 19.9 / 716.0 / 3835.8 | PASS, exit 0 |
| CLI B run 2 `run_1f96a403` | 302.7 / 1390.4 / 5420.4 / 11229.8 | 19.8 / 739.9 / 4390.3 | PASS, exit 0 |
| CLI B run 3 `run_0077979c` | 657.9 / 5861.0 / 10312.5 / 12918.3 | 20.3 / 1321.0 / 11882.7 | FAIL, exit 1 (`rtt.max` 11882.7 > 7500) |
| CLI B run 4 `run_d93d9170` | 967.6 / 1483.0 / 5808.5 / 14557.6 | 12.2 / 660.7 / 2186.2 | PASS, exit 0 |
| API A `run_574ddc96` | 4294967.3 saturated | 969.4 / 4031.8 / 8605.2 | FAIL |
| API B `run_b5897e66` | 572.0 / 2745.8 / 6726.2 / 11178.7 | 23.2 / 1012.9 / 4457.7 | PASS |

Compare: http://localhost:3000/compare?a=run_574ddc96&b=run_b5897e66 ("gate FAIL → PASS").

**Caveats:** QEMU timings are proof the tool runs on QNX, not hardware benchmarks. The guest's clock tick is 1 ms (`clock_res_ns` 1000000) and `ClockPeriod` returns errno 48, so the default 200 µs wake budget cannot pass on this guest. B's tail varies between runs.

## 8. Git state and known issues

- Branch `publish` in `/root/jitterbug-live`, based on `5f6950f` ("Jitterbug: real-time deadline budgets enforced in CI on QNX 8.0"), the single commit published as GitHub `main`.
- Baseline `git status` before this work: only `package-lock.json` modified by `npm install` (not committed; restored before committing).
- `git log -n 5` in `/root/jitterbug-live` showed only `5f6950f` (the publish branch is a single squashed commit).
- Dec 13 follow-up (docs only): pushed e5910e7 and ec5e487 to GitHub main; later docs-only commit adds a "Test it yourself (judges)" section to the README, short versions in the submission docs, troubleshooting guidance that B failing is first a 200/150 budget issue, and demo-script budget and "try it yourself" beats. Simulated CLI check at 200/150: A failed 3 of 3 (exit 1), B passed 3 of 3 (exit 0).
- Older WSL working repo `/root/jitterbug` is at d40cb74 (stale; history of the build).

### Baseline checks (Dec 13, 2026, `/root/jitterbug-live`, Node v20.20.2)

| Check | Result |
|---|---|
| `npm run build` | exit 0 |
| `npm test` | exit 0; backend 7 files, 88 tests passed; frontend 7 files, 39 tests passed |
| `node backend/smoke_test.mjs` | exit 0; "SMOKE OK: 80/80 checks passed" |
| `tools/qnx-syntax-check/check.sh` | exit 0; "syntax check passed (this is not a qcc build)" |

### Known issues and today's findings

- **QEMU SDL/GL crash on first boot (Dec 13):** the QNX image's `local/snippets/qemu_options.custom` adds `-display sdl,gl=on`; on the first boot QEMU crashed about a minute in (segfault in `libd3d12core.so`, WSL graphics). The next boot stayed up. If it recurs, try `QEMU_OPTIONS="-display none" bash scripts/qnx/vm.sh up` (this setting was not confirmed to change the QEMU command line).
- **Scripts need a password without a terminal:** `scripts/qnx/deploy.sh`, `run.sh` and `evidence.sh` fail with "cannot ssh" when run non-interactively, because there is no key. Run them as `QNX_SSH_PASSWORD=qnxuser bash scripts/qnx/deploy.sh`. `vm.sh` handles this itself. Once, `deploy.sh` failed with "Resource busy" while the probe ran; stopping the probe first fixed it.
- **Tuned run not always PASS on QEMU**, even at 15000 µs (see table: 3 of 4 CLI B runs passed).
- **Unverified:** `ARCH=aarch64le`, bare-metal hardware, the GitHub Actions example on a real runner.

## 9. Read-only code audit (not fixed; repo frozen)

Prioritised list. **No P0 found**: nothing found would make the demo or a documented claim wrong.

**P1**
1. **Aborted runs can show GATE PASS.** `run-manager.ts` `finalize` evaluates the gate for `aborted` runs as well as completed ones. The CLI maps any non-completed run to exit 4, so CI is safe, but the dashboard or API can display PASS for a run stopped early. Zero-sample runs get no metrics and no gate, and failed runs get no gate, so they cannot pass. Dropped samples are counted (`samples.dropped`) but are not a gate rule.
2. **4294967.3 µs cap.** Confirmed: samples are stored as `uint32_t` ns and **saturate** at `UINT32_MAX` ns = 4294967.295 µs (`ring.h`, `measure.c`). It is intentional, documented in SPEC ("uint32_t ns, saturating") and explained in the README and evidence notes as a floor. It does not wrap around, and a saturated value always fails the gate. Using `uint64_t` end to end would give exact multi-second lateness; that is a wire-protocol and storage change, not needed for correctness of the verdict.

**P2**
3. **No SIGINT/SIGTERM handler in the probe.** Killing the probe during a run relies on the default termination; echo/stress children may be left running until `slay` (the scripts slay them before restart).
4. **Reporter thread scheduling is best effort:** the return value of its `pthread_setschedparam` is ignored (documented as best effort).
5. **CLI output** lists each metric's p50/p99/p99.9/max, budget and misses, and each rule as `actual <= limit`, but does not print the miss amount (actual − limit). `--out` is written for completed runs including exit 1 (verified: report files exist for the failed runs).
6. **Provenance:** simulated runs carry `target.kind: "simulated"` in JSON and API, `/api/health` reports `mode`, the CLI says "simulated target (SYNTHETIC data)", and the UI shows banners and chips. Adequate; the report JSON has no separate top-level "synthetic" boolean.
7. **Clock and conversions:** monotonic clock and ns→µs conversion look correct; absolute-time sleeps avoid drift.
8. **Error checks:** sched, runmask, mlockall, spawn and MsgSend failures are checked and reported. MsgSend connection is closed with `name_close`; the resmgr thread is detached and ends with the process.
9. **Test gaps:** no direct tests found for CLI exit codes 4 and 5 through the CLI, for aborted runs not passing in the API/UI, or for saturated `UINT32_MAX` samples end to end. Percentile and gate tests exist (`stats.test.ts`, `gate.test.ts`).
10. **Explainer grounding:** rule-based output is derived from run data. LLM output is schema-validated and prompted not to invent numbers, but not verified against the input.
11. **README GitHub Actions YAML:** indentation checked by eye and matches `docs/examples/github-actions-jitterbug-gate.yml`; all flags in it exist in the CLI. Not executed on a runner.

## 10. Component status

| Component | Status | Completed | Remaining (P0/P1/P2) |
|---|---|---|---|
| QNX Target C Code | Verified on QNX 8.0 QEMU x86_64 | qcc build, probe/echo/stress, resmgr, scheduling, mlockall | P2 signal handling; P1 optional uint64 samples; aarch64le untested |
| Measurement Engine | Working | nearest-rank percentiles, histograms, misses, gate rules, baseline rule | P1 aborted-run gate display |
| Backend & SSE | Working | REST, SSE, run store, E_BUSY fix verified on guest | P2 provenance boolean |
| CLI Gate | Working | exit codes, report file, baseline | P2 print miss amount; P2 exit-code tests |
| AI Explainer | Working (rules default) | rules, optional LLM with fallback | P2 verify LLM numbers |
| Frontend Dashboard | Working | live run, history, compare, gate, explainer | none blocking |
| Automated Tests | Green | 88 backend + 39 frontend tests, 80 smoke checks | P2 coverage gaps above |
| Docs & Submission Readiness | Ready for review | README, submission, Devpost, demo script, limitations, evidence incl. 15000 µs runs | video upload and `<<YouTube URL>>`; Devpost form is manual |

## 11. INSTRUCTIONS FOR THE NEXT AI CODING AGENT

1. Read `PROJECT_HANDOVER.md` completely first.
2. Run `git status` and `git diff` before modifying files; preserve uncommitted user work.
3. Cross-check docs against the actual source code before trusting claims.
4. Run `npm test`, `npm run build` and `node backend/smoke_test.mjs` before and after edits.
5. Never rebuild from scratch; prioritise P0 QNX/measurement correctness over cosmetic features.
6. Do not rewrite recorded evidence outputs; add new evidence files instead.
7. Respect the freeze: after Dec 13 the repo is frozen for video recording unless Arun says otherwise.
8. Never print or commit myQNX credentials or licence keys.
9. Update `PROJECT_HANDOVER.md` after every significant milestone.

## 12. Final scorecard

No numeric scores are given, because none were measured. Remarks only.

| Area | Remarks |
|---|---|
| Technical Implementation | End-to-end flow works: probe → collector → dashboard → gate → report. Audit found no P0; P1 items are aborted-run gate display and the documented uint32 saturation. |
| Design & UX | Consistent "bench record" dashboard with clear mode banners and synthetic labels; not re-reviewed visually in this pass. |
| QNX Integration | Real QNX APIs used and verified on QNX 8.0 x86_64 QEMU; aarch64le and hardware unverified. |
| Testing & Reliability | Build, tests and smoke test green. Tuned run on QEMU passes most but not all runs because of tail variance. |
| Docs & Submission Readiness | Docs updated to the 15000 µs QEMU budget with honest variance notes; video URL still to be filled. |

## 13. Remaining checklist

- [ ] Arun records the demo video (`docs/internal/DEMO_SCRIPT.md`), uploads it, and `<<YouTube URL>>` is filled in `docs/SUBMISSION.md`, `docs/DEVPOST_SUBMISSION.md` and the Devpost file.
- [ ] Arun pastes the Devpost write-up and submits under Developer Tooling & Host Tools.
- [ ] After the freeze, if allowed: P1 aborted-run gate display; P2 items in section 9.
- [ ] Later: aarch64le build, hardware runs.
