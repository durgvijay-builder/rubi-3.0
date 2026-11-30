# Notes

## Brief discrepancies

None found in Phase 0 code paths. Line numbers in the brief matched the base commit `8027934`.

## Gate limitations (Phase 0 / Phase 1)

- `pnpm install --frozen-lockfile`, `prisma generate`, `pnpm build`, `pnpm typecheck`, and `pnpm test` all passed on this machine (Phase 1: shared 38, server 7, client 4).
- **Docker is not installed** on this Windows host (`docker` not on PATH; Docker Desktop not present under Program Files). The compose healthcheck / `HOME_OK` / `KEYLESS_OK` portion of the gate could not be run here.
- Dockerfile CMD and compose healthcheck match the brief exactly. Runner paths verified locally: `apps/server/node_modules/.bin/prisma`, `apps/server/prisma/schema.prisma`, `apps/server/dist/seed.js`, `apps/server/dist/index.js`.
