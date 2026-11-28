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
   - `MAL_CLIENT_ID` *(Official MyAnimeList API v2 Client ID — primary metadata & MAL ID catalog)*
   - `TMDB_READ_ACCESS_TOKEN` or `TMDB_API_KEY` *(for 100% TMDB episode stills, Global Search & artwork)*
   - `GITHUB_DATA_REPO` *(optional `owner/repo` public GitHub data repository for per-MAL-ID static JSON snapshots)*
   - `GITHUB_DATA_BRANCH` *(optional, defaults to `main`)*
   - `GITHUB_DATA_PATH_PREFIX` *(optional folder inside data repo, defaults to `anime`)*
   - `GITHUB_DATA_TOKEN` *(server-only GitHub PAT with `contents:write` to auto-create and auto-update `anime/{malId}.json`)*
   - `ANIMESCHEDULE_API_TOKEN` *(optional AnimeSchedule v3 API token; public timetable mode works automatically without a token)*
   - `PUBLIC_SITE_URL` *(your custom `.workers.dev` or custom domain URL)*
5. Click **Save and Deploy**.

## Option B: Direct CLI Deploy (`wrangler`)
```bash
npm install
npm run build:cloudflare
npx wrangler deploy
```

> Note: Cloudflare Workers Builds (`WORKERS_CI=1`) automatically selects `@sveltejs/adapter-cloudflare` during `npm run build`. For local CLI deploys, use `npm run build:cloudflare` (or `BUILD_TARGET=cloudflare npm run build`).
