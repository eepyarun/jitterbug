# Hackathon Hierarchy

## Source of Truth

- Features: `docs/SPEC.md`
- APIs and schemas: `docs/API_CONTRACT.md`

## Strict File Ownership

Agents must NEVER create, edit, or delete files outside their assigned directory.

## No Silent Schema Changes

Any needed endpoint/payload change must be logged in `docs/CHANGES.md` and flagged to the Boss.

## Single-Command Boot

Keep the app runnable via one command (`npm run dev` or `docker-compose up`).

## Demo Resilience

Frontend must support `USE_MOCK=true` reading from `docs/MOCK_DATA.json` so the live pitch works offline.
