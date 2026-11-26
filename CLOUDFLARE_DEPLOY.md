# Deploying EnterXEra Anime to Cloudflare Pages (100% Free Tier)

All `/api/*` endpoints run directly inside Cloudflare Pages Functions (`functions/api/[[path]].ts` -> `src/lib/server/apiRouter.ts`), so no external Node server or paid Cloud Run instance is required.

## Option A: GitHub Integration (Recommended)
1. Push this repository to GitHub.
2. Open **Cloudflare Dashboard -> Workers & Pages -> Create -> Pages -> Connect to Git**.
3. Configure build settings:
   - **Framework preset**: `Vite` (or `None`)
   - **Build command**: `npm install && npm run build`
   - **Build output directory**: `dist`
4. Optional Environment Variables (**Settings -> Environment variables**):
   - `TMDB_READ_ACCESS_TOKEN` or `TMDB_API_KEY` *(for Global Search & TMDB artwork)*
   - `NYAA_APPS_SCRIPT_URL` *(optional Google Apps Script relay URL)*
   - `PUBLIC_SITE_URL` *(your custom `.pages.dev` or domain URL)*
5. Click **Save and Deploy**.

## Option B: Direct CLI Deploy (`wrangler`)
```bash
npm install
npm run build
npx wrangler pages deploy dist --project-name enterxera-anime
```
