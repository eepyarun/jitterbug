# Building and running on QNX 8.0 (QSTI x86_64 in QEMU)

**Versions:** QNX SDP 8.0.x · target = QNX Quick Start Target Image (QSTI) x86_64 under QEMU (`com.qnx.qnx800.quickstart.qemu`) · toolchain `qcc -Vgcc_ntox86_64` from SDP 8.0 · host Windows 11 + WSL2 Ubuntu 22.04 (or native Ubuntu 22.04/24.04).

`mkqnximage` runs QEMU targets only on Ubuntu hosts, so on Windows everything in this file runs inside WSL2.

## 1. One-time setup
1. Get a free QNX Everywhere licence and install QNX Software Center inside WSL2 (it uses WSLg for the GUI). Install **SDP 8.0** and the **QSTI QEMU** package to `~/qnx800` (or set `QNX_SDP_DIR` in the repo `.env`).
2. `cd backend && bash target/scripts/setup_wsl.sh`. This installs qemu, bridge-utils and dnsmasq-base, adds you to the kvm group, creates `~/.ssh/id_ed25519`, and creates the `br0` bridge (172.31.1.0/24) with QNX's `qemu/net.sh`. Afterwards, restart WSL (`wsl --shutdown`) so the kvm group applies.
3. Check: `ls /dev/kvm`. Without KVM, QEMU runs under TCG and latencies get much noisier.

## 2. Build
```bash
source ~/qnx800/qnxsdp-env.sh
cd backend && npm run target:build      # or: cd backend/target && make
file target/build/x86_64/jitterbug-*     # expect: ELF 64-bit x86-64, QNX interpreter /usr/lib/ldqnx-64.so.2
```

## 3. Boot, deploy, start
```bash
npm run target:up        # mkqnximage --noprompt --type=qemu --arch=x86_64 --ip=172.31.1.11 ... then mkqnximage --run
npm run target:status    # uname -a on target, pidin, /dev/jitterbug, probe hello line
```
To do the same by hand: `mkqnximage --getip` gives the IP; `ssh root@172.31.1.11`; `/data/jitterbug/jitterbug-probe -v`.

## 4. Use from the collector
```bash
TARGET_HOST=172.31.1.11 npm run dev          # backend on :4000, mode "live"
npx tsx src/cli/gate.ts --target 172.31.1.11:7700 --preset tuned-fifo60   # CLI gate straight at the target
```
The `br0` network can only be reached from inside WSL, so run the collector in WSL too and open http://localhost:3000 from Windows.

## 5. Evidence and shutdown
```bash
npm run target:evidence   # writes target/evidence/{uname-a,pidin,probe-log,jitterbug-dev,qsti-version}.txt + qemu-run-{default,tuned}.json
npm run target:down
```

## Troubleshooting
- `E_SCHED ... errno=1`: the probe isn't running as root.
- `E_SPAWN name_open`: jitterbug-echo isn't in `--bindir`, or it couldn't attach its name (it needs PROCMGR_AID_PUBLIC_CHANNEL; root has it).
- sshd won't start in the SDP 8.0 image: add `sshd-auth` to the image (qnx-porter note, unverified), or pass extra flags with `MKQNXIMAGE_EXTRA`.
- Wake latencies quantised to about 1 ms: check `clock_res_ns` in `npm run target:status`, then raise the budgets (SPEC risk 1).
