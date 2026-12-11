#!/usr/bin/env bash
#
# Resets BookEasy to its initial state and starts it.
#
#   ./run.sh            reset everything, then start web + API (Ctrl+C to stop)
#   ./run.sh --no-start reset everything, don't start the apps
#
# "Reset" means: stop running app servers, start Postgres/Redis/Mailpit, wipe the development
# database and re-create it from the migrations, load the demo data, empty Redis and the
# Mailpit inbox. Your code and git history are never touched.

set -euo pipefail
cd "$(dirname "$0")"

START=true
[[ "${1:-}" == "--no-start" ]] && START=false

step() { printf '\n\033[1;34m==> %s\033[0m\n' "$1"; }

# Node and pnpm, as pinned in .nvmrc and package.json.
if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
  # shellcheck disable=SC1091
  source "$HOME/.nvm/nvm.sh" >/dev/null
  nvm use >/dev/null 2>&1 || nvm install >/dev/null
fi
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

if [[ ! -f .env ]]; then
  step "Creating .env from .env.example"
  cp .env.example .env
fi

step "Stopping anything running on the app ports (3000 web, 4000 API)"
for port in 3000 4000; do
  pids=$(ss -ltnpH "sport = :$port" 2>/dev/null | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u || true)
  if [[ -n "$pids" ]]; then
    echo "  port $port: stopping process $pids"
    kill $pids 2>/dev/null || true
  fi
done

step "Starting Postgres, Redis and Mailpit"
docker compose up -d --wait db redis mailpit

step "Installing dependencies (quick if nothing changed)"
pnpm install --frozen-lockfile

step "Wiping the development database and re-applying all migrations"
pnpm --filter @bookeasy/api exec prisma migrate reset --force

step "Loading the demo data"
pnpm --filter @bookeasy/api db:seed

step "Emptying Redis and the Mailpit inbox"
docker compose exec -T redis redis-cli FLUSHALL >/dev/null
curl -fsS -X DELETE http://localhost:8025/api/v1/messages >/dev/null || echo "  (Mailpit inbox not reachable; skipped)"

cat <<'EOF'

BookEasy is back to its initial state.

  Owner login   demo@bookeasy.app  / demo-password  (Glow Salon & Spa + Fade & Co Barbers)
  Staff login   hamza@bookeasy.app / demo-password

  Web           http://localhost:3000
  Booking page  http://localhost:3000/b/glow-salon
  API docs      http://localhost:4000/api/docs
  Email inbox   http://localhost:8025

If you were logged in, log in again: the reset signed everyone out.
EOF

if $START; then
  step "Starting web + API in watch mode (Ctrl+C to stop)"
  exec pnpm dev
fi
