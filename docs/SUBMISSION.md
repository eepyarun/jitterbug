# Jitterbug: Devpost submission draft

> Draft for the Devpost project page. All figures below are taken from `docs/evidence/` and are QEMU timings, not hardware benchmarks.

**Tagline:** Real-time deadline budgets, enforced in CI, on the actual QNX target.

**Track:** QNX Global Hackathon, **Developer Tooling & Host Tools** category, plus the **Best use of QNX-specific Technologies** bonus.

## 30-second elevator pitch

Real-time systems fail in the worst case, not on the average. A system can pass every functional test and look fine on mean latency, and still miss a deadline now and then under load. Those tail-latency regressions are hard to see with normal tests, and today they are usually hunted down manually and late. Jitterbug turns a deadline budget into a CI check that runs on the QNX 8.0 target itself: a small QNX probe measures wake-up latency and native message-passing round trips under load, the host collector computes the tail (p99, p99.9, max), and `jitterbug-gate` fails the build and writes a report when a budget is broken. A live dashboard and an A/B compare view then show whether a scheduling fix actually worked.

## Headline result

**On QNX 8.0 in QEMU, default scheduling under CPU load let the periodic loop fall seconds behind its deadlines. The tuned configuration (SCHED_FIFO, priority 60, memory locked) held wake-up p99 at 675.8 µs and cut message round-trip p99.9 from 3007.0 µs to 119.3 µs (about 25×). With budgets sized for the QEMU guest, Jitterbug's gate turned that difference into an automatic FAIL → PASS. The demo video shows a newer pair recorded at the 15000/1500 µs QEMU budgets: wake-up p99.9 went from the saturated ceiling to 3375.5 µs, and round-trip p99.9 from 7052.5 µs to 969.7 µs (−86%).**

## Inspiration

Teams that ship on QNX build systems where timing matters: automotive ADAS and digital cockpit, robotics, medical devices, industrial control. The "it passed on average but missed a deadline in the field" failure is the one that is hardest to catch, because the miss is rare, depends on load and scheduling, and does not show up in pass/fail functional tests. We wanted the deadline budget to be treated like any other quality gate: checked automatically, on the real target, on every change.

## What it does

- **Measures on the target.** `jitterbug-probe` runs on QNX 8.0 and measures two things every period: how late a periodic high-priority task wakes up after its deadline, and how long a cross-process `MsgSend`/`MsgReceive`/`MsgReply` round trip takes. `jitterbug-stress` adds CPU or I/O load.
- **Shows the tail live.** A Next.js dashboard streams histograms, a timeline, miss counters and the worst-case spike while the run is in progress.
- **Gates on budgets.** Each run is checked against wake and round-trip budgets: miss ratio, p99.9 and worst case (plus an optional baseline regression check). The result is a clear GATE PASS or GATE FAIL with every rule listed.
- **Proves the fix.** The compare view overlays two runs (A as a warm outline, B as solid paper), shows percentile deltas and the configuration diff, so a reviewer can see whether a change such as raising priority or switching to `SCHED_FIFO` fixed the tail.
- **Explains failures.** An optional explainer (rule-based offline by default, or an OpenAI-compatible model) reads a failed run and proposes a scheduling change that can be re-run with one click.
- **Fits into CI.** `jitterbug-gate` runs the same measurement from the command line, writes `jitterbug-report.json`, and exits 0 on pass, 1 on gate fail, 2 on bad arguments, 3 if the target is unreachable, 4 if the run did not complete, 5 on internal error.

## Who it is for

Embedded and platform engineers and CI/release engineers at teams shipping on QNX, and the release and safety leads who need evidence that timing requirements held for a given build.

## How we built it

- **Target side (C, QNX SDP 8.0):** `jitterbug-probe`, `jitterbug-echo` and `jitterbug-stress`, built with `qcc -Vgcc_ntox86_64` and run on the QNX 8.0 x86_64 QEMU quickstart image. The probe's measurement thread does no I/O or allocation; a separate reporter thread streams NDJSON batches over TCP 7700 to the host.
- **Host side (TypeScript):** a Fastify collector on port 4000 with a REST API and Server-Sent Events, a JSON-file run store, percentile/histogram/gate logic, and the `jitterbug-gate` CLI. When no target is configured it uses an in-process simulated probe that speaks the same wire protocol, so the tool can be tried without QNX.
- **Dashboard:** Next.js 14 with a "bench record" visual style, with a `USE_MOCK=true` offline mode backed by `docs/MOCK_DATA.json`.
- **Host environment:** Windows 11 with WSL2 Ubuntu 22.04 running QEMU.
- **Tests:** backend unit/contract tests, frontend tests and an end-to-end smoke test, all passing.

