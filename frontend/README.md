# Jitterbug dashboard (frontend)

Next.js 14 (App Router) + TypeScript + Tailwind. Dark, projector-ready UI for the Jitterbug collector.
Owned by @ui-designer; only `/frontend/**` lives here.

| Command (in `frontend/`) | Does |
|---|---|
| `npm run dev` | copies `../docs/MOCK_DATA.json` to `public/mock/` (predev) and serves on :3000 |
| `USE_MOCK=true npm run dev` | offline demo: no backend, replays `MOCK_DATA.json` (from the repo root: `npm run dev:mock`) |
| `npm run build` / `npm start` | production build (prebuild syncs the mock file) / serve on :3000 |
| `npm test` | vitest: formatting, gate rules, live SSE reducer, mock client, http client |

Env (root `.env` is read by `next.config.js`; real env vars win): `USE_MOCK` (default `false`),
`NEXT_PUBLIC_API_BASE_URL` (alias `API_BASE_URL`, default `http://localhost:4000`). Both are inlined at build time.

Layout: `src/lib/types.ts` (hand-copied from `docs/API_CONTRACT.md`), `src/lib/api.ts` (facade) choosing
`http-api.ts` (REST + `EventSource`) or `mock-api.ts` (USE_MOCK, replays `stream_replays` honouring `delay_ms`,
filling the gaps between the 5 recorded windows from the stored run's timeline so the chart grows smoothly),
`live.ts` (pure SSE reducer), `store.ts` (zustand), `gate.ts` (mock-only gate re-evaluation).
Mock and simulated numbers are always labelled as synthetic (mode banner + `simulated` chips).
