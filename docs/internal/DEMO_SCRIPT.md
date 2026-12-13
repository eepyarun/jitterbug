# Jitterbug: 2:55 demo script

> **Superseded:** this recording script was written before the final demo video and is kept for reference only. The final video is at https://www.youtube.com/watch?v=HT6x2hSi-a8. Where the narration below differs from the video, the video and the README are authoritative.

For Arun to record on his PC. Total length **2:55** (limit 3:00). The older production script for the generated cut is `docs/internal/VIDEO_SCRIPT.md`.

All footage comes from the real QNX 8.0 QEMU guest. QEMU timings show that Jitterbug runs on QNX; they are not hardware benchmarks. If any shot falls back to simulated or mock data, say so in the narration. Keep licence keys, emails and personal paths off screen.

**QEMU budgets used in this script:** wake **15000 µs**, RTT **1500 µs**. The code defaults stay 200/150 µs (hardware budgets); they fail on this QEMU guest because of its 1 ms clock tick.

## Before recording

In PowerShell:

```
wsl -d Ubuntu-22.04 -u root
```

In WSL:

```bash
cd /root/jitterbug-live
bash scripts/qnx/vm.sh status     # expect: QEMU running, ssh as qnxuser: ok, probe hello
# if not running:
bash scripts/qnx/vm.sh up
bash scripts/qnx/vm.sh host       # backend :4000 + dashboard :3000 against the guest
```

Open http://localhost:3000 in Windows. The banner must read **"QNX 8.0.0 LIVE TARGET"**.

Suggested windows: a WSL terminal for the shell commands on the guest, a WSL terminal for the CLI gate, and the browser.

Guest shell commands (`uname -a`, `pidin`, `cat /dev/jitterbug`) run as qnxuser. Use `vm.sh ssh` for an interactive guest shell, or run them in one line:

```bash
bash scripts/qnx/vm.sh ssh
```

## Shot list

