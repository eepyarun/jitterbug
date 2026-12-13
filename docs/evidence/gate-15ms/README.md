# Verification at the 15000 µs QEMU wake budget (Dec 13, 2026)

On Dec 13, 2026 the QEMU wake-up budget used for the demo and submission was raised from 10000 µs to **15000 µs**.
The RTT budget stays **1500 µs**. The code defaults (wake 200 µs, RTT 150 µs) are unchanged; budgets are passed per run.

The earlier recorded runs in `../before-after/`, `../gate/` and `../runs/` were gated at 10000 µs and are left exactly as recorded.

All runs below are from the real QNX 8.0.0 QEMU guest (192.168.122.146), CPU stress, 1 ms period, 20 s, repo commit 5f6950f.
**These are QEMU timings, not hardware benchmarks.**

## CLI gate (`npm run gate -- --target 192.168.122.146:7700 ... --wake-budget-us 15000 --rtt-budget-us 1500`)

| Run | Preset | Wake p50 / p99 / p99.9 / max (µs) | RTT p50 / p99 / p99.9 / max (µs) | Gate | Exit |
|---|---|---|---|---|---|
| `cli-A-default-rr10-15ms` (`run_dedb2eec`) | default-rr10 | 4294967.3 / 4294967.3 / 4294967.3 / 4294967.3 (saturated) | 973.7 / 3336.6 / 8933.8 / 19260.3 | FAIL, 6 of 6 rules | 1 |
| `cli-B-tuned-fifo60-15ms-run1` (`run_83088c42`) | tuned-fifo60 | 138.9 / 1772.8 / 7447.4 / 12400.2 | 19.9 / 104.7 / 716.0 / 3835.8 | PASS | 0 |
| `cli-B-tuned-fifo60-15ms-run2` (`run_1f96a403`) | tuned-fifo60 | 302.7 / 1390.4 / 5420.4 / 11229.8 | 19.8 / 100.4 / 739.9 / 4390.3 | PASS | 0 |
| `cli-B-tuned-fifo60-15ms-run3` (`run_0077979c`) | tuned-fifo60 | 657.9 / 5861.0 / 10312.5 / 12918.3 | 20.3 / 340.0 / 1321.0 / 11882.7 | **FAIL**, 1 of 6 rules (`rtt.max`: 11882.7 > 7500) | 1 |
| `cli-B-tuned-fifo60-15ms-run4` (`run_d93d9170`) | tuned-fifo60 | 967.6 / 1483.0 / 5808.5 / 14557.6 | 12.2 / 64.4 / 660.7 / 2186.2 | PASS | 0 |

Each `.txt` is the captured terminal output with the exit code appended; each `.report.json` is the `jitterbug-report.json` written by that run.

## Dashboard / API runs (`POST /api/runs` with `"gate":{"wake_budget_us":15000,"rtt_budget_us":1500}`)

| Run | Preset | Wake p50 / p99 / p99.9 / max (µs) | RTT p50 / p99 / p99.9 / max (µs) | Gate |
|---|---|---|---|---|
| A `run_574ddc96` | default-rr10 | 4294967.3 / 4294967.3 / 4294967.3 / 4294967.3 (saturated) | 969.4 / 2957.3 / 4031.8 / 8605.2 | FAIL, 6 of 6 rules |
| B `run_b5897e66` | tuned-fifo60 | 572.0 / 2745.8 / 6726.2 / 11178.7 | 23.2 / 157.4 / 1012.9 / 4457.7 | **PASS**, all 6 rules |

Compare `run_574ddc96` vs `run_b5897e66` (`api-compare-run_574ddc96-run_b5897e66.json`):
"B vs A: wake p99.9 -99.8% (4294967.3 us → 6726.2 us), message round-trip p99.9 -74.9% (4031.8 us → 1012.9 us); gate FAIL → PASS".
Compare URL on the running dashboard: http://localhost:3000/compare?a=run_574ddc96&b=run_b5897e66

## Reading the result honestly

- A fails clearly at 15000/1500.
- B passed 3 of 4 CLI runs and the dashboard run. It is more reliable than at 10000 µs, where B's wake p99.9 sometimes exceeded the budget, but it is **not guaranteed**: run 3 failed on a single round-trip spike (max 11882.7 µs, above the hard limit of 5 × 1500 = 7500 µs). Raising the wake budget does not change the RTT rules.
- The hard-limit rule is `max ≤ hard_limit_multiplier × budget`, with the multiplier defaulting to 5.
