# syntax=docker/dockerfile:1
# Build context: repository root (see docker-compose.yml).

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app

FROM base AS prune
COPY . .
RUN pnpm dlx turbo@2.11.14 prune @bookeasy/web --docker

FROM base AS build
COPY --from=prune /app/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=prune /app/out/full/ .
# turbo prune copies only packages and root manifests; packages extend this shared config.
COPY --from=prune /app/tsconfig.base.json ./
# Rewrites are resolved at build time, so the API address must be known here.
ARG API_INTERNAL_URL=http://localhost:4000
ENV API_INTERNAL_URL=$API_INTERNAL_URL
RUN pnpm turbo run build --filter=@bookeasy/web

# "standalone" output contains a minimal server.js plus only the node_modules it needs.
FROM node:24-alpine AS runtime
# Server components also call the API at request time (e.g. the public booking page), so the
# address is needed at runtime too. ARGs don't cross stages; declare it again.
ARG API_INTERNAL_URL=http://localhost:4000
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    API_INTERNAL_URL=$API_INTERNAL_URL
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
