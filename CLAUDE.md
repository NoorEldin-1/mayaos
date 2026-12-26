# Two domains, one app: always build for both

One Laravel app in `public_html/` (one codebase, one database `kham_db`, one build) is served on **two hosts**:

| Host | Front controller | Session cookie |
|---|---|---|
| `kha-marketing.maya-os.com` (= `APP_URL`) | `public_html/public/index.php` | `kha-marketing-session` |
| `maya-os.com` | `maya-apex/index.php` | `__Host-kha_apex_session` |

Sessions are separate per host, so an OAuth flow must start and end on the **same** host. For each request, `maya-apex/index.php` sets `app.url` to `https://maya-os.com`. It also rewrites every `services.*.redirect` that starts with `APP_URL`. A connect or sign-in started on maya-os.com therefore comes back to maya-os.com.

**Every integration or social login you add or change must work on both hosts.**

## Rules for OAuth integrations and social logins

1. **Build callback URLs from `config('app.url')` when they're used**, e.g. `config('app.url').'/integrations/callback/<identifier>'`, as the existing `callbackUrl()` methods do. Never hard-code a host. Never read `env('APP_URL')` in app code, because the config is cached.
2. **In `config/services.php`, put the Socialite callback under the key `redirect`**, as `env('APP_URL').'/api/auth/social/<provider>/callback'`. maya-apex only rewrites keys named `redirect`. Under any other name (`callback`, `redirect_uri`...), maya-os.com would send users back to kha-marketing.
3. **Put OAuth connect and callback routes in `routes/web.php`**, or give them the `web` middleware. The flow needs the session for state, PKCE and the logged-in user.
4. **Register both callback URLs in the provider's developer portal.** Keep the existing ones and add the new ones. Do this for every app version that's in use (e.g. TikTok Sandbox **and** Production):
   - `https://kha-marketing.maya-os.com/<callback path>`
   - `https://maya-os.com/<callback path>`

   Always end your work by giving the user **both** URLs to register, per app.
5. **Never redirect an OAuth flow from one host to the other.** The old handoff rules in `/usr/local/lsws/conf/vhosts/maya-os.com/vhost.conf` (lines 75–78) were removed on purpose on 2026-12-13. Don't add them back.

## Things that stay on kha-marketing only (single URL is correct)

- **Media URLs that platforms fetch** (`Storage::disk('public')->url()` → `https://kha-marketing.maya-os.com/storage/...`). TikTok and others only pull from verified domains.
- **Webhooks and server-to-server callbacks:** data-deletion callbacks, Paymob/Stripe webhooks, WhatsApp webhooks. They don't use the session; register them once.

## Working on this server

- PHP CLI: use `/usr/local/lsws/lsphp85/bin/php` (plain `php` is 8.0 and the app needs ≥ 8.2). `php -l` segfaults unless you add `-n`.
- After any change under `config/` or `.env`, run `/usr/local/lsws/lsphp85/bin/php artisan config:cache` from `public_html/`. The config is cached.
- Don't run `artisan tinker` with a script file: it opens an interactive prompt and hangs. Write a plain PHP script that boots the console kernel instead.
- Don't edit `maya-apex/` (maya-os.com's landing page and front controller) unless asked. It is that site's **web root**: never put notes, backups or secrets there.
- Production is live for both hosts: back up a file before editing it.

## How to check both hosts

- **Social login:** `curl -sI https://<host>/api/auth/social/<provider>` should give a `Location` with `redirect_uri=https://<same host>/...` on each host.
- **Integrations:** call the provider's `redirectUrl()` from a script, bootstrapped once through `maya-apex/index.php` with `HTTP_HOST=maya-os.com` and once normally. `redirect_uri` must match the host each time.
- Then ask the user to test the real connect in the browser **on both domains**.
