# Kha Marketing — Production Deployment Guide

This document covers a fresh production deploy on any Linux VPS (Hetzner, DigitalOcean, AWS Lightsail) using Docker + Caddy.

## Prerequisites

- Linux server (Ubuntu 22.04+ / Debian 12+ / Rocky 9)
- Docker 24+ and Docker Compose v2 (`docker compose`, not `docker-compose`)
- A domain pointed to the server's public IP (`A` record)
- SMTP-capable email provider account (Resend recommended; ships with composer.json)
- ~2GB RAM minimum (4GB+ recommended for AI workloads)

## First-time setup

```bash
# 1. Clone the repo on the server
git clone <your-fork-url> khamarketing
cd khamarketing

# 2. Generate secrets
cp .env.production.example .env.production

# Generate keys
docker run --rm -v "$(pwd):/app" -w /app php:8.3-cli sh -c \
  "composer install --no-dev --quiet && php artisan key:generate --show" \
  >> .env.production.tmp
# Copy APP_KEY value into .env.production manually.
openssl rand -hex 16              # → INTEGRATION_TOKEN_ENCRYPTION_KEY
openssl rand -base64 32           # → REVERB_APP_SECRET
echo "khamarketing-prod-$(openssl rand -hex 4)" # → REVERB_APP_KEY

# 3. Fill ALL secrets in .env.production:
#    - APP_URL (https://...)
#    - DB_PASSWORD
#    - APP_KEY, INTEGRATION_TOKEN_ENCRYPTION_KEY
#    - REVERB_APP_ID, REVERB_APP_KEY, REVERB_APP_SECRET
#    - RESEND_API_KEY
#    - OPENAI_API_KEY
#    - GOOGLE_*, TWITTER_*, FACEBOOK_*, LINKEDIN_*, ... etc.
#    - Optional: SLACK_*, SENTRY_LARAVEL_DSN

# 4. Open firewall for HTTPS only
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable

# 5. First deploy
chmod +x deploy.sh
./deploy.sh

# 6. Create your first superadmin
docker compose exec app php artisan tinker --execute='
    $u = \App\Models\User::create([
        "email"        => "you@example.com",
        "password"     => bcrypt("CHANGE_ME_LATER"),
        "name"         => "Admin",
        "isSuperAdmin" => true,
    ]);
    echo "Created user: " . $u->id;
'
```

## Subsequent deploys

```bash
./deploy.sh
```

The script:
- pulls latest code
- rebuilds the app image
- starts/restarts containers
- waits for MySQL to be healthy
- runs migrations (`--force`)
- caches config/routes/views/events
- restarts queue workers

## DNS records

Point these to your server's IP:
```
A     kha-marketing.maya-os.com         <IP>
A     reverb.kha-marketing.maya-os.com  <IP>
```

Caddy auto-provisions TLS certificates from Let's Encrypt on first request — no manual step needed. Both subdomains will work over HTTPS within ~30 seconds of first request.

## OAuth callback URLs (update in each provider's console)

| Provider  | Callback URL                                                |
|-----------|-------------------------------------------------------------|
| Google    | `https://kha-marketing.maya-os.com/api/auth/social/google/callback` |
| GitHub    | `https://kha-marketing.maya-os.com/api/auth/social/github/callback` |
| Twitter   | `https://kha-marketing.maya-os.com/api/integrations/twitter/callback` |
| Facebook  | `https://kha-marketing.maya-os.com/api/integrations/facebook/callback` |
| LinkedIn  | `https://kha-marketing.maya-os.com/api/integrations/linkedin/callback` |
| TikTok    | `https://kha-marketing.maya-os.com/api/integrations/tiktok/callback` |
| Reddit    | `https://kha-marketing.maya-os.com/api/integrations/reddit/callback` |
| Pinterest | `https://kha-marketing.maya-os.com/api/integrations/pinterest/callback` |
| Threads   | `https://kha-marketing.maya-os.com/api/integrations/threads/callback` |
| YouTube   | `https://kha-marketing.maya-os.com/api/integrations/youtube/callback` |

(Bluesky uses app passwords — no OAuth callback.)

## Email setup (Resend)

1. Create a Resend account → https://resend.com
2. Add and verify your domain (DKIM + SPF DNS records).
3. Create an API key → paste into `RESEND_API_KEY` in `.env.production`.
4. Set `MAIL_FROM_ADDRESS=no-reply@yourdomain.com` (must be the verified domain).

## Monitoring

### Sentry (optional, recommended)
```bash
docker compose exec app composer require sentry/sentry-laravel
```
Set `SENTRY_LARAVEL_DSN` in `.env.production` and redeploy.

### Uptime
External monitor (UptimeRobot, Better Stack, Uptime Kuma) — point at `https://kha-marketing.maya-os.com/up` (Laravel health endpoint, returns 200 when app is healthy).

### Logs
```bash
docker compose logs -f app        # PHP-FPM + Laravel
docker compose logs -f queue      # Background jobs
docker compose logs -f reverb     # WebSocket connections
docker compose logs -f scheduler  # Cron output
```

## Backups

```bash
# Database (daily cron)
docker compose exec -T mysql mysqldump -u root -p"$DB_PASSWORD" khamarketing | gzip > backups/db-$(date +%F).sql.gz

# Media — point S3 bucket lifecycle policy at 30-day retention
```

Recommended: add Spatie's backup package later (`composer require spatie/laravel-backup`).

## Rollback

```bash
git log --oneline -5                    # find the previous-known-good commit
git checkout <sha>
./deploy.sh                             # redeploy that revision

# If migrations were applied that need rollback:
docker compose exec app php artisan migrate:rollback --step=1
```

## Pre-launch checklist

- [ ] `.env.production` filled and committed-out-of-repo (NEVER commit it)
- [ ] `APP_DEBUG=false`
- [ ] `APP_KEY` is set (32+ chars)
- [ ] `INTEGRATION_TOKEN_ENCRYPTION_KEY` is set and matches the value used to encrypt existing tokens (if migrating data)
- [ ] DNS records propagated (`dig +short kha-marketing.maya-os.com`)
- [ ] First superadmin user created
- [ ] OAuth callback URLs updated in each provider console
- [ ] Resend domain verified (DKIM + SPF green)
- [ ] Test login + register from a browser
- [ ] Test connecting one OAuth integration (e.g. Twitter)
- [ ] Test scheduling and publishing a post
- [ ] Test that bell notification fires on publish
- [ ] Test that failure email fires (`docker compose exec app php artisan khamarketing:simulate fail`)
- [ ] Sentry receiving events
- [ ] External uptime monitor green
- [ ] Backup cron configured