## QNX-specific features used

| Feature | Where |
|---|---|
| Native message passing: `name_attach`/`name_open`, `MsgSend`/`MsgReceive`/`MsgReply` | `jitterbug-echo` registers `jitterbug_echo`; the probe measures the cross-process round trip |
| Resource manager framework: `resmgr_attach`, `iofunc_*`, `dispatch_*` | `/dev/jitterbug` returns a JSON snapshot of live counters (`cat /dev/jitterbug`) |
| Real-time scheduling: `pthread_setschedparam` with `SCHED_FIFO`/`SCHED_RR` | probe measurement thread and stress threads |
| `ThreadCtl` runmask | optional pinning preset (`tuned-fifo60-pinned`) |
| `mlockall`, `clock_nanosleep` (absolute time), `clock_getres`, syspage `qtime` | measurement loop and target metadata in the probe's hello line |

## Results on QNX 8.0 (QEMU)

- **Build:** `qcc -Vgcc_ntox86_64` from QNX SDP 8.0 (GCC 12.2.0) built `jitterbug-probe`, `jitterbug-echo` and `jitterbug-stress` as ELF 64-bit x86-64 binaries with the QNX interpreter `/usr/lib/ldqnx-64.so.2` (`docs/evidence/build-info.txt`).
- **Target:** `uname -a` on the guest: `QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64`. The probe hello reports `os: QNX Neutrino`, `os_release: 8.0.0`, `clock_res_ns: 1000000`.
- **Before/after, CPU stress, 1 ms period, 20 s:**

| | A: default SCHED_RR prio 10 | B: SCHED_FIFO prio 60 + mlockall |
|---|---|---|
| Wake-up latency p50 / p99 / p99.9 / max | at least 4.29 s late (reported value saturated at 4294967.3 µs) | 493.9 / 675.8 / 2336.5 / 5331.6 µs |
| MsgSend round trip p50 / p99.9 | 911.7 / 3007.0 µs | 15.5 / 119.3 µs |
| Gate, default budgets (wake 200 µs, RTT 150 µs) | FAIL | FAIL |
| Gate, QEMU budgets when recorded (wake 10000 µs, RTT 1500 µs) | FAIL, exit 1 | PASS, exit 0 |
| Gate, current QEMU budgets (wake 15000 µs, RTT 1500 µs), verification Dec 13 | FAIL, exit 1 | PASS, exit 0 in 3 of 4 CLI runs |

How to read these numbers honestly:

- They are QEMU timings that show Jitterbug builds for and runs on QNX 8.0 end to end. They are not hardware benchmarks.
- In A, the measurement thread runs at the same priority as the stress threads and falls further behind over the run. Wake lateness is carried in a 32-bit nanosecond field, so values above 2^32−1 ns are reported as 4294967.3 µs; the real lateness is at least that.
- The guest's clock tick is 1 ms and QNX 8.0 does not allow changing it (`ClockPeriod` returns errno 48), so the default 200 µs wake budget cannot pass on this guest. The QEMU budgets were passed per run for the comparison; the defaults in the code are unchanged. The recorded runs above were gated at wake 10000 µs. On Dec 13, 2026 the QEMU wake budget was raised to 15000 µs (RTT stays 1500 µs). At 15000/1500, A still fails. B passed 3 of 4 CLI runs; the one failure was the round-trip worst-case rule (`rtt.max` 11882.7 µs against the 7500 µs hard limit). The dashboard pair at 15000/1500 (`run_574ddc96` vs `run_b5897e66`) went FAIL → PASS. Details: `docs/evidence/gate-15ms/README.md`.
- B's tail varies from run to run on QEMU (wake p99.9 roughly 0.9–12 ms). All runs are kept in `docs/evidence/`.

## Challenges

- Getting the QNX SDP 8.0 and the QEMU quickstart image installed and licensed in WSL2, and getting the guest network reachable from the host collector (the guest's DHCP needed a DHCP helper on its bridge, and the image refuses root ssh, so deployment goes through the image's default qnxuser account plus sudo).
- Porting the C code so it compiled cleanly with `qcc` for QNX 8.0.
- Making the measurement honest: no I/O or allocation in the hot path, a reporter thread that keeps streaming under load, and clear labelling so simulated or mock data is never presented as measured on QNX.
- Interpreting QEMU results: the guest's 1 ms clock tick shapes the wake-up latency distribution, so budgets had to be sized for QEMU and the numbers are treated as proof of function, not performance.

## Accomplishments

