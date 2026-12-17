# Animexd

A mobile-friendly anime discovery and episode platform built with Node.js, Express, and Supabase. The repository also contains the private admin panel and Telegram Smart Uploader.

## Deploy on Render

- Runtime: Node.js 22
- Build command: `npm install`
- Start command: `npm start`
- The service listens on Render's `PORT` environment variable.

## Required environment variables

Set these in the Render service dashboard:

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ADMIN_PASSWORD`
- `SESSION_SECRET`

Optional Telegram uploader variables:

- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_ADMIN_IDS`
- `RUN_UPLOADER_WORKER`

Never commit passwords, API keys, service-role keys, or bot tokens to this repository. The admin login is disabled until `ADMIN_PASSWORD` is configured in the hosting environment.

## Storage

Episode videos, posters, and screenshots are stored in the Supabase Storage bucket `animexd-media`. Render's local filesystem is not used as permanent media storage.

Only upload or distribute anime videos and other media that you own or have permission to distribute.

## Main project areas

- `public/` — public catalogue, anime detail, movie, and watch pages
- `private-admin.html` — private admin interface
- `server.js` — web server and API
- `bot/` — Telegram Smart Uploader and provider adapters
- `supabase/migrations/` — database migrations
