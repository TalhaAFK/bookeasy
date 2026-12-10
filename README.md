# BookEasy

Appointment booking SaaS for small businesses in Pakistan (clinics, salons, tutors):
each business gets a public booking page, a slot engine that prevents double bookings,
an owner dashboard, email reminders, subscription plans and an AI booking assistant.

> Work in progress — see [docs/plan.md](docs/plan.md) for the architecture and milestone plan,
> and [docs/adr/](docs/adr/) for the decisions behind it.

## Tech stack

| Layer    | Choice                                                                        |
| -------- | ----------------------------------------------------------------------------- |
| Monorepo | pnpm workspaces + Turborepo (`apps/web`, `apps/api`, `packages/shared`)       |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, shadcn/ui      |
| Backend  | NestJS 12, REST + OpenAPI (Swagger), Zod validation, pino logging             |
| Data     | PostgreSQL 18 + Prisma 7, Redis 8 (+ BullMQ from M5)                          |
| Quality  | ESLint, Prettier, Jest, Playwright (M3), Conventional Commits, GitHub Actions |
| Infra    | Docker / docker-compose; Vercel (web) + Render (API)                          |

## Run locally

Prerequisites: Node 24 (`nvm install`), pnpm (`corepack enable`), Docker.

```bash
cp .env.example .env
pnpm install

# Option A — everything in containers
docker compose up --build            # web http://localhost:3000 · api http://localhost:4000

# Option B — infrastructure in Docker, apps on the host with hot reload
docker compose up -d db redis mailpit
pnpm dev
```

Useful URLs: API docs <http://localhost:4000/api/docs> · health <http://localhost:4000/health/ready>
· email inbox (Mailpit) <http://localhost:8025>

## Scripts

| Command                        | What it does                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `pnpm dev`                     | Run web + API in watch mode                                                     |
| `pnpm build`                   | Build every package (Turborepo, cached)                                         |
| `pnpm lint` / `pnpm typecheck` | ESLint / TypeScript across the repo                                             |
| `pnpm test`                    | Unit tests                                                                      |
| `pnpm test:integration`        | API tests against real Postgres + Redis (needs `docker compose up -d db redis`) |
| `pnpm format`                  | Prettier                                                                        |
