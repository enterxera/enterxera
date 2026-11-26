# Deploying EnterXEra Anime (SvelteKit) to Cloudflare (Free Tier)

This project uses **SvelteKit 3** with `@sveltejs/adapter-cloudflare` (`v9`), which deploys as a **Cloudflare Worker with Static Assets** (`npm run build` generates `.svelte-kit/cloudflare/client` + `.svelte-kit/cloudflare/worker` and configures `.wrangler/deploy/config.json`).

> **Important:** Do **not** use legacy Cloudflare Pages (`CF_PAGES`), because `@sveltejs/adapter-cloudflare` v9 targets **Cloudflare Workers (with Static Assets)** on the same Free Tier (100,000 Worker requests/day + unlimited free static asset requests).

## Option A: GitHub Integration (Recommended — Free Tier)
1. Push this repository to GitHub.
2. Open **Cloudflare Dashboard -> Compute & AI -> Workers & Pages -> Create -> Workers -> Import a repository** (Connect GitHub).
3. Configure build & deploy commands:
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
4. Optional Environment Variables / Secrets (**Settings -> Variables and Secrets**):
   - `NYAA_APPS_SCRIPT_URL` *(Google Apps Script relay URL — configured in Cloudflare Dashboard only)*
   - `SG_YOUTUBE_PROXY_URL` *(optional Singapore Piped / Invidious / relay base URL for Muse Asia & APAC YouTube Singapore Mode)*
   - `ANIMESCHEDULE_API_TOKEN` *(optional AnimeSchedule v3 API token; public timetable mode works automatically without a token)*
   - `TMDB_READ_ACCESS_TOKEN` or `TMDB_API_KEY` *(for Global Search & TMDB artwork)*
   - `PUBLIC_SITE_URL` *(your custom `.workers.dev` or custom domain URL)*
5. Click **Save and Deploy**.

## Option B: Direct CLI Deploy (`wrangler`)
```bash
npm install
npm run build
npx wrangler deploy
```
