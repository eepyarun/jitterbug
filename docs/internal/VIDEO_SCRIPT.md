# Jitterbug: video production script

> **Superseded:** this recording script was written before the final demo video and is kept for reference only. The final video is at https://www.youtube.com/watch?v=HT6x2hSi-a8. Where the narration below differs from the video, the video and the README are authoritative.

> **Update Dec 13, 2026:** the QEMU wake-up budget is now **15000 µs** (RTT 1500 µs); earlier recorded runs and screenshots used 10000 µs. For a live recording by Arun, use `docs/internal/DEMO_SCRIPT.md` (2:55), which has the current commands at 15000/1500. Any command below that passes `--wake-budget-us 10000` should use `--wake-budget-us 15000`.
>
> **Judges / testing note (Dec 13, 2026):** the live script `docs/internal/DEMO_SCRIPT.md` now shows the budgets being set to 15000/1500 for the QEMU guest (the 200/150 defaults are for real hardware and fail every run on this guest), and ends with a 10 s "Try it yourself" beat: `npm run dev` with the simulated target, no QNX needed, or the QEMU path with 15000/1500. The README section "Test it yourself (judges)" has the steps.

Production script for an **automated / screen-captured recording** with a **generated voiceover**. Total length **2:40** (limit 3:00; keep the final cut under 2:50). No music, no background audio other than the voiceover. Avoid third-party logos and trademarks on screen beyond what is unavoidable (hide browser bookmarks, OS taskbars with branded icons, account names and avatars).

All QNX footage must be captured from the real QNX 8.0 QEMU guest. Dashboard shots should use the collector pointed at the real target (`TARGET_HOST=<guest-ip>`), so the badge shows QNX, not `SIMULATED`. If any shot falls back to simulated or mock data, the narration must say so.

Placeholders: `<guest-ip>`, `$QNX_SDP_DIR` (SDP install directory), `<<... from evidence>>` (read the value from `docs/evidence/` at capture time; never invent it).

## Produced video (Dec 13, 2026)

A finished cut exists at `/workspace/jitterbug-video/jitterbug-demo.mp4` (1920x1080, H.264 + AAC, 1:57, burned-in captions; captions also in `jitterbug-demo.srt`). It was assembled on the build box, which cannot reach the QNX guest, so it contains **no live screen recording**. Instead:

- Title and end cards with the project name, track and github.com/eepyarun/jitterbug.
- A result card with the real QNX 8.0 QEMU before/after numbers.
- Terminal shots **rendered from the captured outputs** in `docs/evidence/` (`build-info.txt`, `uname-a.txt`, `hello.txt`, `pidin.txt`, `jitterbug-dev.txt`, `probe-log.txt`, and the CLI gate outputs with exit codes). These are reconstructions of logged output, not screen recordings, and are not labelled as recordings.
- The real QNX dashboard screenshots from `docs/evidence/screenshots/` (live run, default-budget compare, run B pass, QEMU-budget compare FAIL → PASS).
- Voiceover generated offline with Piper (`en_US-ryan-high`). No music.

Differences from the shot list below: there is no QEMU boot animation, and the dashboard shots are stills with slow crossfades rather than live interaction. The "explain and re-run" shot is replaced by the recorded before/after compare. If a live-recorded version is wanted, follow the shot list below on the machine that runs the QNX guest.

Narration used (in order): the problem; the change; building with qcc; QNX booting in QEMU and uname; the probe, pidin and /dev/jitterbug; the live run on QNX; default scheduling falling seconds behind; the tuned result (wake p99 676 µs, round-trip p99.9 from 3 ms to 119 µs); the compare view and FAIL → PASS with QEMU budgets, noting these are not hardware benchmarks; the CLI gate exit codes; the closing line.

---

## Setup before capture

| Item | Setting |
|---|---|
| Capture resolution | 1920×1080, 30 fps (or 60 fps), constant frame rate |
| Capture tool | OBS Studio (or equivalent) with *Display Capture* or *Window Capture*; record to MKV, remux to MP4 |
| Encoder | H.264, CRF ~18–20 (or CQP), keyframe interval 2 s |
| Audio in capture | **Off** (no desktop audio, no mic). Voiceover is generated separately and mixed in |
| Terminal | WSL2 Ubuntu shell, large monospace font (≥ 20 px), dark theme, prompt shortened to `$` so no user or host names show; clear scrollback before each shot |
| Browser | 1920×1080 window, 100–110 % zoom, bookmarks bar hidden, only the Jitterbug tab open |
| Windows open | (1) WSL terminal A: build/deploy; (2) WSL terminal B: QNX serial console (`mkqnximage --run`); (3) WSL terminal C: collector + CLI; (4) browser at `http://localhost:3000` |
| Target state | QNX 8.0 QEMU guest booted, binaries built, probe running; dashboard run history has the "before" run (default RR@10, CPU stress) already stored so the compare shot is quick |
| Privacy | No licence keys, emails, personal paths (`/home/<name>`, `C:\Users\...`) or host names visible in any frame |

