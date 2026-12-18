#!/usr/bin/env bash
#
# Starts BookEasy locally, keeping all your data.
#
#   ./run.sh          (re)start web, API and payments sandbox with your existing data (Ctrl+C to stop)
#   ./run.sh --reset  wipe the local database, reload the demo data, then start
#
# A normal run stops any running app servers, starts Postgres/Redis/Mailpit, applies new
# migrations (if the code has any; existing data is kept) and starts web + API. The demo data
# is loaded only if the database is empty. Your code and git history are never touched.

set -euo pipefail
cd "$(dirname "$0")"

RESET=false
[[ "${1:-}" == "--reset" ]] && RESET=true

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
elif ! grep -q '^STRIPE_' .env; then
  # .env files made before billing existed: add the payments sandbox settings.
  step "Adding the billing settings (payments sandbox) to .env"
  sed -n '/^# --- Billing/,/^FREE_PLAN_MONTHLY_BOOKINGS/p' .env.example | { echo; cat; } >> .env
fi

step "Stopping anything running on the app ports (3000 web, 4000 API, 8026 payments sandbox)"
for port in 3000 4000 8026; do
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

if $RESET; then
  step "Wiping the development database and re-applying all migrations"
  pnpm --filter @bookeasy/api exec prisma migrate reset --force
  step "Loading the demo data"
  pnpm --filter @bookeasy/api db:seed
  step "Emptying Redis, the Mailpit inbox and the payments sandbox"
  docker compose exec -T redis redis-cli FLUSHALL >/dev/null
  curl -fsS -X DELETE http://localhost:8025/api/v1/messages >/dev/null || echo "  (Mailpit inbox not reachable; skipped)"
  rm -f apps/pay-sandbox/.data/state.json
else
  step "Applying new database migrations, if any (your data is kept)"
  pnpm --filter @bookeasy/api db:deploy
  businesses=$(docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select count(*) from businesses"' | tr -d '[:space:]')
  if [[ "$businesses" == "0" ]]; then
    step "The database is empty: loading the demo data"
    pnpm --filter @bookeasy/api db:seed
  fi
fi

# TEMP(test-accounts): quick blank-password logins for testing; remove with the seed script.
step "Creating the test accounts, if missing (b1, b2 and their staff)"
if $RESET; then
  pnpm --filter @bookeasy/api db:test-accounts --reset
else
  pnpm --filter @bookeasy/api db:test-accounts
fi

cat <<'EOF'

  Owner login   demo@bookeasy.app  / demo-password  (Glow Salon & Spa + Fade & Co Barbers)
  Staff login   hamza@bookeasy.app / demo-password
  Test logins   b1, b1_s1, b1_s2, b2, b2_s1, b2_s2  (blank password; temporary)

  Web           http://localhost:3000
  Booking page  http://localhost:3000/b/glow-salon
  API docs      http://localhost:4000/api/docs
  Email inbox   http://localhost:8025
  Payments      http://localhost:8026   (simulated Stripe; test card 4242 4242 4242 4242)

Start over with fresh demo data at any time: ./run.sh --reset
EOF

step "Starting web, API and the payments sandbox in watch mode (Ctrl+C to stop)"
exec pnpm dev
