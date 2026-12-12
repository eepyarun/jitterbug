# Jitterbug: on-target code (QNX 8.0)

Three C programs that run **on the QNX 8.0 target** (QSTI x86_64 in QEMU), built with `qcc -Vgcc_ntox86_64` from SDP 8.0.

| Binary | Source | What it does | QNX APIs |
|---|---|---|---|
| `jitterbug-probe` | `src/probe.c`, `src/measure.c`, `src/wire.c`, `src/resmgr.c` | TCP server on :7700 speaking wire protocol v1 (docs/API_CONTRACT.md section 6). On `START` it spawns the echo server and the stress processes, runs the measurement thread, streams `batch`/`heartbeat`/`done` NDJSON every 250 ms. Serves `/dev/jitterbug`. | `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME)`, `pthread_setschedparam` (SCHED_FIFO/RR/OTHER, prio 1..63), `ThreadCtl(_NTO_TCTL_RUNMASK)`, `mlockall`, `name_open` + `MsgSend`, `SYSPAGE_ENTRY(qtime)->cycles_per_sec`, `_syspage_ptr->num_cpu`, `clock_getres`, `posix_spawn`, `dispatch_create`/`resmgr_attach`/`iofunc_*` |
| `jitterbug-echo` | `src/echo.c` | Native message-passing server: `name_attach("jitterbug_echo")`, `MsgReceive` → `MsgReply` echo. Separate process, so each sample is a genuine cross-process round trip. Handles `_PULSE_CODE_DISCONNECT`. | `name_attach`, `MsgReceive`, `MsgReply`, `MsgError`, `ConnectDetach` |
| `jitterbug-stress` | `src/stress.c` | Background load at a chosen policy/priority: `cpu` busy loops, or `io` 64 KB write + fsync + read (best effort). The probe starts one single-thread process per stress thread. | `pthread_setschedparam` |

Measurement loop (measure.c): absolute-deadline periodic wake-ups; wake latency = actual wake time − deadline; then (if `rtt` is measured) one `MsgSend` of `payload_bytes` to the echo server, timed with `CLOCK_MONOTONIC`. No I/O, malloc or printf in the hot loop. Samples go into lock-free SPSC rings (`ring.h`); a reporter thread at SCHED_FIFO 11 drains them every 250 ms.

## Build and run

See [BUILD_QNX.md](BUILD_QNX.md). In short (WSL2 Ubuntu 22.04 or Ubuntu, QNX SDP 8.0 installed at `$QNX_SDP_DIR`, default `~/qnx800`):

```bash
cd backend
bash target/scripts/setup_wsl.sh   # once: packages, kvm group, ssh key, br0 bridge
npm run target:build               # qcc -> target/build/x86_64/jitterbug-{probe,echo,stress}
npm run target:up                  # mkqnximage image + boot QEMU, deploy, start probe on 172.31.1.11:7700
TARGET_HOST=172.31.1.11 npm run dev
npm run target:status | target:evidence | target:down
```

Scripts (`target/scripts/`): `_env.sh` (shared settings, reads the repo `.env`), `setup_wsl.sh`, `build.sh`, `qemu_up.sh`, `deploy.sh`, `start_probe.sh`, `status.sh`, `qemu_down.sh`, `capture_evidence.sh`. On Windows, `npm run target:*` goes through `backend/scripts/wsl-run.mjs`, which runs the script inside `wsl -d $WSL_DISTRO`.

Manual probe options: `jitterbug-probe [--port 7700] [--bindir DIR] [--io-dir DIR] [--no-resmgr] [-v]`. It must run as **root**, which covers SCHED_FIFO at high priorities, mlockall, the public channel and `/dev/jitterbug`.

## Host-shim build (Linux, NOT QNX)

`HOST_SHIM=1 bash target/scripts/build.sh` (or `make host`) compiles the same sources with `cc` against `shim/qnx_shim.h`. That shim stubs the message passing (MsgSend is an in-process memcpy) and ThreadCtl, and leaves out the resource manager. It only checks that the code compiles and that the wire protocol, command parser, rings, reporter and child process handling work against the real collector. The binary says `os: "<sysname> (simulated: host shim build, not QNX)"`, so the collector labels it `simulated`. Set `RTJ_SHIM_ALLOW_NONRT=1` to keep going without RT privileges; this is host-only and compiled out on QNX. **Numbers from this build are not QNX measurements.**

## Verification status

**Verified on QNX 8.0 (Dec 13, 2026, Dubai time).** All three programs were built with `qcc -Vgcc_ntox86_64` (GCC 12.2.0) from QNX SDP 8.0 and run on QNX Neutrino 8.0.0 x86_64 in the QEMU quickstart image, on a Windows 11 + WSL2 Ubuntu 22.04 host. The build needed only the QNX 8.0 portability fixes already in the sources. Evidence: `docs/evidence/` (`build-info.txt`, `uname-a.txt`, `pidin.txt`, `probe-log.txt`, `jitterbug-dev.txt`, before/after runs, screenshots).

- The qcc build succeeded for `jitterbug-probe`, `jitterbug-echo` and `jitterbug-stress` (ELF 64-bit x86-64, interpreter `/usr/lib/ldqnx-64.so.2`).
- The probe's hello line reports `"os":"QNX Neutrino","os_release":"8.0.0"` and `clock_res_ns` 1000000 (1 ms tick).
- `/dev/jitterbug` is registered and returns its JSON snapshot.
- Native message passing between the probe and `jitterbug-echo` works: round-trip samples are recorded in every run.
- Under CPU stress, default `SCHED_RR` priority 10 fell seconds behind its deadlines, while `SCHED_FIFO` priority 60 + `mlockall` kept up. See `docs/evidence/README.md`.
- Guest login: the quickstart image refuses root ssh; deploy as the image's default `qnxuser` and start the probe with sudo (`scripts/qnx/vm.sh`, or the updated `scripts/qnx/deploy.sh` and `run.sh`).
- Still untested: the `aarch64le` build and real hardware targets.

Earlier host-only checks (Linux x86_64, gcc, 11 Dec 2026): all sources compiled warning-free against the host shim, and `backend/smoke_test.mjs` ran the host-shim probe against the real collector.

Real-target evidence is collected into `docs/evidence/` (`bash scripts/qnx/evidence.sh`). Do not put host-shim output there.
