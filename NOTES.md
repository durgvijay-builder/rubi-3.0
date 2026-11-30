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

## Gate results (Phase 4)

- `pnpm build`, `pnpm typecheck`, and `pnpm test` passed (shared 59, server 14, client 5).
- A11y: mic labels, Review/Summary focus, tour trap, dialog `onCloseAutoFocus`, landmarks, accent contrast, Alt+M / Alt+Enter.
- Local models: `ollamaBaseUrl()`, graceful unreachable LLM → 200 + message, `/models/use` 409 on lastError, status Not connected/Not reachable, docs split Docker/Windows/macOS.

## Final checklist (evidence)

- Public repo: `"private": false` from GitHub API.
- One command: `docker compose up --build -d` → db + app both **healthy**; no `.env`.
- Home on :3000: `HOME_OK`; `/api/health` ok.
- Missing key: `POST /api/models/use` groq → 400 + exact `MISSING_KEY_MESSAGE`.
- `.env.example` documents `OLLAMA_BASE_URL`; `git grep` for live key patterns empty; no CONTRIBUTORS; Co-authored-by stripped.
- `git diff 8027934..HEAD -- apps/server/prisma` empty.
- Sample understand: New/Moved/Removed cards + totals; Reminder card; clash `conflictCount: 2`; keyless active browser-speech + Rules.
- Tests: shared 59, server 14, client 5.
- axe (per-route, matching ChromeDriver 158): 0 violations on `/`, `/tasks`, `/models`, `/settings`. Multi-URL axe in one session can open the first-launch tour overlay and false-flag contrast — run pages separately or dismiss the tour first.
- Host env may inject optional cloud keys into Compose (`OPENROUTER_API_KEY` observed on this machine); active defaults remain keyless.
