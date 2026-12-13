# Evidence: Jitterbug on QNX 8.0

Proof that the on-target code **builds with the QNX SDP 8.0 toolchain and runs on QNX Neutrino 8.0.0** (QSTI x86_64 in QEMU,
under WSL2 Ubuntu 22.04 on Windows). Captured 2026-12-13 (Dubai time) from the real guest at 192.168.122.146.

**These are QEMU timings.** They prove the probe, collector, dashboard and CI gate work end to end on real QNX. They are
not hardware benchmarks.

## Restart the QNX VM with one script

From the repo root inside WSL, as the user that owns the SDP install (here root):

```bash
bash scripts/qnx/vm.sh up        # DHCP helper for virbr0 if needed, boot QEMU headless, build if needed, deploy, start jitterbug-probe
bash scripts/qnx/vm.sh status    # QEMU, DHCP, guest IP, ssh login, probe hello line
bash scripts/qnx/vm.sh host      # backend :4000 + dashboard :3000 with TARGET_HOST=<guest ip> (live, not mock)
bash scripts/qnx/vm.sh down      # stop the probe and QEMU
bash scripts/qnx/vm.sh host-stop # stop backend + dashboard
```

Two things differ from the generic mkqnximage instructions:

- **Guest login.** This quickstart image has an *empty* `/data/home/root/.ssh/authorized_keys`, and root password login is
  refused. `qnxuser` (password `qnxuser`) can log in and has passwordless `sudo`, so `vm.sh` deploys as qnxuser and installs
  and starts the binaries with sudo. `scripts/qnx/deploy.sh`, `run.sh` and `evidence.sh` still assume root ssh.
- **Guest DHCP.** The guest is on the libvirt bridge `virbr0`, but libvirt's `default` network was inactive, so nothing
  answered DHCP. `vm.sh up` starts a dnsmasq from `/var/lib/libvirt/dnsmasq/default.conf` if nothing listens on UDP 67.
  The guest then gets 192.168.122.146, which WSL can reach on TCP 7700.

## Files

| Path | Content |
|---|---|
| `build-info.txt` | build host, `qcc -V` (GCC 12.2.0, gcc_ntox86_64), `file`/`readelf` of the three binaries: ELF 64-bit x86-64, interpreter `/usr/lib/ldqnx-64.so.2`, sha256 |
| `target-files.txt` | `ls -l /data/jitterbug` and `use -i` on the guest (QNX_BUILDID matches the build host BuildID) |
| `uname-a.txt` | `uname -a` on the guest: `QNX qnxqemu 8.0.0 2026/06/05-16:26:03EDT x86pc x86_64` (+ `pidin info`) |
| `hello.txt` | probe hello: `"os":"QNX Neutrino","os_release":"8.0.0"`, `clock_res_ns` 1000000 |
| `pidin.txt` | `sudo pidin` on the guest, with `jitterbug-probe` running |
| `probe-log.txt` | `/tmp/jitterbug-probe.log`: every START command and finished run |
| `jitterbug-dev.txt` | `/dev/jitterbug` resource manager output |
| `clock-period.txt` | tick is 1 ms; `ClockPeriod` as root returns rc=-1 errno 48 (Not supported) for 250/100/50 us |
| `before-after/` | the before/after runs (CLI reports + text output with exit codes, backend run JSON, raw samples, compare JSON) |
| `gate/` | other gate runs (idle, I/O stress, pinned, via the backend) and the unreachable check (exit 3) |
| `runs/` | backend run JSON for the dashboard runs, with raw samples for the before/after pair |
| `screenshots/` | live QNX run, run details, compare views (A vs B) |

## Before / after on QNX (CPU stress, 1 ms period, 20 s)

Both runs use the same workload: 8 CPU stress threads at SCHED_RR priority 10, one per guest CPU.

| | A: before, default SCHED_RR prio 10 | B: after, tuned SCHED_FIFO prio 60 + mlockall |
|---|---|---|
| wake p50 | 4294967.3 us (saturated, see note) | 493.9 us (dashboard run) / 761.9 us (CLI run) |
| wake p99 | saturated | 675.8 us |
| wake p99.9 | saturated | 2336.5 us (CLI: 2335.0 us) |
| wake max | saturated | 5331.6 us (CLI: 6360.6 us) |
| MsgSend RTT p50 / p99.9 | 911.7 / 3007.0 us | 15.5 / 119.3 us |
| gate, default budgets (wake 200 us, RTT 150 us) | FAIL, exit 1 | FAIL, exit 1 |
| gate, QEMU budgets (wake 10000 us, RTT 1500 us) | FAIL, exit 1 | **PASS, exit 0** |

