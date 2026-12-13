# Smart Uploader environment variables

Set these only in the private Render service environment. Never commit values or send tokens in chat.

Required for both services:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only; never expose in browser code)

Telegram service:
- `TELEGRAM_BOT_TOKEN` — token from BotFather; store privately in Render.
- `TELEGRAM_ADMIN_IDS` — comma-separated numeric Telegram user IDs allowed to control the bot.

Worker:
- `UPLOADER_POLL_MS` — queue polling interval; defaults to 15000.
- `UPLOADER_BATCH_SIZE` — maximum automatic episode candidates per job; defaults to 500 and is capped at 500.

Use two separate Render Background Worker services from this repository/branch:
- Telegram worker start command: `npm run bot`
- Queue worker start command: `npm run uploader-worker`

## Provider and URL safety

- `bot/provider-registry.js` requires explicit permission confirmation and exact hostname allowlists.
- `bot/url-safety.js` rejects non-HTTPS, local, private, and reserved destinations.
- Manual URLs are stored as review candidates only; they are not fetched by the worker.
- AniEmbed is enabled by the migration for candidate generation. AniList metadata is used to resolve titles and episode counts; generated embed URLs are not checked for playback availability.
- AnimeHD remains registered but disabled because no documented public integration contract was found during implementation. Add its adapter only when supported provider integration details are available.

## Current worker behavior

- Claims queued jobs and runs AniEmbed title discovery for automatic/both modes.
- Exact title matches generate up to 500 numbered embed candidates. Ambiguous or missing matches are saved in job options for admin selection.
- Season-only jobs are not expanded yet because season-to-episode mapping is not implemented.
- Manual and both modes add the supplied URL as an unmapped review candidate; an admin must assign its episode.
- Every candidate remains pending review. This worker does not publish to the live Animexd catalogue.
- The queue worker and Telegram bot must be deployed as separate Render Background Workers from the feature branch. Do not deploy this branch to the live website.

## Telegram commands

- `/newjob Anime Name` — full anime, automatic provider discovery.
- `/newseason 2 Anime Name` — season job; season mapping is pending.
- `/manual Anime Name | https://approved-host/path` — manual URL candidate.
- `/both Anime Name | https://approved-host/path` — automatic discovery plus manual candidate.
- `/providers`, `/status`, `/review JOB_ID`, `/approve CANDIDATE_ID`, `/reject CANDIDATE_ID`, `/pause`, `/resume`, `/cancel`, `/myid`.

## Private web approval dashboard

- The existing private admin page adds a Smart Uploader Approval Queue panel after login.
- It lists recent jobs, then shows up to 100 pending candidates for the selected job.
- Admins can open each HTTPS source in a new tab and mark candidates approved or rejected.
- Approval is a review decision only; no candidate is inserted into the public `episodes` table or published by this dashboard.
- The dashboard APIs are protected by the existing admin session and use the server-side Supabase service-role key. Never expose that key in browser code.

Apply `supabase/migrations/20261212_create_smart_uploader.sql` in Supabase SQL Editor before running either worker. Keep all credentials private in Render environment variables.
