# Smart Uploader environment variables

The Smart Uploader Telegram bot, discovery worker, and private approval dashboard use the same Supabase project as the Animexd website. No SQLite database or Render Persistent Disk is required for uploader data.

Set secrets only in Render's private environment. Never commit values or send tokens in chat.

- `SUPABASE_URL` — existing Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY` — existing service-role key; keep it private and server-side only.
- `UPLOADER_POLL_MS` — queue polling interval; defaults to 15000.
- `UPLOADER_BATCH_SIZE` — maximum automatic episode candidates per job; defaults to 500 and is capped at 500.
- `TELEGRAM_BOT_TOKEN` — BotFather token; store privately in Render.
- `TELEGRAM_ADMIN_IDS` — comma-separated numeric Telegram user IDs allowed to control the bot.
- `RUN_UPLOADER_BOT=true` — starts Telegram polling as a child process of the web service.
- `RUN_UPLOADER_WORKER=true` — starts the discovery worker as a child process of the web service.
- `UPLOADER_LINK_CHECK_INTERVAL_MS` — scheduled link-check interval; defaults to 3,600,000 ms (one hour), with a one-hour minimum.
- `UPLOADER_LINK_CHECK_BATCH_SIZE` — maximum links checked per scheduled run; defaults to 40 and is capped at 100.

## One-time Supabase setup

1. Open the existing Supabase project used by Animexd.
2. Open SQL Editor.
3. Review and run `supabase/migrations/20261212_create_smart_uploader.sql`.
4. Confirm that the four `uploader_*` tables exist before enabling the bot or worker.

The migration adds uploader tables only; it does not alter existing anime catalogue or episode rows. The service-role key is used only by the backend processes. Do not expose it in browser code.

## Provider and URL safety

- `bot/provider-registry.js` requires explicit permission confirmation and hostname allowlists.
- `bot/url-safety.js` rejects non-HTTPS, local, private, and reserved destinations.
- Manual URLs are stored as review candidates only; they are not fetched by the worker.
- AniEmbed is enabled by the migration for candidate generation. AniList metadata resolves titles and episode counts; generated embed URLs are not checked for playback availability.
- The link checker only probes HTTPS URLs belonging to enabled, permission-confirmed providers. It uses HEAD and a one-byte range fallback, never downloads/re-hosts video, and never solves CAPTCHA, Cloudflare, login, paywall, DRM, or other access challenges.
- Link-check results mean HTTP reachability only, not confirmed playback or distribution rights. HTTP 401/403 is labelled `verification_required`; 429 is `rate_limited`; redirects and temporary failures are not treated as permanent broken links. No episode is auto-deleted or unpublished.
- AnimeHD remains registered but disabled because no documented public integration contract was found during implementation. Add its adapter only when supported provider integration details are available.

## Current worker behavior and limitations

- Claims queued jobs and runs AniEmbed title discovery for automatic/both modes.
- Exact title matches generate up to 500 numbered embed candidates. Ambiguous or missing matches are saved in job options for admin selection.
- Season-only jobs are not expanded yet because season-to-episode mapping is not implemented.
- Manual and both modes add the supplied URL as an unmapped review candidate; an admin must assign its episode.
- Every candidate remains pending review. The current worker does not publish to the live Animexd catalogue.
- The approval dashboard and Telegram commands can approve/reject candidates, but approval is not publishing. A separate publish step must be implemented and tested before approved candidates appear on the website.
- Keep `RUN_UPLOADER_BOT` and `RUN_UPLOADER_WORKER` disabled until the migration has been applied and the new code is reviewed. Do not deploy this feature branch to the live website without approval.

## Telegram commands

- `/newjob Anime Name` — full anime, automatic provider discovery.
- `/newseason 2 Anime Name` — season job; season mapping is pending.
- `/manual Anime Name | https://approved-host/path` — manual URL candidate.
- `/both Anime Name | https://approved-host/path` — automatic discovery plus manual candidate.
- `/providers`, `/status`, `/review JOB_ID`, `/approve CANDIDATE_ID`, `/reject CANDIDATE_ID`, `/checklinks`, `/pause`, `/resume`, `/cancel`, `/myid`.
- `/checklinks` checks up to 30 published links per run. The worker also checks a bounded batch on its schedule and sends Telegram alerts when it finds unavailable, rate-limited, redirected, temporary-error, or verification-required links.

## Private web approval dashboard

- The existing private admin page adds a Smart Uploader Approval Queue panel after login.
- It lists recent jobs, then shows up to 100 pending candidates for the selected job.
- Admins can open each HTTPS source in a new tab and mark candidates approved or rejected.
- Approval is a review decision only; no candidate is inserted into the public `episodes` table or published by this dashboard.
- Dashboard APIs are protected by the existing admin session and use the same Supabase project as the main Animexd catalogue and media storage.
