# Notes

## Brief discrepancies

- Phase 0/1 line numbers matched base commit `8027934`.
- `.dockerignore` previously listed bare `node_modules`, which did not exclude nested package `node_modules` or the 1.5 GB `apps/server/data` model cache. On a machine with a local `pnpm install`, the Docker build overwrote Linux deps with Windows trees and failed. Fixed with `**/node_modules` and `apps/server/data`.

## Gate results (Phase 0 / Phase 1)

- `pnpm install --frozen-lockfile`, `prisma generate`, `pnpm build`, `pnpm typecheck`, and `pnpm test` all passed (Phase 1: shared 38, server 7, client 4).
- Docker Desktop installed via winget (`Docker.DockerDesktop` 4.100.1).
- After the `.dockerignore` fix: `docker compose up --build -d` → app **healthy** within ~20 s; `HOME_OK`; `/api/health` `{"status":"ok",...}`; `KEYLESS_OK`; no `.env`.

## Gate results (Phase 3)

- `pnpm build`, `pnpm typecheck`, and `pnpm test` passed (shared 59, server 12, client 4).
- Collision API: `annotateConflicts` on understand, `POST /api/schedule/check`, batch `keep_both` / `shift_next_free` (409 when stale) / `conflictsKept`.
- Review UI: clash status, Keep both / Move to / Pick another time; Home clash link; Tasks Clash chip.
