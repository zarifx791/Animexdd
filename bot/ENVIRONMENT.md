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

Do not deploy this branch to the live Animexd web service. The first worker is intentionally a scaffold: it records queue readiness but does not discover sources or publish episodes until provider adapters are reviewed and implemented.
