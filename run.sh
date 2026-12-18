#!/usr/bin/env bash
#
# Starts BookEasy locally, keeping all your data.
#
#   ./run.sh          (re)start web, API and payments sandbox with your existing data (Ctrl+C to stop)
#   ./run.sh --reset  wipe the local database, reload the demo data, then start
#   --no-browser      don't open the browser (it opens by default once everything is up)
#
# A normal run stops any running app servers, starts Postgres/Redis/Mailpit, applies new
# migrations (if the code has any; existing data is kept) and starts web + API. The demo data
# is loaded only if the database is empty. Your code and git history are never touched.

set -euo pipefail
cd "$(dirname "$0")"

RESET=false
OPEN_BROWSER=true
for arg in "$@"; do
  case "$arg" in
    --reset) RESET=true ;;
    --no-browser) OPEN_BROWSER=false ;;
    *)
      echo "Unknown option: $arg (use --reset and/or --no-browser)" >&2
      exit 1
      ;;
  esac
done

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

# Every page of the local app, one tab each.
APP_URLS=(
  http://localhost:3000             # the app
  http://localhost:4000/api/docs    # API docs (Swagger)
  http://localhost:8025             # email inbox (Mailpit)
  http://localhost:8026             # payments sandbox
)

# Waits (in the background) until the app answers, then opens one new browser window with a
# tab per page. The browser is detached, so it stays open after Ctrl+C here.
open_browser_when_ready() {
  local deadline=$((SECONDS + 300))
  for url in http://localhost:3000 http://localhost:4000/health/ready http://localhost:8026/sandbox/version; do
    until curl -fsS -o /dev/null --max-time 5 "$url"; do
      ((SECONDS > deadline)) && { echo "  (the app didn't come up in 5 minutes; not opening the browser)"; return; }
      sleep 2
    done
  done
  printf '\n\033[1;34m==> %s\033[0m\n' "Opening the app in a new browser window"
  local browser
  for browser in google-chrome google-chrome-stable chromium chromium-browser microsoft-edge brave-browser; do
    if command -v "$browser" >/dev/null; then
      setsid "$browser" --new-window "${APP_URLS[@]}" >/dev/null 2>&1 &
      return
    fi
  done
  if command -v firefox >/dev/null; then
    # One window first, then the other pages as tabs in it (a single call can race on startup).
    setsid firefox --new-window "${APP_URLS[0]}" >/dev/null 2>&1 &
    sleep 3
    local tabs=()
    for url in "${APP_URLS[@]:1}"; do tabs+=(--new-tab "$url"); done
    setsid firefox "${tabs[@]}" >/dev/null 2>&1 &
  elif command -v xdg-open >/dev/null; then
    for url in "${APP_URLS[@]}"; do setsid xdg-open "$url" >/dev/null 2>&1 & sleep 1; done
  else
    echo "  (no browser found; open the URLs above yourself)"
  fi
}

# Only with a desktop session (not over SSH or in CI).
if $OPEN_BROWSER && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
  open_browser_when_ready &
fi

# TEMP(test-accounts): once the payments sandbox answers, give the test businesses a working
# payment account so their booking pages offer "Pay now by card" (skipped if already done).
connect_test_payments_when_ready() {
  local deadline=$((SECONDS + 300))
  until curl -fsS -o /dev/null --max-time 5 http://localhost:8026/sandbox/version; do
    ((SECONDS > deadline)) && return
    sleep 2
  done
  pnpm --silent --filter @bookeasy/api db:test-accounts --payments 2>&1 | grep -v '^\$' || true
}
connect_test_payments_when_ready &

step "Starting web, API and the payments sandbox in watch mode (Ctrl+C to stop)"
exec pnpm dev
