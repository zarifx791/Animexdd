# Animexd Smart Uploader Bot — implementation plan

This is a separate, non-deployed implementation track. It must not change the live website until reviewed and explicitly merged/deployed.

## Goals
- Control from a Telegram bot and a web admin dashboard.
- Source modes: automatic discovery from a configured allowlist of authorized providers, manual HTTPS source URL, or both.
- Full-anime and season-scoped jobs.
- Discover episode metadata and embed URLs only; do not download or re-host third-party video.
- Preview/approval mode and auto-publish mode. In auto mode, uncertain, unavailable, duplicate, or unverified episodes go to the approval queue instead of publishing.
- Batch processing with durable progress, pause/resume, retry, deduplication, and an audit report.
- Anime metadata (poster, synopsis, year, genre, language) is optional and must be reviewed when uncertain.

## Existing Animexd integration
The current application is Node.js/Express with Supabase. Existing endpoints include:
- `GET /api/anime`
- `POST /api/admin/anime` (admin session required)
- `GET /api/admin/episodes` (admin session required)
- `POST /api/admin/episodes` (admin session required)
- `PATCH /api/admin/episodes/:id` (admin session required)

The current episode record fields used by the server are:
`id`, `title`, `description`, `series_id`, `video_url`, `video_provider`, `video_mode`, `published`.

## Safety and reliability constraints
- Provider adapters must be explicitly configured and limited to providers for which the site owner has permission to use the embed links.
- Never crawl arbitrary websites or bypass logins, paywalls, DRM, bot protections, or access controls.
- Validate URLs, reject non-HTTPS URLs, prevent private-network/localhost targets (SSRF protection), and only allow expected embed hosts.
- Never expose the Supabase service-role key or Telegram bot token to browser code or chat. Store secrets as hosting environment variables.
- Use an idempotency key for each anime/season/episode/provider combination.
- Auto-publish only when source, episode number, URL, and permission status pass validation; otherwise require approval.
- Keep job state and audit history in Supabase so a restart does not lose progress.
- Rate-limit provider requests and use bounded concurrency.

## Planned implementation phases
1. Add database migration for uploader jobs, discovered episode candidates, provider configuration, and audit events.
2. Build a worker/API service with durable queue operations and provider adapter interface.
3. Add Telegram commands and admin dashboard controls.
4. Connect the worker to the existing authenticated Animexd admin API or a narrowly scoped server-side publishing service.
5. Add tests and a preview-only dry run before enabling publishing.

No provider-specific scraper is enabled by default. Add a provider only after its authorized integration method and hostnames are confirmed.

## Link health checks

- Telegram `/checklinks` or the `🔍 Link Check` button checks up to 30 published episode links per manual run.
- The worker also checks a bounded batch on its schedule. Defaults: 40 links per hour.
- Only enabled, permission-confirmed provider hosts are probed. URLs are checked with DNS/public-address safety, HEAD, and a one-byte ranged GET fallback where HEAD is unsupported.
- Results distinguish reachable, unavailable, verification-required, rate-limited, redirect, temporary-error, and uncertain responses. "Reachable" is only an HTTP response, not proof of playback.
- The checker never solves CAPTCHA, Cloudflare, login, paywall, DRM, or other access challenges; those require a human using the normal browser.
- It never downloads/re-hosts video and never automatically deletes or unpublishes an episode because of a failed check.