### 0:00–0:25 · Tail latency vs averages
- **Screen:** Title card "Jitterbug — Real-time deadline budgets, enforced in CI, on the actual QNX 8.0 target", with "QNX Global Hackathon · Developer Tooling & Host Tools". Then cut to the dashboard History page (http://localhost:3000/runs), showing the Default and Tuned runs.
- **Narration:** "Real-time systems don't fail on the average. They fail in the worst case. A control loop can look healthy on mean latency and still miss a deadline under load, and normal functional tests never see it. Jitterbug turns a timing budget into a CI gate that runs on the real QNX target."

### 0:25–1:05 · The real QNX target
- **Screen:** WSL terminal, guest shell:
  ```bash
  uname -a
  pidin | grep jitterbug
  cat /dev/jitterbug
  ```
  `uname -a` shows `QNX qnxqemu 8.0.0 ... x86pc x86_64`. `pidin` lists `jitterbug-probe`. `/dev/jitterbug` prints a JSON line of live counters from the probe's resource manager.
  Then switch to the browser: the banner under the top bar reads **"QNX 8.0.0 LIVE TARGET / Measured by jitterbug-probe on qnxqemu (192.168.122.146:7700), QEMU"**, and the top-right badge reads "QNX 8.0.0 · x86pc · 8 CPUs · QEMU".
- **Narration:** "This is QNX Neutrino 8.0 running in QEMU. The probe is built with qcc from the QNX SDP 8.0 and runs on the target itself. It measures how late a periodic task wakes up, and the round trip of a native QNX message, MsgSend to MsgReply, between processes. The /dev/jitterbug resource manager exposes its live counters, and the dashboard confirms it is talking to the live QNX target."

### 1:05–1:50 · A/B under CPU stress, plus the explainer
- **Screen:** Dashboard.
  1. Run setup: Workload **CPU stress**, Scheduling preset **Default (SCHED_RR, prio 10)**. **Show the budget fields changing: Wake-up 200 → 15000, MsgSend RTT 150 → 1500.** Under them is the line "Gate: ≤ 0.1% misses, p99.9 ≤ budget, max ≤ 5× budget." Click **Start run**. The run lasts the default 15 s. Expect **GATE FAIL**; the wake values show 4294967.3 µs (saturated, at least 4.29 s late).
  2. Click **Explain with AI**. Show the findings and the suggestion.
  3. Change the preset to **Tuned (SCHED_FIFO, prio 60)**, keep 15000 / 1500, and click **Start run**. Expect **GATE PASS**. If it shows FAIL, record another tuned run; in the 15000 µs verification, B passed 3 of 4 CLI runs and the dashboard run.
  4. Click **Compare with previous run**. Show the compare view: A as a warm outline, B as solid paper, the verdict headline, the side-by-side table and the config diff.
- **Narration:** "First, budgets: 200 and 150 microseconds are the real-hardware defaults. This QEMU guest ticks every millisecond, so we set 15000 and 1500; at 200 and 150, A and B would both fail. Under CPU stress, default round-robin scheduling at priority 10 lets the periodic loop fall seconds behind its deadlines, and the gate fails. The explainer reads the run and suggests a fix: FIFO at a higher priority, with memory locked. With that tuned configuration, wake-up latency stays in the millisecond range. In our recorded QNX runs, message round-trip p99.9 dropped from 3007.0 to 119.3 microseconds, about 25 times better. These are QEMU timings, not hardware benchmarks."
- **Note:** the "~25×" figure is from the recorded evidence pair in `docs/evidence/` (RTT p99.9 3007.0 → 119.3 µs). Read the compare headline on screen as it appears; don't overlay a ratio that isn't shown.

### 1:50–2:25 · CLI gate, exit 1 → 0
- **Screen:** WSL terminal in `/root/jitterbug-live`:
  ```bash
  npm run gate -- --target 192.168.122.146:7700 --preset default-rr10 --workload cpu_stress --duration-s 20 --timeout-s 150 --wake-budget-us 15000 --rtt-budget-us 1500
  echo $?        # 1
  npm run gate -- --target 192.168.122.146:7700 --preset tuned-fifo60 --workload cpu_stress --duration-s 20 --timeout-s 150 --wake-budget-us 15000 --rtt-budget-us 1500
  echo $?        # 0 (re-run if this tuned run fails)
  cat backend/jitterbug-report.json | head -40
  ```
  Show the table, the per-rule `[ok]`/`[FAIL]` lines, the `GATE:` line and the exit code. Then show `jitterbug-report.json`, which is written even when the gate fails. The tuned command keeps the 15000/1500 budget flags; without them the CLI uses the 200/150 defaults.
- **Narration:** "The same check runs from the command line, so any CI pipeline can call it. With default scheduling the gate fails and exits with code one. With the tuned scheduling it passes and exits with zero. Every run writes a JSON report. A target that is down gets its own exit code, so infrastructure problems never look like a timing failure."

### 2:25–2:45 · Takeaway
- **Screen:** End card: "Jitterbug turns QNX real-time performance measurements into enforceable CI quality gates", with github.com/eepyarun/jitterbug and "Apache-2.0".
- **Narration:** "Jitterbug turns QNX real-time performance measurements into enforceable CI quality gates: measured on the target, checked against your budget, and proven with an A/B comparison."

### 2:45–2:55 · Try it yourself
- **Screen:** Same end card, with a lower line added: "Try it: npm install && npm run dev (simulated, no QNX needed) · or QNX 8.0 in QEMU with budgets 15000 / 1500". Optionally show the README section "Test it yourself (judges)".
- **Narration:** "Try it yourself: npm run dev runs a simulated target, no QNX needed. Or use QEMU with budgets 15000 and 1500."

## Timing

| Section | Range | Seconds |
|---|---|---|
| Tail latency vs averages | 0:00–0:25 | 25 |
| The real QNX target | 0:25–1:05 | 40 |
| A/B under CPU stress + explainer | 1:05–1:50 | 45 |
| CLI gate exit 1 → 0 | 1:50–2:25 | 35 |
| Takeaway | 2:25–2:45 | 20 |
| Try it yourself | 2:45–2:55 | 10 |
| **Total** | | **175** |
