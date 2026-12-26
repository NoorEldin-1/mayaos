# MayaOS

Social media marketing platform with AI: plan, create, schedule and measure posts, answer messages and run ads,
in English and Arabic. Live at https://maya-os.com and https://kha-marketing.maya-os.com (one app, two hosts).

Laravel 12 (PHP 8.2+), React 19 with Inertia, TypeScript, Tailwind 3, Vite.

## Layout (same as on the server)

| Path | What it is |
| --- | --- |
| `public_html/` | The app: backend, frontend, migrations, tests |
| `maya-apex/` | Web root of maya-os.com: landing page (`landing.html`) and its front controller |
| `CLAUDE.md` | Rules for the two hosts, sign-ins and callbacks. Read it before touching an integration |

Inside `public_html/`: `app/Integrations` (social networks), `app/Services` (posts, ads, AI, insights, billing),
`app/Jobs`, `routes/`, `resources/js/Pages` (screens), `resources/js/i18n` (texts), `routes/console.php` (schedule).

The links in `maya-apex/` are symlinks. On Windows they appear as small text files; that is expected.

## Start locally

Needs PHP 8.2+ with the `sodium` extension, Composer and Node 22. In XAMPP, enable `extension=sodium` in `php.ini`.

```bash
cd public_html
composer install
cp .env.example .env
php artisan key:generate
touch database/database.sqlite
php artisan migrate
php artisan storage:link
npm ci
```

Then run `php artisan serve` and `npm run dev` in two terminals, and open http://localhost:8000.
Set `BROADCAST_CONNECTION=log` in `.env` unless you run Reverb.

**Never put the production `.env` or database in a local copy that runs the scheduler or the queue:** it holds real
account connections and would publish real posts.

## Production

- Server folder: `/home/kha-marketing.maya-os.com/` (OpenLiteSpeed, MySQL database `kham_db`).
- A cron entry runs `artisan schedule:run` every minute; it also drives the queue worker.
- The server folder is not a Git checkout. A change here reaches the site only when it is deployed.
- `DEPLOYMENT.md`, `deploy.sh` and `docker-compose.yml` describe a Docker setup that the live site does not use.

The tag `server-2026-12-26` is the code exactly as it ran on that day.
