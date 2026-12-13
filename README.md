# Jitterbug

**Real-time deadline budgets, enforced in CI, on the actual QNX target.**

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![QNX 8.0](https://img.shields.io/badge/QNX-8.0-3aa675.svg)](#build--run-on-qnx-80)
[![Node.js 20+](https://img.shields.io/badge/Node.js-%E2%89%A520-43853d.svg)](#quick-start)
[![Demo video](https://img.shields.io/badge/Demo%20video-YouTube-c4302b.svg)](https://www.youtube.com/watch?v=HT6x2hSi-a8)

![Jitterbug: "Fail the build. Prove the fix." Title card with the Jitterbug dashboard showing wake-up and MsgSend round-trip histograms and a GATE FAIL card for deadline misses under load](docs/images/thumbnail.jpg)

> **Track:** QNX Global Hackathon · **Developer Tooling & Host Tools** category · aiming at the **Best use of QNX-specific Technologies** bonus.

## Contents

- [Result on QNX 8.0 (QEMU)](#result-on-qnx-80-qemu)
- [The problem](#the-problem)
- [Test it yourself (judges)](#test-it-yourself-judges)
- [What changes with Jitterbug](#what-changes-with-jitterbug)
- [Who it is for](#who-it-is-for)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Architecture](#architecture)
- [Build & run on QNX 8.0](#build--run-on-qnx-80)
- [CLI gate](#cli-gate)
- [Add it to your pipeline](#add-it-to-your-pipeline)
- [Demo data (seeded history)](#demo-data-seeded-history)
- [Limitations](#limitations)
- [Layout](#layout)
- [Licence](#licence)

## Result on QNX 8.0 (QEMU)

> **On QNX 8.0 in QEMU, default scheduling under CPU load let the periodic loop fall seconds behind its deadlines. The tuned configuration (SCHED_FIFO, priority 60, memory locked) held wake-up p99 at 675.8 µs and cut message round-trip p99.9 from 3007.0 µs to 119.3 µs (about 25×). With budgets sized for the QEMU guest, Jitterbug's gate turned that difference into an automatic FAIL → PASS. The demo video shows a newer pair recorded at the 15000/1500 µs QEMU budgets: wake-up p99.9 went from the saturated ceiling to 3375.5 µs, and round-trip p99.9 from 7052.5 µs to 969.7 µs (−86%).**

| CPU stress, 1 ms period, 20 s | A: default `SCHED_RR` prio 10 | B: `SCHED_FIFO` prio 60 + `mlockall` |
|---|---|---|
| Wake-up latency p50 / p99 / p99.9 / max | ≥ 4294967.3 µs (saturated, at least 4.29 s late) | 493.9 / 675.8 / 2336.5 / 5331.6 µs |
| `MsgSend` round trip p50 / p99.9 | 911.7 / 3007.0 µs | 15.5 / 119.3 µs |
| Gate, default budgets (wake 200 µs, RTT 150 µs) | FAIL | FAIL |
| Gate, QEMU budgets (wake 15000 µs, RTT 1500 µs), verification Dec 13 | FAIL (exit 1) | PASS (exit 0) in 3 of 4 CLI runs; see note |

These are **QEMU timings, not hardware benchmarks**. The guest runs with a 1 ms clock tick that QNX 8.0 does not allow changing (`ClockPeriod` returns errno 48), so both configurations fail the default 200 µs wake budget; the QEMU budgets were passed per run and the code defaults are unchanged. The latency rows above come from the earlier recorded runs. Those runs, and the screenshots below, were gated at the earlier QEMU wake budget of 10000 µs (10 ticks), where A failed and B passed. On Dec 13, 2026 the QEMU wake budget was raised to **15000 µs (15 ticks)**, with RTT kept at 1500 µs. In the verification pass at 15000/1500 (`docs/evidence/gate-15ms/`), CLI run A failed (exit 1), and CLI run B passed (exit 0) in 3 of 4 runs. The one B failure was the round-trip worst-case rule (`rtt.max` 11882.7 µs > 7500 µs), not wake-up. The dashboard pair at 15000/1500 went FAIL → PASS (`run_574ddc96` vs `run_b5897e66`). B's tail varies between runs on QEMU (wake p99.9 roughly 0.9–12 ms); every run is kept in `docs/evidence/`.

Jitterbug is a host-side developer tool plus a small set of QNX target programs that measure real-time scheduling jitter and tail latency (periodic wake-up latency and native `MsgSend` round trips) on QNX 8.0, evaluate the result against p99, p99.9 and worst-case budgets, and fail the build when a deadline budget is broken. It ships a live dashboard, an A/B compare view that proves whether a scheduling fix actually worked, and a CI gate CLI with deterministic exit codes.

Formerly called *RT-Jitter Lab*. Source of truth: `docs/SPEC.md` (features, demo script) and `docs/API_CONTRACT.md` (endpoints and schemas). Contract changes are logged in `docs/CHANGES.md`.

## The problem

Real-time systems do not fail on the average; they fail in the worst case. A control loop, sensor pipeline or audio/display path can look perfectly healthy in average-latency measurements and still miss a deadline once in a while under load, and that rare miss is what shows up in the field as a dropped frame, a late actuator command or a watchdog event. Tail-latency regressions are invisible to ordinary functional tests and to mean-latency benchmarks. Today, finding them is usually manual and late: ad hoc traces, oscilloscope or logic-analyser sessions, and hardware-in-the-loop lab time, often after the change that caused the regression has already landed.

## Test it yourself (judges)

**A and B.** A is QNX's default scheduling, "Default (SCHED_RR, prio 10)": the periodic task shares the CPU in turns with everything else at the same priority, so under load it can wake up late. B is the real-time fix, "Tuned (SCHED_FIFO, prio 60)": the task runs at a high fixed priority without time-slicing, and its memory is locked so page faults can't delay it.

### Path 1: no QNX needed (about 2 min, simulated target)

Needs Node.js 20 or newer. The backend runs an in-process simulated QNX probe; the banner says **"SIMULATED TARGET / In-process fake probe speaking wire protocol v1. Numbers are synthetic, not measured on QNX."** These numbers are not QNX measurements.

```bash
npm install
npm run dev        # dashboard http://localhost:3000, backend http://localhost:4000
```

In the dashboard, leave the budgets at their defaults (Wake-up 200, MsgSend RTT 150):

1. **Run setup:** Workload **CPU stress**, Scheduling preset **Default (SCHED_RR, prio 10)** → **Start run**. After 15 s: **GATE FAIL**, "6 of 6 failed".
2. Change the preset to **Tuned (SCHED_FIFO, prio 60)** → **Start run**. After 15 s: **GATE PASS**, "6/6 rules".
3. Click **Compare with previous run**: A (default) FAIL → B (tuned) PASS.

CLI gate, same simulated target:

```bash
npm run gate -- --simulate --preset default-rr10 --workload cpu_stress --wake-budget-us 200 --rtt-budget-us 150   # GATE: FAIL, exit 1
npm run gate -- --simulate --preset tuned-fifo60  --workload cpu_stress --wake-budget-us 200 --rtt-budget-us 150   # GATE: PASS, exit 0
echo $?
```

Checked on Dec 13, 2026 (simulated, synthetic): CLI A failed 3 of 3 runs (exit 1, 6 of 6 rules failed); CLI B passed 3 of 3 (exit 0, all 6 rules satisfied, 0 misses). Two dashboard-style API pairs at the default 15 s also gave A FAIL (6 of 6) and B PASS. Example CLI run: A wake p99.9 4039.3 µs and RTT p99.9 3201.0 µs; B wake p99.9 54.8 µs and RTT p99.9 42.2 µs.

### Path 2: real QNX 8.0 in QEMU

Build and start the guest as in [Build & run on QNX 8.0](#build--run-on-qnx-80). The banner must read **"QNX 8.0.0 LIVE TARGET"**.

> **On the QEMU guest, set Wake-up 15000 and MsgSend RTT 1500 in Run setup**, or pass `--wake-budget-us 15000 --rtt-budget-us 1500` to the CLI.

Why: the QEMU guest's clock ticks every 1 ms, and QNX 8.0 does not let `ClockPeriod` change it (errno 48). The 200/150 defaults are meant for real hardware; on this guest they fail every run, A and B alike. A tuned run that fails at 200/150 can pass at 15000/1500. In the Dec 13 verification at 15000/1500, A failed (exit 1) and B passed in 3 of 4 CLI runs; the dashboard pair went FAIL → PASS. B can occasionally fail on a QEMU spike (the one failure was a single slow round trip), so **if B fails, check the budgets first, then run B again.**

### How to read the verdict

- **GATE PASS** / **GATE FAIL** is the verdict badge. Next to it: "6/6 rules" on a pass, or "n of m failed" on a fail (for example "6 of 6 failed").
- In the histograms, the caption says "bars at or past the budget are red": those bars hold samples that were at or over the budget.
- Under the budgets in Run setup: "Gate: ≤ 0.1% misses, p99.9 ≤ budget, max ≤ 5× budget." A run passes only if all three hold for both wake-up and round trip (6 rules).
- **4294967.3 µs** is a capped value, not a measurement: it means "at least 4.29 s late".

## What changes with Jitterbug

- **A deadline budget becomes a CI check.** `jitterbug-gate` runs a measurement on the QNX target under a defined workload, checks p99.9, miss ratio and worst case against your budgets, writes `jitterbug-report.json`, and exits non-zero when a budget is broken.
- **Measured on the target, not the host.** The measurement loop runs on QNX itself, using QNX scheduling and native message passing, so it sees the scheduling behaviour of the real system.
- **A/B proof of the fix.** Run the failing configuration and the proposed fix, then compare them side by side: overlaid histograms, percentile deltas and a config diff, so a reviewer can see that the fix worked.
- **Explains, then re-tests.** An optional explainer reads a failed run's statistics and configuration and proposes a concrete scheduling change that can be re-run with one click.

## Who it is for

Embedded and platform engineers, and CI/release engineers, at teams that ship on QNX (automotive ADAS and digital cockpit, robotics, medical devices, industrial control), and the release and safety leads who need evidence that timing requirements held for a given build.

## Screenshots

![Jitterbug board: the target gate CLI exits 1 for default scheduling and 0 for the tuned run at the 15000/1500 µs QEMU budgets; the AI run explainer names the scheduling change (SCHED_FIFO, priority 60, mlockall); the worst-case wake-up latency stays within budget and all 6 rules pass](docs/images/board-2.jpg)

Real QNX 8.0 runs (QEMU guest, banner "QNX 8.0.0 LIVE TARGET"):

| Live run on QNX 8.0 | Tuned run B, QEMU budgets: GATE PASS |
|---|---|
| ![Live run on QNX 8.0 in QEMU](docs/images/qnx-live-run.png) | ![Run B with GATE PASS](docs/images/qnx-run-B-pass.png) |

| A/B compare on QNX: default scheduling FAIL → tuned PASS (QEMU budgets) |
|---|
| ![Compare view of the QNX before/after pair](docs/images/qnx-compare-fail-to-pass.png) |

Simulated target (an in-process fake probe that speaks the same wire protocol). These numbers are synthetic and labelled `SIMULATED` in the UI:

| Simulated live run | Simulated compare view |
|---|---|
| ![Simulated live run](docs/images/dashboard-live.png) | ![Simulated compare view](docs/images/compare-view.png) |

## Quick start

Requires Node.js 20 or newer.

```bash
npm install
npm run dev        # backend on http://localhost:4000 + dashboard on http://localhost:3000
npm run dev:mock   # dashboard only, USE_MOCK=true, offline demo from docs/MOCK_DATA.json
```

Copy `.env.example` to `.env` to change settings. With `TARGET_HOST` unset, the backend runs an in-process **simulated** QNX probe that speaks the same wire protocol; its numbers are synthetic and the UI labels them as simulated. No QNX licence is needed for this mode.

| Command | Does |
|---|---|
| `npm run dev` | backend + frontend (simulated target unless `TARGET_HOST` is set) |
| `npm run dev:mock` | frontend only with `USE_MOCK=true` |
| `npm run build` / `npm test` | build / test both workspaces |
| `node backend/smoke_test.mjs` | backend end-to-end smoke test (REST, SSE, CLI exit codes, C host-shim probe) |
| `npm run gate -- <flags>` | CLI gate `jitterbug-gate` (exit 0 pass, 1 gate fail, 2 usage, 3 target unreachable, 4 aborted/lost, 5 internal) |
| `npm run target:build` / `target:up` / `target:status` / `target:down` / `target:evidence` | real QNX target via WSL2 + QEMU (needs the QNX SDP 8.0) |

## Architecture

```mermaid
flowchart LR
  subgraph Host["Host (Linux, or Windows 11 + WSL2 Ubuntu 22.04)"]
    UI["Next.js dashboard :3000"]
    API["Fastify collector :4000<br/>REST + SSE, stats, gate, run store"]
    CLI["jitterbug-gate CLI<br/>exit 0/1/2/3/4/5"]
    CI["CI pipeline"]
    SIM["Simulated probe<br/>(same wire protocol)"]
    STORE[("DATA_DIR/runs/*.json")]
  end
  subgraph QNX["QNX 8.0 target (x86_64 QEMU quickstart image)"]
    PROBE["jitterbug-probe<br/>wake task + MsgSend client<br/>TCP :7700, /dev/jitterbug resmgr"]
    ECHO["jitterbug-echo<br/>name_attach jitterbug_echo"]
    STRESS["jitterbug-stress<br/>CPU / I/O load"]
  end
  UI -- "REST + SSE" --> API
  CI --> CLI
  CLI --> API
  API -- "NDJSON over TCP (host connects)" --> PROBE
  API -. "TARGET_HOST unset" .-> SIM
  PROBE -- "MsgSend / MsgReply" --> ECHO
  PROBE -- "spawn / stop" --> STRESS
  API --- STORE
```

A run: the dashboard or CLI asks the collector to start a run; the collector connects to the probe on TCP 7700 and sends `START`; the probe applies the requested scheduling, starts `jitterbug-echo` and (for stress workloads) `jitterbug-stress`, and streams sample batches as NDJSON; the collector computes histograms, percentiles, windows and spikes, pushes live updates to the dashboard over SSE, evaluates the gate at the end and stores the run.

## Build & run on QNX 8.0

| | |
|---|---|
| QNX version | QNX Software Development Platform (SDP) **8.0** |
| Target | QNX Quick Start Target Image **x86_64** under **QEMU** (package `com.qnx.qnx800.quickstart.qemu`), QNX 8.0 |
| Toolchain | `qcc -Vgcc_ntox86_64` from SDP 8.0; `aarch64le` is selectable with `make ARCH=aarch64le` (untested) |
| Build host | Windows 11 + WSL2 Ubuntu 22.04 (the QEMU quickstart image is run from Ubuntu hosts); native Ubuntu should work the same way but was not tried |

The on-target code is `backend/target/src` (`jitterbug-probe`, `jitterbug-echo`, `jitterbug-stress`, `/dev/jitterbug` resource manager). It uses QNX native message passing (`name_attach`/`name_open`, `MsgSend`/`MsgReceive`/`MsgReply`), `SCHED_FIFO`/`SCHED_RR` via `pthread_setschedparam`, `ThreadCtl` runmasks and the resmgr framework. **Status: built with `qcc -Vgcc_ntox86_64` (SDP 8.0) and run on QNX Neutrino 8.0.0 in QEMU.** Evidence is in `docs/evidence/`.

All commands below run **inside WSL2 Ubuntu** (`wsl -d Ubuntu-22.04`), from the repo root. `QNX_SDP_DIR` is the SDP install directory (default `~/qnx800`; the scripts also look in the root user's default install location).

```bash
# 1. Build (one command after sourcing the SDP environment)
source "$QNX_SDP_DIR/qnxsdp-env.sh"        # e.g. source ~/qnx800/qnxsdp-env.sh
make -C target                            # = make -C backend/target -> backend/target/build/x86_64/jitterbug-{probe,echo,stress}
#   or: bash scripts/qnx/build.sh          # sources the SDP itself and prints `file` output
file backend/target/build/x86_64/jitterbug-*   # expect ELF 64-bit x86-64, interpreter /usr/lib/ldqnx-64.so.2

# 2. Boot the QEMU guest (keep this terminal open; it is the QNX serial console)
cd "$QNX_SDP_DIR/images/qemu/qemu" && mkqnximage --run
#   from another terminal, in the same folder: mkqnximage --getip     (guest IP)

# 3. Deploy and start the probe (listens on TCP 0.0.0.0:7700 inside the guest)
bash scripts/qnx/deploy.sh                # scp as qnxuser, install into /data/jitterbug with sudo
bash scripts/qnx/run.sh                   # starts jitterbug-probe, prints pidin and the hello line
bash scripts/qnx/run.sh status            # processes, /dev/jitterbug, hello

# 4. Point the collector at the guest (the collector connects TO the probe)
TARGET_HOST=<guest-ip> npm run dev        # run inside WSL if the guest IP is only reachable from WSL

# 5. Evidence
bash scripts/qnx/evidence.sh              # -> docs/evidence/
```

Shortcut for this setup (handles the dnsmasq DHCP helper, headless boot, the qnxuser+sudo deploy and the probe start): `bash scripts/qnx/vm.sh up`, then `bash scripts/qnx/vm.sh host` for the collector and dashboard, `bash scripts/qnx/vm.sh status`, and `bash scripts/qnx/vm.sh down` to stop. See `docs/evidence/README.md`.

**Networking.** The QSTI QEMU guest is attached to a Linux bridge on the Ubuntu/WSL host (`virbr0` in QNX's documented QEMU command line, `br0` in the mkqnximage bridge setup) and gets its address there. WSL can normally reach that address; Windows reaches WSL's own `localhost` but not necessarily the bridge subnet. If `npm run dev` runs on Windows and cannot reach the guest, open an ssh tunnel inside WSL and point the collector at localhost:

```bash
bash scripts/qnx/run.sh tunnel            # WSL: 127.0.0.1:7700 -> <guest-ip>:7700
```

Login to the guest: on the QNX quickstart QEMU image used here, root ssh is refused, while the image's default `qnxuser` account works and has passwordless sudo; `scripts/qnx/vm.sh` handles boot, deploy and start that way. If ssh asks for a password, run the scripts from a terminal, or install `sshpass` and set `QNX_SSH_PASSWORD`. Settings: `QNX_TARGET_IP` (skip `--getip`), `QNX_IMAGE_DIR`, `TARGET_SSH_USER`, `QNX_REMOTE_DIR`, `ARCH`.

The older `npm run target:*` scripts (`backend/target/scripts/`) build their own mkqnximage VM at a fixed IP `172.31.1.11` on `br0`; see `backend/target/BUILD_QNX.md`.

### Evidence from QNX 8.0

Build output, `uname -a` (`QNX qnxqemu 8.0.0 ... x86pc x86_64`) and `pidin` from the guest, the probe log, `/dev/jitterbug`, real gate runs with exit codes and screenshots are in [`docs/evidence/README.md`](docs/evidence/README.md). Summary: see [Result on QNX 8.0 (QEMU)](#result-on-qnx-80-qemu).

Shortest path on this setup: `bash scripts/qnx/vm.sh up` (boot, build, deploy as `qnxuser` + sudo, start the probe), `bash scripts/qnx/vm.sh host` (collector + dashboard against the guest), `bash scripts/qnx/vm.sh status`, `bash scripts/qnx/vm.sh down`.

QEMU timings show that Jitterbug builds for and runs on QNX 8.0. They are **not hardware benchmarks**: in the QEMU guest the default 1 ms system clock tick dominates wake-up latency, so absolute numbers from QEMU say little about a real board.

## CLI gate

```bash
npm run gate -- --preset default-rr10 --workload cpu_stress --wake-budget-us 200 --rtt-budget-us 150   # expect GATE: FAIL, exit 1
npm run gate -- --preset tuned-fifo60 --workload cpu_stress --wake-budget-us 200 --rtt-budget-us 150    # expect GATE: PASS, exit 0
npm run gate -- --priority 300                                                                          # exit 2 (bad argument)
echo $?
```

Against a real target add `--target <guest-ip>:7700`. Useful flags: `--policy`, `--priority`, `--runmask`, `--mlockall`, `--period-us`, `--duration-s`, `--max-miss-ratio`, `--hard-limit-multiplier`, `--baseline <run_id|report.json> --max-regression-pct <n>`, `--out <file>`, `--json`, `--server <url>`, `--simulate`. `npm run gate -- --help` lists them all.

| Exit code | Meaning |
|---|---|
| 0 | Gate PASS: all rules satisfied |
| 1 | Gate FAIL: at least one latency budget rule failed |
| 2 | Usage or validation error |
| 3 | Target unreachable / handshake failed |
| 4 | Run did not complete (probe error, connection lost, timeout, abort) |
| 5 | Internal error |

Infrastructure problems (3, 4, 5) never look like a timing verdict (1), so CI can tell "the target was down" apart from "a deadline slipped".

## Add it to your pipeline

The gate is one command with a documented exit-code contract, so any CI system that can run Node.js and reach a QNX target can use it. QEMU suits development checks; a hardware target can be used the same way by pointing `--target` at it (hardware has not been tested in this project).

GitHub Actions example (QEMU target reachable from the runner):

```yaml
name: jitterbug-gate
on: [push, pull_request]
jobs:
  latency-budget:
    runs-on: ubuntu-22.04
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci
      - name: Build on-target binaries with qcc
        run: source "$QNX_SDP_DIR/qnxsdp-env.sh" && make -C target
      - name: Gate on tail latency
        run: |
          npm run gate -- --target "$QNX_TARGET_IP:7700" \
            --preset tuned-fifo60 --workload cpu_stress \
            --wake-budget-us 200 --rtt-budget-us 150 \
            --out jitterbug-report.json
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: jitterbug-report
          path: jitterbug-report.json
```

A copy of this snippet is in [`docs/examples/github-actions-jitterbug-gate.yml`](docs/examples/github-actions-jitterbug-gate.yml). The job needs the QNX SDP and a reachable target on the runner; without them, `--simulate` exercises the same flow against the simulated probe. To catch regressions against a known-good build, pass `--baseline previous-report.json --max-regression-pct 20`.

## Demo data (seeded history)

On boot, when the run store (`DATA_DIR`, default `backend/data/runs`) is empty and the target is simulated, the backend seeds **4 demo runs** from `docs/MOCK_DATA.json` (`SEED_DEMO_RUNS=true` by default):

| Run | Label | Gate |
|---|---|---|
| `run_c5d20e87` | Default RR@10 · idle baseline | PASS |
| `run_a1f3c9d2` | Default RR@10 · CPU stress | FAIL (the demo's "before" run) |
| `run_7be04d11` | Tuned FIFO@60 · CPU stress | PASS (the demo's "after" run, baseline = `run_a1f3c9d2`) |
| `run_e93b6a50` | Default RR@10 · I/O stress | FAIL |

So a fresh `npm run dev` opens with a populated History page and the default-rr10 FAIL / tuned-fifo60 PASS pair ready to compare, with no manual setup. Seeded runs have no raw samples file, so re-evaluating their gate at a new budget (`POST /api/runs/:id/gate`) counts misses from whole histogram buckets. To reset to the seeded state, stop the app and delete `backend/data/`, or set `SEED_DEMO_RUNS=false` to start empty.

The seed data is synthetic (generated for the mock), not measured on QNX.

## Limitations

- **QEMU is not hardware.** QEMU results prove the tool builds and runs on QNX 8.0; they are not performance claims for real boards. The guest's default 1 ms clock tick dominates wake-up latency.
- **x86_64 only, so far.** `ARCH=aarch64le` exists in the Makefile but is untested; no hardware target has been measured yet.
- **Synthetic demo data.** The simulated target, seeded runs and `USE_MOCK=true` mode produce synthetic numbers and are labelled as such in the UI.
- **One run, one target at a time.** Concurrent runs and multiple targets are out of scope.
- **Two metrics.** Wake-up latency and `MsgSend` round-trip latency; no kernel-event tracing or interrupt-latency measurement yet.
- **I/O stress is best effort** and depends on the target's writable filesystem.

## Layout

- `backend/` collector (Fastify REST + SSE), simulated probe, CLI gate, run store.
- `backend/target/` on-target QNX C code (`jitterbug-probe`, `jitterbug-echo`, `jitterbug-stress`, `/dev/jitterbug` resource manager) and QEMU scripts.
- `frontend/` Next.js 14 dashboard.
- `docs/` spec, API contract, mock data, change log, submission drafts and video script; `docs/evidence/` real QNX run evidence; `docs/images/` screenshots and overview images; `docs/devpost-assets/` Devpost gallery images; `docs/internal/` internal build notes and earlier recording scripts.
- `scripts/qnx/` build, deploy, run and evidence scripts for the QNX 8.0 QEMU target.
- `target/Makefile` wrapper so `make -C target` builds the on-target binaries; `tools/qnx-syntax-check/` host-gcc syntax check of the QNX code paths.

## Licence

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
