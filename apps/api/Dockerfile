# syntax=docker/dockerfile:1
# Build context: repository root (see docker-compose.yml).

FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# 1. Keep only the files the API and its workspace dependencies need.
#    out/json has just the package.json files, so the install layer below stays cached
#    until dependencies change, not on every source edit.
FROM base AS prune
COPY . .
RUN pnpm dlx turbo@2.11.14 prune @bookeasy/api --docker

# 2. Install, build, then copy out a production-only node_modules.
FROM base AS build
COPY --from=prune /app/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=prune /app/out/full/ .
# turbo prune copies only packages and root manifests; packages extend this shared config.
COPY --from=prune /app/tsconfig.base.json ./
RUN pnpm turbo run build --filter=@bookeasy/api
RUN pnpm --filter=@bookeasy/api deploy --prod --legacy /prod/api

# 3. Small runtime image, non-root user.
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /prod/api .
USER node
EXPOSE 4000
# Apply pending migrations, then start. Fine for one instance; with several replicas
# migrations should run once as a separate release step.
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && node dist/main.js"]