## Shot list

Each shot lists the time range, what is on screen, the exact commands to run (if any), and the voiceover line with its own timing. Voiceover lines are paced at roughly 150 words per minute; leave a short pause between shots.

### Shot 1 · 0:00–0:10 · Title and problem
- **Screen:** Title card: "Jitterbug" / "Real-time deadline budgets, enforced in CI, on the actual QNX target." Small line: "QNX Global Hackathon · Developer Tooling & Host Tools".
- **Commands:** none.
- **Voiceover 0:00–0:10:** "Real-time systems don't fail on the average. They fail in the worst case, and a rare missed deadline can pass every normal test."

### Shot 2 · 0:10–0:20 · The change
- **Screen:** Cut to the dashboard on a completed real-QNX run showing the gate verdict and percentile table (scroll slowly down the stats table).
- **Commands:** none.
- **Voiceover 0:10–0:20:** "Jitterbug turns a deadline budget into a CI check that runs on the QNX target itself, and shows, side by side, whether a fix really worked."

### Shot 3 · 0:20–0:40 · Build with qcc
- **Screen:** Terminal A in WSL. Build output scrolls; then `file` shows ELF 64-bit x86-64 with the QNX interpreter.
- **Commands:**
  ```bash
  source "$QNX_SDP_DIR/qnxsdp-env.sh"
  qcc -V
  make -C target
  file backend/target/build/x86_64/jitterbug-*
  ```
- **Voiceover 0:20–0:40:** "The target side is three small C programs: the probe, a message-passing echo server, and a load generator. Here they are built with qcc from the QNX Software Development Platform 8.0, for x86_64."

### Shot 4 · 0:40–0:55 · QNX boots in QEMU
- **Screen:** Terminal B, the QNX serial console boot log, ending at the login prompt. Then terminal A: `uname -a` on the guest.
- **Commands:**
  ```bash
  cd "$QNX_SDP_DIR/images/qemu/qemu" && mkqnximage --run      # terminal B (can be pre-recorded and sped up 2x)
  ssh root@<guest-ip> uname -a                                  # terminal A
  ```
- **Voiceover 0:40–0:55:** "The target is QNX 8.0 running in QEMU. uname confirms the QNX 8.0 kernel on x86_64."

### Shot 5 · 0:55–1:12 · Probe running on QNX
- **Screen:** Terminal A: deploy and start the probe, then `pidin` filtered to jitterbug and `cat /dev/jitterbug`.
- **Commands:**
  ```bash
  bash scripts/qnx/deploy.sh
  bash scripts/qnx/run.sh
  bash scripts/qnx/run.sh status
  ssh root@<guest-ip> "pidin | grep jitterbug; cat /dev/jitterbug"
  ```
- **Voiceover 0:55–1:12:** "We deploy the binaries and start the probe, which listens on TCP port 7700. pidin shows it running on QNX, and the slash dev jitterbug resource manager reports its live counters."

### Shot 6 · 1:12–1:35 · Dashboard live, default scheduling under load
- **Screen:** Browser. Start the collector with `TARGET_HOST=<guest-ip> npm run dev` beforehand (terminal C, not shown). Dashboard: workload **CPU stress**, preset **Default (SCHED_RR, prio 10)**, budgets 200 µs wake / 150 µs RTT, click **Start run**. Histograms and timeline fill live; when it finishes, the **GATE FAIL** badge appears. Hold on the verdict and rules table for 3 s.
- **Commands:** none typed on screen; mouse actions only.
- **Voiceover 1:12–1:35:** "The dashboard connects to the real probe. With default round-robin scheduling at priority 10, under CPU stress, the live histograms show the tail of wake-up and message round-trip latency. When the run ends, the gate checks p99.9, miss ratio and worst case against the budgets, and fails."

### Shot 7 · 1:35–1:50 · Explain and re-run the fix
- **Screen:** Click **Explain with AI**; the panel shows findings and a suggestion. Click **Run suggested config** (SCHED_FIFO, priority 60). The new run completes with **GATE PASS**.
- **Commands:** mouse actions only.
- **Voiceover 1:35–1:50:** "The explainer reads the run and proposes a scheduling change: raise the probe above the load and use FIFO. One click re-runs it, and this time the gate passes."
- **Note:** if on QNX the suggested run does not pass (for example because the clock tick dominates), do not cut to a simulated pass. Instead show the actual verdict and narrate: "One click re-runs it with the suggested scheduling, and the gate reports the result measured on the target."

### Shot 8 · 1:50–2:05 · Compare view
- **Screen:** Click **Compare with previous run**. The compare view shows A as a warm outline and B as solid paper, the headline, both gate badges, the side-by-side table and the config diff.
- **Commands:** mouse actions only.
- **Voiceover 1:50–2:05:** "The compare view puts the two runs side by side: overlaid histograms, percentile changes and the configuration diff. That is the A/B proof that the fix worked, measured on the target."

