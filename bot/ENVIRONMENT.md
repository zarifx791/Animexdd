# Smart Uploader environment variables

Set secrets only in Render's private environment. Never commit values or send tokens in chat.

## SQLite Smart Uploader

The Telegram bot, discovery worker, and private approval dashboard now use local SQLite; they no longer require Supabase credentials for uploader jobs, candidates, providers, or audit events.

- Dependency: `better-sqlite3`.
- `UPLOADER_SQLITE_PATH` — database file path; defaults to `./data/animexd-uploader.sqlite`.
- `UPLOADER_POLL_MS` — queue polling interval; defaults to 15000.
- `UPLOADER_BATCH_SIZE` — maximum automatic episode candidates per job; defaults to 500 and is capped at 500.
- `TELEGRAM_BOT_TOKEN` — BotFather token; store privately in Render.
- `TELEGRAM_ADMIN_IDS` — comma-separated numeric Telegram user IDs allowed to control the bot.
- `RUN_UPLOADER_BOT=true` — starts Telegram polling as a child process of the web service.
- `RUN_UPLOADER_WORKER=true` — starts the discovery worker as a child process of the web service.

**Render deployment topology:** SQLite is a local file and cannot be shared between separate Render services. Run the website, Telegram child process, and queue worker on the same single Render Web Service, attach one Persistent Disk, and set `UPLOADER_SQLITE_PATH=/var/data/animexd-uploader.sqlite`. Keep the service at one instance unless you migrate to a shared database. Do not create separate Render Background Worker services for this SQLite setup.

The existing Animexd website still uses Supabase for its current anime catalogue, episode/media storage, and other website data. This change removes Supabase only from the Smart Uploader queue database; it does not migrate the website's main content or storage.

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
- Run the website, Telegram bot, worker, and approval dashboard on the same single Render Web Service so they share one SQLite file. Enable `RUN_UPLOADER_BOT=true` and `RUN_UPLOADER_WORKER=true`, attach a Persistent Disk, and set `UPLOADER_SQLITE_PATH=/var/data/animexd-uploader.sqlite`. Do not deploy this feature branch to the live website until reviewed and approved.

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
- The dashboard APIs are protected by the existing admin session and read/write the same local SQLite database as the Telegram bot and worker. The main Animexd catalogue and media storage still use the existing Supabase connection; only the Smart Uploader queue database is SQLite.

Do not apply the old Smart Uploader Supabase migration for this SQLite setup. The SQLite schema and initial provider records are created automatically when the server, bot, or worker first starts. Keep all credentials private in Render environment variables.
