# Smart Uploader provider adapters

## AniEmbed

- Uses the documented AniEmbed episode embed format: `/e/{ANILIST_ID}/{EPISODE}`.
- Searches titles through AniList's public metadata GraphQL API, then requires a selected AniList match before episode candidates are built.
- Candidate URLs are embed URLs, not downloaded video files.
- Candidates remain `needs_review`; URL construction does not prove an episode is available or playable.
- Batch generation supports up to 500 numbered episodes per job. Specials, split cours, missing episode counts, and alternate numbering need review.

## AnimeHD

AnimeHD is registered in the provider allowlist, but an automated adapter is not implemented yet. The public site exposes a search/catalogue UI; no documented public API or integration contract was found during this implementation. Do not scrape undocumented pages or guess private endpoints. Add the adapter only after its owner supplies the supported API/integration details.

## Adding future providers

Each provider must have an explicit permission confirmation, a hostname allowlist, a documented access method, a provider-specific adapter, and tests. Automatic discovery may use only enabled providers. Manual source URLs must match an enabled provider host. No DRM, login, paywall, or other access-control bypass is implemented.
