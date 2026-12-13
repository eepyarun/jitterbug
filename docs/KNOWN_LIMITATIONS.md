# Known limitations

Status as of Dec 13, 2026. QEMU timings show that Jitterbug builds for and runs on QNX 8.0. They are not hardware benchmarks.

## Implemented & verified on QNX 8.0 QEMU

- On-target C programs `jitterbug-probe`, `jitterbug-echo` and `jitterbug-stress`, built with `qcc -Vgcc_ntox86_64` from QNX SDP 8.0 and run on the QNX 8.0 x86_64 QEMU quickstart image (`uname -a`: `QNX qnxqemu 8.0.0`).
- Native message passing round trip (`name_open`, `MsgSend`/`MsgReceive`/`MsgReply`), `SCHED_FIFO`/`SCHED_RR` via `pthread_setschedparam`, `mlockall`, and the `/dev/jitterbug` resource manager (`cat /dev/jitterbug`).
- Collector, dashboard and CLI gate reading real measurements from the probe, including before/after runs and exit codes 0, 1, 2 and 3 (`docs/evidence/`).
- Boot, deploy and probe start through `scripts/qnx/vm.sh`, deploying as qnxuser with sudo.
- The E_BUSY "target busy" fix: while another client holds the probe, `GET /api/target` reports connected and busy (checked on the real guest, Dec 13).
- QEMU budgets: wake 15000 µs, RTT 1500 µs, passed per run. Verification runs are in `docs/evidence/gate-15ms/`.

## Simulated

- With `TARGET_HOST` unset (or CLI `--simulate`), the backend runs an in-process fake probe that speaks the same wire protocol. Its numbers are synthetic; runs carry `target.kind: "simulated"`, and the UI shows "SIMULATED TARGET" and "simulated" chips.
- `npm run dev:mock` (`USE_MOCK=true`) serves the dashboard from `docs/MOCK_DATA.json` with no backend; the banner reads "MOCK DATA".
- Seeded demo runs in History (simulated mode only) are synthetic.

## Unverified

- **aarch64le.** `make ARCH=aarch64le` exists in the Makefile but has not been built or run.
- **Bare-metal / real hardware.** No physical QNX board has been measured. Hardware results may differ greatly from QEMU.
- **The QEMU 1 ms clock tick.** The guest reports `clock_res_ns` 1000000, and `ClockPeriod` returns errno 48 (Not supported), so the tick cannot be lowered. Wake-up latency on this guest is shaped by that tick, and the default 200 µs wake budget cannot pass there. The QEMU budgets (wake 15000 µs, RTT 1500 µs) are only for demonstrating the gate on QEMU.
- **Tuned-run reliability on QEMU.** B's tail varies between runs. At 15000/1500, B passed 3 of 4 CLI runs; one failed on the round-trip worst-case rule.
- **CI integration.** The GitHub Actions snippet is an example; it has not been run on a real CI runner with a QNX target.
