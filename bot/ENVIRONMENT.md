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
