# Notes

## Unseen baseline (before)

Branch `hinglish-pipeline` tip after Phase 0 fixtures. Pipeline:
`cleanTranscript` → `extractProposedChangesWithRules` → `limitEffortToSpokenWords` →
`groundProposedChanges` → `applySpokenReminders` → `annotateConflicts`.
`UNSEEN_REF = 2026-12-01T09:00:00+05:30`, four mock tasks.

| # | Result (honest) | vs expected |
|---|---|---|
| 1 | add "Physics revision" Wed 2 Dec 19:00 | OK title+time |
| 2 | no cards | FAIL (Devanagari DBMS) |
| 3 | remind Lab record offset 60 only | PARTIAL (Gym shift missing) |
| 4 | add "Teen baje Rahul call" Wed 09:00 | FAIL title+time; no Market |
| 5 | add "Room saaf" Sun 09:00 + Sat 21:00 remind | PARTIAL title; reminder OK |
| 6 | add "Basically I need to finish OS notes" + Gym→20:00 | PARTIAL junk title; Gym OK |
| 7 | no cards (cmd none) | FAIL (should complete DBMS) |
| 8 | Lab record priority high | OK |
| 9 | add "Mujhe" Wed 08:00 remind | FAIL junk title |
| 10 | next_task(t1) Lab record | OK |
| 11 | Gym → Tue 20:00 | OK |
| 12 | one card "Python practice aur hi DSA practice" | FAIL (need two + clash) |
| 13 | no cards | FAIL |
| 14 | update ML test prep (not delete + Project report) | FAIL |
| 15 | no cards | FAIL (Devanagari yoga) |

Fully correct: #1 (title+schedule), #8, #10, #11. Better than `main` 8027934 on #1/#8/#11; still fails Devanagari (#2,#15) and multi-intent (#3,#4,#12,#14).

## Unseen after

After Phase B (Rules pipeline). Same reference `UNSEEN_REF = 2026-12-01T09:00:00+05:30` and the same four mock tasks. Evidence: `packages/shared/src/unseen.test.ts` (17 tests) inside shared 87, all passing on `hinglish-pipeline`.

| # | Result | vs expected |
|---|---|---|
| 1 | add "Physics revision" Wed 2 Dec 19:00 | PASS |
| 2 | DBMS assignment (t2) moved to Thu 3 Dec 17:00; no new card | PASS |
| 3 | Gym → Thu 3 Dec 19:00; Lab record reminder offset 60 | PASS |
| 4 | add Rahul call Wed 2 Dec 15:00; add Market Wed 2 Dec | PASS |
| 5 | add Room Sun 6 Dec; reminder Sat 5 Dec 21:00 | PASS |
| 6 | add OS notes deadline Thu 3 Dec; Gym → Tue 1 Dec 20:00 | PASS |
| 7 | complete DBMS assignment (t2); schedule unchanged | PASS |
| 8 | Lab record priority high | PASS |
| 9 | add Medicine Wed 2 Dec 08:00 with reminder | PASS |
| 10 | 0 cards; next_task → Lab record (t1) | PASS |
| 11 | Gym → Tue 1 Dec 20:00 | PASS |
| 12 | add Python practice + DSA practice Tue 1 Dec 21:00 (clash) | PASS |
| 13 | add Meeting with professor Wed 2 Dec 11:00, effort 30 | PASS |
| 14 | delete ML test preparation (t4) + add Project report Wed 2 Dec | PASS |
| 15 | add Yoga Tue 1 Dec 19:00 (clash with Gym) | PASS |

Junk guards (no task; each card is `unclear` / **Check** only): `okay so um`, `can you`, `haan theek hai`, `matlab woh wala`, `asdf qwer`. All 5 pass.

Pre-Phase-0 gate: `pnpm build`/`typecheck`/`test` green (shared 60, server 14, client 5). Docker `healthy`, KEYLESS_OK (browser-speech + Rules), ATTRIBUTION_CLEAN, branch `hinglish-pipeline` local only.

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

## Final check

Phase D evidence on local `hinglish-pipeline` (tip before this docs commit: `f123be9`). Tests re-run 30 Nov 2026: shared 87, server 16, client 5, all passed. Docker was not started in this phase (`docker` is not on PATH here).

| # | Criterion | Proof |
|---|---|---|
| 1 | Public repo | Unchanged. Owner pushes later. `hinglish-pipeline` has no upstream. `origin` is `https://github.com/durgvijay-builder/rubi-3.0.git` (`origin/main` at `8027934`). No `origin/hinglish-pipeline` and no `origin/final-fixes`. |
| 2 | One command | Not re-run in Phase D. Prior gate in this file: `docker compose up --build -d` with no `.env` → db and app healthy. |
| 3 | Home on :3000, no keys | Not recaptured in Phase D (no new screenshot). Prior gate: `HOME_OK` and `/api/health` ok, with keyless defaults. |
| 4 | Key not set | `POST /api/models/use` and `POST /api/models/connect` return 400 `{ code: "MISSING_KEY", error: "The key is not set. First of all set the key." }` when Groq has no key (`apps/server/src/routes/models.ts`). Server test asserts that exact message on transcribe with no key. |
| 5 | `.env.example` | Placeholders only (`your_*_api_key_here`). `OLLAMA_BASE_URL` and `LOCAL_LLM_URL` are documented. No live key in the example file. |
| 6 | Original code | `git diff --stat 746023f..HEAD`: 32 files, +3539 / −205 (includes this docs commit). |
| 7 | Voice flow + count + total time | Sample sentence still yields New / Moved / Removed plus totals (rules tests). Row 3 is a Gym move plus a Lab record Reminder (offset 60). Row 9 is a Medicine card with a reminder. |
| 8 | Approval gate | Server tests leave `taskRepo.listTasks()` unchanged on understand, preview, and the LLM path (`apps/server/src/app.test.ts`). |
| 9 | Keyless | Fresh store: `browser-speech` In use and `rules` in use (`app.test.ts`). All 15 unseen rows pass in Rules mode (`unseen.test.ts`). |
| 10 | Pages + Hinglish/Hindi | Home, Tasks, Models, Settings, and Review are the app pages. Devanagari rows 2 and 15 pass. Models renders the Hindi/Hinglish badge with `aria-label="Supports Hindi and Hinglish"`. |

Hard rules:

- [x] Nothing was pushed. No PR, no issue. `git status -sb` is `## hinglish-pipeline` with no upstream. `git branch -r` lists no `origin/hinglish-pipeline`.
- [x] `ATTRIBUTION_CLEAN`: commit bodies from `746023f..HEAD` have no Co-authored-by trailer. No CONTRIBUTORS or AUTHORS file. License lines in the docs are third-party model credits.
- [x] No new npm dependencies. `git diff 746023f..HEAD -- package.json pnpm-lock.yaml **/package.json` is empty.
- [x] No Prisma schema diff. `git diff 746023f..HEAD -- apps/server/prisma` is empty.
- [x] Keyless default is unchanged (Browser speech + Rules). Docker one-command was healthy on the prior gate and was not rebuilt in Phase D.
- [x] Old tests stay green. New count: shared 87, server 16, client 5.
