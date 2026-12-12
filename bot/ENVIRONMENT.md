# Smart Uploader environment variables

Set these only in the private Render service environment. Never commit values or send tokens in chat.

Required for both services:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only; never expose in browser code)

Telegram service:
- `TELEGRAM_BOT_TOKEN` — token from BotFather; store privately in Render.
- `TELEGRAM_ADMIN_IDS` — comma-separated numeric Telegram user IDs allowed to control the bot. Do not use a public username as an authorization check.

Worker (optional):
- `UPLOADER_POLL_MS` — queue check interval in milliseconds; defaults to 15000.

Use two separate Render Background Worker services from this repository/branch:
- Telegram worker start command: `npm run bot`
- Queue worker start command: `npm run uploader-worker`

Provider safety foundation:\n- `bot/provider-registry.js` starts with an empty registry. An adapter must be explicitly registered with a confirmed permission flag and an exact hostname allowlist.\n- `bot/url-safety.js` validates HTTPS URLs and rejects local/private/reserved destinations. DNS results must be checked again immediately before any future outbound fetch; do not treat the initial parse as sufficient.\n- No provider is enabled by default, and no source discovery or outbound URL fetching is implemented yet.\n\nDo not deploy this branch to the live Animexd web service. The worker remains a read-only queue monitor until provider adapters and the approval workflow are reviewed and implemented.


Initial provider records:
- AnimeHD (animahd.com)
- AniEmbed (aniembed.se)

The migration records these as owner-confirmed but leaves both disabled until their
provider-specific documented adapters are implemented and tested. The Telegram
/providers command reports the configured provider state. Existing job commands
select source mode: /newjob for automatic, /manual for manual, and /both for
automatic plus a supplied manual URL. Discovery is not implemented by this scaffold.


Current adapter progress:
- AniEmbed: title lookup uses AniList public metadata search; after a result is selected, the adapter can build embed candidates for numbered episodes (up to 500 per batch). Candidates are always marked `needs_review`; this does not verify that each embed is playable.
- AnimeHD: allowlist record only. No documented public API/integration contract was found, so automatic discovery remains disabled until the provider supplies supported details.
- The queue worker is still a read-only monitor. The new adapter is not yet wired into job processing or publishing, and no live service has been deployed.
- Manual URLs from permission-confirmed provider hosts are accepted independently of the automatic `enabled` flag; automatic discovery still requires an enabled adapter.
