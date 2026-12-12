# Contract Changes Log

Logged by the Boss after Phase 2 (Dec 11, 2026). No endpoint was removed or renamed; items below are clarifications or additive.

## From backend-eng (phase2/backend @ 9885799)
1. `POST /api/runs/:id/gate` mock example shows miss_ratio 0.196933 at a 5000 µs budget; under the contract's histogram-fallback rule this evaluates to 0. Backend follows the contract text. MOCK example to be corrected in QA.
2. Last-Event-ID reconnect: contract says replay with no snapshot; SPEC §6 says client re-reads the snapshot. Backend follows the contract (no snapshot on replay).
3. Snapshot on a live stream reuses the current seq instead of allocating a new one.
4. Default run label built from preset label (e.g. "Default (SCHED_RR, prio 10) · CPU stress") per contract; MOCK labels use "Default RR@10 · …".
5. Seeded MOCK runs have created_at ~2026-12-11T06:xxZ; new runs before then sort below them.
6. Additive: `NOT_FOUND` error code for unknown routes; 409 `RUN_NOT_FINISHED` when comparing an active run; run error codes `COLLECTOR_RESTARTED`, `TARGET_LOST`, `TIMEOUT`; env vars `TARGET_KIND`, `HOST`, `SIM_FAULT` (tests), `RTJ_SHIM_ALLOW_NONRT` (host shim only); `stress_pids` holds one pid per stress process.
7. Target script names follow the SPEC directory list: `qemu_up`, `qemu_down`, `capture_evidence` (not up/down/evidence).

## From ui-designer (phase2/frontend @ 004b212)
No contract changes. Root requests: commit root `package-lock.json` at integration; add `frontend/public/mock/` and `backend/target/build/` to root `.gitignore`.

## Project renamed to Jitterbug (Dec 12)
The product formerly called "RT-Jitter Lab" is now **Jitterbug**. This is a naming-only change: no endpoint, payload shape, JSON field name, wire-protocol message, API route or data-testid changed.

Renamed identifiers:
- Product name "RT-Jitter Lab" -> "Jitterbug" in SPEC, API_CONTRACT, MOCK_DATA `_meta.name`, backend/frontend descriptions, UI heading, page title and READMEs.
- Root npm package name `rt-jitter-lab` -> `jitterbug` (also in SPEC Appendix A).
- CLI bin `rtjitter-gate` -> `jitterbug-gate`; default report file `rtjitter-report.json` -> `jitterbug-report.json`.
- Target binaries `rtjitter-probe`, `rtjitter-echo`, `rtjitter-stress` -> `jitterbug-probe`, `jitterbug-echo`, `jitterbug-stress` (C sources, Makefile, build/deploy/start/status/qemu scripts, smoke test).
- Resource manager path `/dev/rtjitter` -> `/dev/jitterbug`; evidence file `rtjitter-dev.txt` -> `jitterbug-dev.txt`.
- `name_attach` name `rtjitter_echo` (/dev/name/local/rtjitter_echo) -> `jitterbug_echo`.
- Simulated/QEMU hostnames `qnx-rtjitter`, `qnx-rtjitter-sim` -> `qnx-jitterbug`, `qnx-jitterbug-sim`; QEMU image hostname `rtjitter-qnx` -> `jitterbug-qnx`.
- Target dirs/files: deploy dir `/data/rtjitter` -> `/data/jitterbug`; VM dir `$HOME/qnx-rtjitter-vm` -> `$HOME/qnx-jitterbug-vm`; marker `.rtjitter-configured` -> `.jitterbug-configured`; probe log `/tmp/rtjitter-probe.log` -> `/tmp/jitterbug-probe.log`; I/O stress temp files `rtjitter-stress-*.dat` -> `jitterbug-stress-*.dat`.
- Script log prefix `[rtjitter-target]` -> `[jitterbug-target]`.

Left unchanged on purpose: internal C symbols/macros with the `rtj_`/`RTJ_` prefix, the host-shim env var `RTJ_SHIM_ALLOW_NONRT`, temp-dir prefixes `rtj-e2e-`/`rtj-smoke-`, and the box-only scratch path in SPEC (`/workspace/qnx-rtjitter/tools/`). No `RTJITTER_*` env vars existed.

## QA / integration pass (Phase 3, Dec 12)
No endpoint, route, payload shape or JSON field changed. Resolutions of the items above:

1. **Resolved.** The `POST /api/runs/:id/gate` 200 example in `docs/MOCK_DATA.json` (request `wake_budget_us: 5000, rtt_budget_us: 5000`, seeded run `run_a1f3c9d2`, no samples file) now follows the histogram-fallback rule: wake and rtt `miss_ratio` actual = 0 (passed), overall `passed: true`, summary `PASS: all 6 rules satisfied`. This matches the backend response, verified against the running collector. The run's own stored gate at the 200/150 µs budgets (miss_ratio 0.196933) is unchanged and correct. Mock-mode client already applied the same rule.
2. **Accepted as documented.** Backend replays missed events on `Last-Event-ID` reconnect without a snapshot; the UI keeps its accumulated state and applies the replay, and a full page reload re-reads state and gets a fresh `snapshot` (E6 verified). No change needed.
3. **Accepted.** Snapshot reusing the current seq is additive/clarifying; the UI tolerates it.
4. **Accepted, cosmetic.** Seeded demo runs keep MOCK labels ("Default RR@10 · …"); new runs use the preset label. No schema impact.
5. **Accepted.** Seeded runs are dated 2026-12-11; runs created on or after 2026-12-12 sort above them (newest first), verified in History.
6. **Accepted.** Additive error codes and env vars; no conflict with the UI.
7. **Accepted.** Script names as built.

Root requests from ui-designer: root `package-lock.json` regenerated (`name: jitterbug`) and committed; `frontend/public/mock/` (copied from docs/MOCK_DATA.json by `sync-mock`) and `backend/target/build/` (qcc / host-shim output) confirmed generated and added to root `.gitignore`, together with `frontend/next-env.d.ts`, `*.tsbuildinfo`, `backend/dist/` and `backend/jitterbug-report.json`.

UI polish (frontend only, no contract impact): spike toasts now render in normal flow at the top of the dashboard live-view column instead of a fixed bottom-left overlay, so they never cover chart data or the gate badge; compare overlay uses A = muted warm outline, B = solid paper, with a matching legend (SPEC section 9 still says "A red, B green"; red/green are reserved for fail/pass).

Demo data: a fresh `npm run dev` with an empty `DATA_DIR` seeds 4 runs from `docs/MOCK_DATA.json` (already implemented in the backend, `SEED_DEMO_RUNS=true`). Documented in the new root `README.md`.

## 2026-12-13 02:00 submission: GET /api/target reports E_BUSY as connected + busy
No endpoint, field or payload shape changed. Behaviour fix for `GET /api/target`: when the probe accepts the TCP connection but answers the handshake with `E_BUSY` ("probe already serves a client"; the probe serves one client at a time, API_CONTRACT section 6), the response is now `connected: true`, `busy: true`, with the last known target info when available and `note: "probe is serving another client (E_BUSY); target is reachable"`. Previously this was reported as `connected: false` with `error.code: TARGET_UNREACHABLE` and a message containing `E_BUSY`, which made the dashboard show "QNX TARGET UNREACHABLE" while the target was up and in use (for example by a CLI gate run, or during the short window while this backend's own run starts or its previous handshake closes). `note` is already an optional field of `Target`. Regression test: `backend/test/target-busy.test.ts`.
