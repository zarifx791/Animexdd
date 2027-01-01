# MiraManga — independent manga reader

The mira-manga directory is a standalone app. Deploy this directory as its own Cloudflare Worker with Static Assets. It does not call the MiraAnime Render server, Supabase project, API, or database.

## Architecture researched January 1, 2027

- Cloudflare Worker + Static Assets: static pages are served separately from API requests.
- Cloudflare D1: separate SQL database for manga metadata, chapter links, admin login attempts and rights reports.
- The first version does not copy or re-host chapter files. Chapters are authorized reader links; optional iframe embeds are restricted to hostnames in EMBED_ALLOWED_HOSTS.
- The current Workers Free plan lists 100,000 requests per day. D1 Free lists 5 million rows read per day, 100,000 rows written per day, and 500 MB maximum per free database. Static asset requests are free and unlimited.
- Provider limits can change. Review official Cloudflare plan pages before deploying.

## Create the separate service

Run these commands from this folder in a terminal with Node.js/npm and Wrangler installed:

1. npx wrangler login
2. npx wrangler d1 create mira-manga-db
3. Copy the returned database_id into wrangler.jsonc, replacing REPLACE_WITH_D1_DATABASE_ID.
4. npx wrangler d1 migrations apply mira-manga-db --remote
5. Add private Worker secrets:
   - npx wrangler secret put ADMIN_PASSWORD
   - npx wrangler secret put SESSION_SECRET
   - Optional: npx wrangler secret put EMBED_ALLOWED_HOSTS
6. Deploy with npx wrangler deploy.

The Worker gets its own workers.dev address. It is not deployed to Render and does not use MiraAnime environment variables. Ask a parent or guardian to help with account setup or any billing/identity prompt. Stay on Free; do not enable paid products.

## Admin

Open /admin.html. Use a strong unique ADMIN_PASSWORD and a long random SESSION_SECRET. The admin login uses an HttpOnly, Secure, SameSite cookie and rate-limits failed attempts.

The admin supports:
- Add a manga title and save it as draft or publish it.
- Record the rights basis and a note identifying permission, licence, or public-domain evidence.
- Paste up to 1,000 authorized HTTPS chapter-reader links in one batch.
- Automatically number chapters and generate titles.
- Use external reader links by default. Embedded mode only works for explicitly allowlisted hosts.
- Review reader copyright/rights reports.

## Rights and source rules

Only list or link to work that you created, licensed, have written permission to distribute/embed, or have verified is in the public domain. A freely accessible page is not automatically licensed for embedding. Do not scrape, mirror, upload, or bypass access controls on third-party readers. Respect reader platform terms and remove or disable a link when a valid rights concern is raised.

This project includes a reporting queue, not legal advice. Confirm the applicable licence and platform terms before publishing.

## Important

- The setup has no paid services configured. Free quotas are ceilings, not uptime guarantees.
- The first version stores only catalogue metadata and HTTPS reader URLs. It does not accept bulk copyrighted page uploads.
- Never put Cloudflare API tokens, database credentials or admin passwords in source files, Telegram messages or public forms.
