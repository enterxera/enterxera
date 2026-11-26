-- EnterXEra Independent Anime Metadata Schema (Cloudflare D1 / SQLite Ready)
-- Run locally: npx wrangler d1 execute enterxera_db --local --file=./scripts/d1-schema.sql
-- Run prod:    npx wrangler d1 execute enterxera_db --remote --file=./scripts/d1-schema.sql

CREATE TABLE IF NOT EXISTS anime_entries (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  mal_id INTEGER DEFAULT 0,
  wikidata_qid TEXT DEFAULT '',
  title TEXT NOT NULL,
  romaji_title TEXT DEFAULT '',
  native_title TEXT DEFAULT '',
  format TEXT NOT NULL CHECK (format IN ('TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL', 'TV_SHORT')),
  status TEXT NOT NULL CHECK (status IN ('RELEASING', 'FINISHED', 'NOT_YET_RELEASED', 'CANCELLED')),
  season_year INTEGER,
  episodes INTEGER DEFAULT 0,
  duration INTEGER DEFAULT 24,
  studios_json TEXT DEFAULT '[]',
  genres_json TEXT DEFAULT '[]',
  cover_image_r2_key TEXT DEFAULT '',
  cover_image_url TEXT DEFAULT '',
  banner_image_r2_key TEXT DEFAULT '',
  banner_image_url TEXT DEFAULT '',
  official_site_url TEXT DEFAULT '',
  trailer_youtube_id TEXT DEFAULT '',
  editorial_synopsis TEXT NOT NULL,
  submitted_by_uid TEXT NOT NULL,
  approved_by_uid TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_anime_entries_mal_id ON anime_entries(mal_id);
CREATE INDEX IF NOT EXISTS idx_anime_entries_year ON anime_entries(season_year);
CREATE INDEX IF NOT EXISTS idx_anime_entries_updated ON anime_entries(updated_at DESC);

CREATE TABLE IF NOT EXISTS anime_reviews (
  id TEXT PRIMARY KEY,
  anime_id INTEGER NOT NULL,
  author_uid TEXT NOT NULL,
  author_name TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 10),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_reviews_anime_id ON anime_reviews(anime_id);
