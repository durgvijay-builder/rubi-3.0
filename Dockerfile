# Multi-stage Dockerfile for R.U.B.I. 3.0 (Single-port Express + React SPA on port 3000)
FROM node:20-alpine AS builder

RUN apk add --no-cache openssl
RUN corepack enable && corepack prepare pnpm@12.15.0 --activate
WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY apps/client/package.json ./apps/client/

RUN pnpm install --frozen-lockfile

COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/client ./apps/client
COPY apps/server ./apps/server

RUN pnpm build

FROM node:20-alpine AS runner
RUN apk add --no-cache openssl tzdata
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV TZ=Asia/Kolkata
ENV DEFAULT_TIMEZONE=Asia/Kolkata
# One-click downloads. Compose mounts a named volume here.
ENV RUBI_MODELS_DIR=/app/data/models

COPY --from=builder /app /app

EXPOSE 3000

WORKDIR /app/apps/server
CMD ["sh", "-c", "./node_modules/.bin/prisma db push --skip-generate && node dist/seed.js && node dist/index.js"]
