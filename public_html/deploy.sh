#!/usr/bin/env bash
# Kha Marketing production deploy script. Idempotent — safe to re-run.
# Run on the production host, in the repo root.
set -euo pipefail

cd "$(dirname "$0")"

if [ ! -f .env.production ]; then
    echo "❌ .env.production not found — copy .env.production.example and fill secrets."
    exit 1
fi

echo "→ Pulling latest code…"
git pull --ff-only

echo "→ Building images…"
docker compose build --pull

echo "→ Starting services…"
docker compose up -d

echo "→ Waiting for mysql to be healthy…"
until docker compose exec -T mysql mysqladmin ping --silent >/dev/null 2>&1; do sleep 2; done

echo "→ Running migrations…"
docker compose exec -T app php artisan migrate --force

echo "→ Caching config/routes/views/events…"
docker compose exec -T app php artisan config:cache
docker compose exec -T app php artisan route:cache
docker compose exec -T app php artisan view:cache
docker compose exec -T app php artisan event:cache

echo "→ Restarting queue workers to pick up new code…"
docker compose exec -T app php artisan queue:restart

echo "→ Pruning old images…"
docker image prune -f >/dev/null

echo "✅ Deployed successfully."
echo "   Check: curl -I https://$(grep '^APP_URL' .env.production | cut -d= -f2 | tr -d '\"' | sed 's|https\?://||')/up"
