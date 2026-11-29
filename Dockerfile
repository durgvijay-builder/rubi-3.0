# Multi-stage Dockerfile for R.U.B.I. 3.0 (Single-port Express + React SPA on port 3000)
FROM node:20-alpine AS builder

RUN corepack enable && corepack prepare pnpm@9.12.3 --activate
WORKDIR /app

# Copy workspace configuration and package manifests
COPY pnpm-workspace.yaml package.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/server/package.json ./apps/server/
COPY apps/client/package.json ./apps/client/

# Install dependencies
RUN pnpm install

# Copy full source
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/client ./apps/client
COPY apps/server ./apps/server

# Build shared package, Vite client, and Express server
RUN pnpm build

# Production runtime stage
FROM node:20-alpine AS runner
RUN corepack enable && corepack prepare pnpm@9.12.3 --activate
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV DEFAULT_TIMEZONE=Asia/Kolkata

COPY --from=builder /app /app

EXPOSE 3000

CMD ["node", "apps/server/dist/index.js"]