### Shot 9 · 2:05–2:28 · CLI gate in CI: fail, then pass
- **Screen:** Terminal C, large font. Run the gate twice; show the table output, the `GATE:` line and `echo $?` after each.
- **Commands:**
  ```bash
  npm run gate -- --target <guest-ip>:7700 --preset default-rr10 --workload cpu_stress --wake-budget-us 200 --rtt-budget-us 150
  echo $?        # 1 = gate FAIL
  npm run gate -- --target <guest-ip>:7700 --preset tuned-fifo60 --workload cpu_stress --wake-budget-us 200 --rtt-budget-us 150
  echo $?        # 0 = gate PASS (if the tuned run passes on this target; otherwise show the real exit code)
  ```
- **On-screen overlay (2:20–2:28):** "Exit codes: 0 pass · 1 gate fail · 2 bad arguments · 3 target unreachable · 4 run incomplete · 5 internal error"
- **Voiceover 2:05–2:28:** "The same check runs from the command line, so CI can call it. jitterbug-gate writes a JSON report and returns an exit code: one when a budget is broken, zero when it holds. Infrastructure problems get their own codes, so a target that is down never looks like a timing failure."

### Shot 10 · 2:28–2:40 · Close
- **Screen:** End card: "Jitterbug" · "Deadline budgets as a CI gate on QNX 8.0" · repository URL · "Apache-2.0". Optionally a small architecture diagram.
- **Commands:** none.
- **Voiceover 2:28–2:40:** "Jitterbug: catch tail-latency regressions before they ship, on the QNX target, with proof that the fix worked."

## Timing check

| Shot | Range | Seconds |
|---|---|---|
| 1 Title and problem | 0:00–0:10 | 10 |
| 2 The change | 0:10–0:20 | 10 |
| 3 Build with qcc | 0:20–0:40 | 20 |
| 4 QNX boots in QEMU | 0:40–0:55 | 15 |
| 5 Probe running on QNX | 0:55–1:12 | 17 |
| 6 Dashboard live, gate fail | 1:12–1:35 | 23 |
| 7 Explain and re-run | 1:35–1:50 | 15 |
| 8 Compare view | 1:50–2:05 | 15 |
| 9 CLI gate fail/pass | 2:05–2:28 | 23 |
| 10 Close | 2:28–2:40 | 12 |
| **Total** | | **160** |

## Voiceover production notes

- Generate one audio clip per shot from the voiceover lines above, with a neutral, clear voice; no music bed.
- Place each clip at the start of its shot (plus ~0.3 s lead-in). If a clip runs longer than its shot, extend the shot by holding the last frame rather than speeding up speech; if the total passes 2:50, trim pauses first.
- Normalise loudness to about −16 LUFS integrated; no clipping.
- Optional burned-in captions from the same lines.

## Full narration (for TTS)

1. Real-time systems don't fail on the average. They fail in the worst case, and a rare missed deadline can pass every normal test.
2. Jitterbug turns a deadline budget into a CI check that runs on the QNX target itself, and shows, side by side, whether a fix really worked.
3. The target side is three small C programs: the probe, a message-passing echo server, and a load generator. Here they are built with qcc from the QNX Software Development Platform 8.0, for x86_64.
4. The target is QNX 8.0 running in QEMU. uname confirms the QNX 8.0 kernel on x86_64.
5. We deploy the binaries and start the probe, which listens on TCP port 7700. pidin shows it running on QNX, and the slash dev jitterbug resource manager reports its live counters.
6. The dashboard connects to the real probe. With default round-robin scheduling at priority 10, under CPU stress, the live histograms show the tail of wake-up and message round-trip latency. When the run ends, the gate checks p99.9, miss ratio and worst case against the budgets, and fails.
7. The explainer reads the run and proposes a scheduling change: raise the probe above the load and use FIFO. One click re-runs it, and this time the gate passes.
8. The compare view puts the two runs side by side: overlaid histograms, percentile changes and the configuration diff. That is the A/B proof that the fix worked, measured on the target.
9. The same check runs from the command line, so CI can call it. jitterbug-gate writes a JSON report and returns an exit code: one when a budget is broken, zero when it holds. Infrastructure problems get their own codes, so a target that is down never looks like a timing failure.
10. Jitterbug: catch tail-latency regressions before they ship, on the QNX target, with proof that the fix worked.

## Honesty notes for the edit

- QEMU timings show that Jitterbug runs on QNX 8.0; they are not hardware benchmarks. If a number is shown on screen from QEMU, do not call it a hardware result.
- Never show simulated or mock data as if it came from QNX. The UI labels those modes; keep the label visible.
- Do not overlay numbers that are not visible in the captured footage or present in `docs/evidence/`.