- Built the on-target programs with `qcc` from SDP 8.0 and ran them on QNX 8.0 in QEMU, with the collector, dashboard and CLI gate reading real measurements from the probe, including a real FAIL → PASS before/after.
- One flow from live measurement to verdict to explanation to fix to A/B comparison.
- A CI gate with an exit-code contract that separates timing failures from infrastructure problems.
- Mock and simulated modes so anyone can try the dashboard without a QNX licence.

## What we learned

- Tail latency depends heavily on scheduling policy, priority and load, which is exactly why it needs to be measured under a defined workload.
- A virtual target is useful for development and for proving a tool runs on QNX, but its timing behaviour is its own; release gating belongs on the hardware that ships.
- Separating "the gate failed" from "the target was unreachable" in exit codes matters for CI trust.

## What's next

- **Hardware targets and aarch64.** Run on real x86_64 and aarch64 boards, finish and test the `ARCH=aarch64le` build, and publish per-board baselines.
- **CI integrations.** Maintained GitHub Actions and GitLab CI templates, report artefacts and trend charts per commit, and baseline comparison against the last known-good build.
- **Trace correlation.** Line up missed deadlines with QNX kernel event traces (`tracelogger` / kernel events) so a regression points at the thread or interrupt that caused it.
- **Fleet and release baselines.** Store budgets and baselines per product and release, so safety and release leads get a timing report for every candidate build.
- **More metrics.** Interrupt latency and context-switch latency, and longer soak runs for rare tail events.
- **Clock-tick awareness.** Record and surface the target's clock resolution so budgets are set relative to what the target can actually resolve.

## How judges can test it

**A and B.** A is QNX's default scheduling (SCHED_RR, priority 10): the periodic task takes turns with other threads at the same priority, so under load it can wake up late. B is the real-time fix (SCHED_FIFO, priority 60, memory locked): the task runs at a high fixed priority without time-slicing.

- **No QNX needed (about 2 min, simulated):** `npm install`, then `npm run dev`, and open http://localhost:3000. The banner says "SIMULATED TARGET"; the numbers are synthetic. Keep the default budgets (200/150). Workload **CPU stress**, preset **Default (SCHED_RR, prio 10)**, **Start run**: GATE FAIL. Preset **Tuned (SCHED_FIFO, prio 60)**, **Start run**: GATE PASS. Then **Compare with previous run**. CLI: `npm run gate -- --simulate --preset default-rr10 --workload cpu_stress --wake-budget-us 200 --rtt-budget-us 150` (FAIL, exit 1) and the same with `--preset tuned-fifo60` (PASS, exit 0). Checked on Dec 13, 2026: simulated A failed 3 of 3 CLI runs and B passed 3 of 3.
- **Real QNX 8.0 in QEMU:** see the README section "Build & run on QNX 8.0". **Set Wake-up 15000 and MsgSend RTT 1500 in Run setup, or pass `--wake-budget-us 15000 --rtt-budget-us 1500`.** The guest's clock ticks every 1 ms (`ClockPeriod` is unsupported, errno 48), so the 200/150 hardware defaults fail every run, A and B alike. B can occasionally fail on a QEMU spike (3 of 4 CLI runs passed at 15000/1500); re-run it.
- **Reading the verdict:** "GATE PASS" or "GATE FAIL", with "n of m failed" on a fail; red histogram bars are "bars at or past the budget"; the rule under the budgets reads "Gate: ≤ 0.1% misses, p99.9 ≤ budget, max ≤ 5× budget." 4294967.3 µs is a capped floor meaning "at least 4.29 s late".

## Why teams would adopt this tomorrow

- **It fits the pipeline they already have.** One command, a JSON report and exit codes; no new dashboard to operate for CI.
- **It measures where it matters.** On the QNX target, with QNX scheduling and native message passing.
- **It closes the loop.** Fail, explain, change the scheduling, re-run, compare: the fix comes with evidence.
- **It is honest about its data.** Simulated and mock data are labelled, and QEMU results are presented as proof of function.
- **It is open source** under Apache-2.0 and runs in a demo mode without a QNX licence.

## Built with

QNX SDP 8.0 · `qcc` · QNX 8.0 QEMU quickstart image · QNX native message passing · QNX resource managers · C · Node.js · TypeScript · Fastify · Server-Sent Events · Next.js 14 · React · Tailwind CSS · Zod · Vitest · QEMU · WSL2 Ubuntu 22.04

## Links

- Repository: https://github.com/eepyarun/jitterbug
- Video: https://www.youtube.com/watch?v=HT6x2hSi-a8
- Build & run on QNX 8.0: see the README section of the same name
- Evidence: `docs/evidence/README.md`
