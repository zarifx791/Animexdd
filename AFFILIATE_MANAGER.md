# MiraAnime Affiliate Manager

## What this adds
- A provider-independent catalogue for local and global affiliate partners.
- TECHOHUT and Amazon Associates are seeded as **pending** providers. Pending means no account/API approval has been verified.
- Manual product-link entry is supported first. Product feeds/API adapters can be added only when the partner grants access.
- Auto-matching uses episode/anime metadata and approved product keywords. Only active, admin-approved HTTPS links can be matched.
- Auto Product starts OFF and product approval is required by default.

## Supabase setup
Run `supabase/migrations/20270101_create_affiliate_manager.sql` in the Supabase SQL Editor. The app uses the existing server-side service-role connection; never place that key in browser code.

## Provider activation
Do not mark a provider approved until the account owner has confirmed eligibility, the program has accepted the site, and its current terms permit the intended placement. Amazon Associates may restrict product-content usage and API access; TECHOHUT may provide only manual tracking links. No scraper or unofficial API is used.

## Admin API
- `GET /api/admin/affiliate/providers`
- `PATCH /api/admin/affiliate/providers/:id` — update status/notes/integration mode
- `GET /api/admin/affiliate/products`
- `POST /api/admin/affiliate/products` — create a manual tracking link
- `PATCH /api/admin/affiliate/products/:id` — approve/activate/edit
- `DELETE /api/admin/affiliate/products/:id`
- `GET /api/admin/affiliate/settings`
- `PATCH /api/admin/affiliate/settings` — toggle Auto Product
- `GET /api/episodes/:id/products` — show matched approved products
- `GET /api/affiliate/click/:id?episodeId=...` — count a click then redirect

## Telegram admin commands
- `/affiliate` — show provider and Auto Product status
- `/autoproduct on|off` — enable/disable matching (starts disabled)
- `/productadd provider | title | https://tracking-link | keywords` — add a product for review
- `/products` — list recent products and review state

## Important
Commission is not stored or paid by MiraAnime. The affiliate program records qualifying orders and pays according to its own terms. Clicks are not sales. Do not enter payment passwords, OTPs, or API secrets in Telegram. Use a parent/guardian's help for account eligibility and payment setup where required.