The rows above were recorded at the 10000 us wake budget. The current QEMU wake budget is 15000 us; see [gate-15ms/README.md](gate-15ms/README.md).

Dashboard compare of the QEMU-budget pair (`run_f6cabd01` vs `run_d5d2b9ae`): "wake p99.9 -100.0%, message round-trip
p99.9 -97.1%; gate FAIL → PASS". See `screenshots/compare-qemu-budget-fail-to-pass.png`.

Notes, stated plainly:

- **Saturated A values.** In A the measurement thread runs at the same priority as the stress threads, falls behind its
  1 ms deadlines, and the lateness keeps growing (median per tenth of the run: 682 ms, 2.0 s, 3.4 s, then saturated).
  Wake lateness is reported in a 32-bit nanosecond field, so anything above 2^32-1 ns shows as 4294967.3 us. The real
  lateness is at least that large. 4294967.3 us is therefore a floor, not a measured value.
- **The 1 ms tick.** `clock_res_ns` is 1000000 on this guest, and QNX 8.0 does not let `ClockPeriod` change it
  (`clock-period.txt`). Idle runs of both configurations have a wake p50 of about 0.8-1.0 ms, so the default 200 us wake
  budget cannot pass on this QEMU guest whatever the scheduling. That is why both A and B fail at the default budgets.
- **QEMU budgets.** Wake 10000 us (10 ticks) and RTT 1500 us were used only for the QEMU comparison recorded here. Since Dec 13, 2026 the QEMU wake budget is 15000 us (15 ticks), with RTT still 1500 us; the verification runs are in `gate-15ms/`. They were passed per run as
  `--wake-budget-us 10000 --rtt-budget-us 1500` (CLI) or `"gate": {...}` (API). The defaults in the code are unchanged.
  At these budgets A still fails and B passes, so the flip comes from the scheduling change, not from the budget.
- Run-to-run variance on QEMU is large for B's tail (wake p99.9 between about 0.9 ms and 12 ms across runs). Every run
  is kept here, including the 30 s runs in `before-after/` where A overran the CLI timeout (exit 4, aborted at 99%).

## Commands used

The commands below use the current QEMU budgets (wake 15000 us, RTT 1500 us). The recorded outputs in
`before-after/` were produced with `--wake-budget-us 10000` and are left unchanged.

```bash
# build
source "$QNX_SDP_DIR/qnxsdp-env.sh"   # e.g. ~/qnx800/qnxsdp-env.sh
cd <repo> && make -C backend/target clean && make -C backend/target
file backend/target/build/x86_64/jitterbug-*

# boot + deploy + probe
bash scripts/qnx/vm.sh up

# host side, live against the guest
TARGET_HOST=192.168.122.146 USE_MOCK=false npm run dev

# CLI gate straight at the probe
cd backend
npx tsx src/cli/gate.ts --target 192.168.122.146:7700 --preset default-rr10 --workload cpu_stress --duration-s 20 --timeout-s 150
npx tsx src/cli/gate.ts --target 192.168.122.146:7700 --preset tuned-fifo60  --workload cpu_stress --duration-s 20 --timeout-s 150
npx tsx src/cli/gate.ts --target 192.168.122.146:7700 --preset default-rr10 --workload cpu_stress --duration-s 20 --timeout-s 150 --wake-budget-us 15000 --rtt-budget-us 1500
npx tsx src/cli/gate.ts --target 192.168.122.146:7700 --preset tuned-fifo60  --workload cpu_stress --duration-s 20 --timeout-s 150 --wake-budget-us 15000 --rtt-budget-us 1500

# dashboard runs (same pair, stored for the compare view)
curl -X POST localhost:4000/api/runs -H 'content-type: application/json' -d '{"preset":"default-rr10","config":{"workload":"cpu_stress","duration_s":20},"gate":{"wake_budget_us":15000,"rtt_budget_us":1500}}'
curl -X POST localhost:4000/api/runs -H 'content-type: application/json' -d '{"preset":"tuned-fifo60","config":{"workload":"cpu_stress","duration_s":20},"gate":{"wake_budget_us":15000,"rtt_budget_us":1500}}'
curl 'localhost:4000/api/compare?a=run_f6cabd01&b=run_d5d2b9ae'
```
